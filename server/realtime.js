import { WebSocket, WebSocketServer } from 'ws';

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_CLIENTS = 256;
const MAX_MESSAGE_BYTES = 32_768;
const MAX_BUFFERED_BYTES = 65_536;

function rejectUpgrade(socket, status, message) {
  socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function attachRealtime(server, service, { origin } = {}) {
  const websocketServer = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const clients = new Map();
  let closed = false;

  function hasConnection(roomId, guestId) {
    for (const client of clients.values()) {
      if (client.roomId === roomId && client.guestId === guestId) return true;
    }
    return false;
  }

  function unregister(socket) {
    const client = clients.get(socket);
    if (!client) return;
    leaveVoice(client);
    clients.delete(socket);
    if (!hasConnection(client.roomId, client.guestId)) {
      service.memberOffline(client.roomId, client.guestId);
    }
  }

  function disconnect(socket) {
    socket.close(1008, 'Room membership required');
    unregister(socket);
  }

  function sendSnapshot(socket, client) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      socket.terminate();
      return;
    }
    let snapshot;
    try {
      if (service.resolveMember(client.req, client.roomId) !== client.guestId) {
        disconnect(socket);
        return;
      }
      snapshot = service.snapshot(client.guestId, client.roomId);
      client.memberId = snapshot.self.memberId;
    } catch {
      disconnect(socket);
      return;
    }
    socket.send(JSON.stringify({ type: 'room.changed', snapshot }));
  }

  function send(socket, payload) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) return socket.terminate();
    socket.send(JSON.stringify(payload));
  }

  function valid(client) {
    try {
      return service.resolveMember(client.req, client.roomId) === client.guestId;
    } catch {
      return false;
    }
  }

  function peers(client) {
    return [...clients].filter(
      ([socket, peer]) =>
        socket.readyState === WebSocket.OPEN &&
        peer.roomId === client.roomId &&
        peer !== client &&
        peer.session &&
        valid(peer)
    );
  }

  function notify(socket, type, from, to) {
    send(socket, { type, from: from.memberId, fromSession: from.session, toSession: to.session });
  }

  function leaveVoice(client) {
    if (!client.session) return;
    for (const [socket, peer] of peers(client)) notify(socket, 'voice.left', client, peer);
    client.session = null;
  }

  function voice(socket, client, message) {
    if (message.type === 'voice.join') {
      if (typeof message.session !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(message.session)) return;
      leaveVoice(client);
      for (const [other, peer] of peers(client)) {
        if (peer.memberId === client.memberId) {
          send(other, { type: 'voice.replaced', toSession: peer.session });
          leaveVoice(peer);
        }
      }
      client.session = message.session;
      send(socket, { type: 'voice.joined', toSession: client.session });
      for (const [other, peer] of peers(client)) {
        notify(other, 'voice.peer', client, peer);
        notify(socket, 'voice.peer', peer, client);
      }
      return;
    }
    if (!client.session || client.session !== message.fromSession) return;
    if (message.type === 'voice.leave') return leaveVoice(client);
    if (message.type !== 'voice.signal') return;
    const sdp = message.sdp;
    if (!['offer', 'answer'].includes(sdp?.type) || typeof sdp.sdp !== 'string') return;
    for (const [other, peer] of peers(client)) {
      if (peer.memberId !== message.to || peer.session !== message.toSession) continue;
      send(other, {
        type: 'voice.signal',
        from: client.memberId,
        fromSession: client.session,
        toSession: peer.session,
        sdp: { type: sdp.type, sdp: sdp.sdp }
      });
    }
  }

  function upgrade(req, socket, head) {
    const roomId = /^\/ws\/rooms\/([\w-]+)$/.exec(req.url)?.[1];
    if (!roomId) {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    const expectedOrigin = origin ?? `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;
    if (req.headers.origin !== expectedOrigin || !req.headers.host) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    if (websocketServer.clients.size >= MAX_CLIENTS) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    let guestId;
    try {
      guestId = service.resolveMember(req, roomId);
    } catch {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }
    if (!guestId) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    websocketServer.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => ws.terminate());
      try {
        if (!hasConnection(roomId, guestId)) service.memberOnline(roomId, guestId);
      } catch {
        disconnect(ws);
        return;
      }

      const client = { req, roomId, guestId, alive: true };
      clients.set(ws, client);
      ws.on('close', () => unregister(ws));
      ws.on('pong', () => {
        client.alive = true;
      });
      ws.on('message', (data, binary) => {
        if (binary || !clients.has(ws)) return;
        let message;
        try {
          message = JSON.parse(data.toString());
        } catch {
          return;
        }
        if (!valid(client)) return disconnect(ws);
        if (message?.type === 'room.sync') {
          service.refreshRoom?.(roomId);
          return sendSnapshot(ws, client);
        }
        if (message?.type === 'room.command') {
          const id = message.command?.id;
          try {
            const snapshot = service.command(req, roomId, message.command);
            send(ws, { type: 'command.ack', id, snapshot });
          } catch (error) {
            send(ws, {
              type: 'command.error',
              id,
              status: error.status || 500,
              code: error.status ? error.code : 'INTERNAL_ERROR'
            });
          }
          return;
        }
        if (typeof message?.type === 'string' && message.type.startsWith('voice.'))
          voice(ws, client, message);
      });
      sendSnapshot(ws, client);
    });
  }

  server.on('upgrade', upgrade);
  const heartbeat = setInterval(() => {
    for (const [socket, client] of clients) {
      if (!client.alive) {
        socket.terminate();
        continue;
      }
      client.alive = false;
      socket.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  function close() {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    server.off('upgrade', upgrade);
    server.off('close', close);
    for (const socket of websocketServer.clients) socket.terminate();
    for (const socket of clients.keys()) unregister(socket);
    websocketServer.close();
  }

  server.once('close', close);
  return {
    publish(roomId) {
      for (const [socket, client] of clients) {
        if (client.roomId === roomId) sendSnapshot(socket, client);
      }
    },
    invalidate(roomId, guestId) {
      for (const [socket, client] of clients) {
        if (client.roomId === roomId && client.guestId === guestId) disconnect(socket);
      }
    },
    close
  };
}
