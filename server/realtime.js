import { WebSocket, WebSocketServer } from 'ws';

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_CLIENTS = 256;
const MAX_MESSAGE_BYTES = 32_768;
const MAX_BUFFERED_BYTES = 65_536;

function meshPayload(message, incremental) {
  const { type, round, sdp, candidate } = message;
  if (incremental && (!Number.isSafeInteger(round) || round < 0)) return;
  if (type === 'voice.signal' && ['offer','answer'].includes(sdp?.type) && typeof sdp.sdp === 'string') {
    return {type, ...(incremental ? {round} : {}), sdp:{type:sdp.type,sdp:sdp.sdp}};
  }
  if (!incremental) return;
  if (type === 'voice.restart') return {type,round};
  if (type !== 'voice.ice' || typeof candidate?.candidate !== 'string') return;
  const {candidate:line,sdpMid,sdpMLineIndex,usernameFragment} = candidate;
  if (!line.startsWith('candidate:') || line.length>2048 || /[\r\n]/.test(line) ||
      (sdpMid==null && sdpMLineIndex==null) ||
      (sdpMid!=null && (typeof sdpMid!=='string' || sdpMid.length>64)) ||
      (sdpMLineIndex!=null && (!Number.isInteger(sdpMLineIndex) || sdpMLineIndex<0 || sdpMLineIndex>63)) ||
      (usernameFragment!=null && (typeof usernameFragment!=='string' || usernameFragment.length>256))) return;
  return {type,round,candidate:{candidate:line,sdpMid,sdpMLineIndex,usernameFragment}};
}

function rejectUpgrade(socket, status, message) {
  socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function attachRealtime(server, service, { origin, voiceService, sofaService } = {}) {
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
    client.unobserveChat?.();
    sofaService?.stop(client);
    voiceService?.leave(client);
    leaveMesh(client);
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
      sofaService?.update(client, snapshot);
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
    const ice = type === 'voice.peer' && from.incremental && to.incremental ? 1 : undefined;
    send(socket, { type, from: from.memberId, fromSession: from.session, toSession: to.session, ice });
  }

  function leaveMesh(client) {
    if (!client.session) return;
    for (const [socket, peer] of peers(client)) notify(socket, 'voice.left', client, peer);
    client.session = null;
    client.onMediaLeave?.();
  }

  function mesh(socket, client, message) {
    if (message.type === 'voice.join') {
      if (typeof message.session !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(message.session)) return;
      if (message.session === client.session)
        return send(socket, { type: 'voice.joined', toSession: client.session });
      leaveMesh(client);
      for (const [other, peer] of peers(client)) {
        if (peer.memberId === client.memberId) {
          send(other, { type: 'voice.replaced', toSession: peer.session });
          leaveMesh(peer);
        }
      }
      client.session = message.session;
      client.incremental = message.ice === 1;
      send(socket, { type: 'voice.joined', toSession: client.session });
      for (const [other, peer] of peers(client)) {
        notify(other, 'voice.peer', client, peer);
        notify(socket, 'voice.peer', peer, client);
      }
      return;
    }
    if (!client.session || client.session !== message.fromSession) return;
    if (message.type === 'voice.leave') return leaveMesh(client);
    if (!['voice.signal','voice.ice','voice.restart'].includes(message.type)) return;
    // Trickle can generate many messages. Resolve only the addressed recipient.
    for (const [other, peer] of clients) {
      if (peer===client || peer.roomId!==client.roomId || !peer.session ||
          peer.memberId!==message.to || peer.session!==message.toSession ||
          other.readyState!==WebSocket.OPEN || !valid(peer)) continue;
      const payload = meshPayload(message,client.incremental && peer.incremental);
      if (!payload) return;
      send(other, {
        ...payload,
        from: client.memberId,
        fromSession: client.session,
        toSession: peer.session
      });
      return;
    }
  }

  function ownsMedia(client, session, publish=false) {
    return !!session && (voiceService ? voiceService.owns?.(client,session,publish) : client.session===session);
  }

  // Freeze the recipients when the question begins. A rejoining page must
  // never get a partial answer from a previous grant.
  function audience(sender) {
    const receivers = new Map();
    for (const [ws,peer] of clients) {
      if (peer.roomId===sender.roomId && ownsMedia(peer,peer.attending))
        receivers.set(ws,{peer,session:peer.attending});
    }
    return payload => {
      const json=JSON.stringify(payload);
      for (const [ws,{peer,session}] of receivers) {
        if (clients.get(ws)!==peer || peer.attending!==session || !ownsMedia(peer,session) ||
            ws.readyState!==WebSocket.OPEN || !valid(peer)) {
          receivers.delete(ws);
          continue;
        }
        if (payload.event==='audio' && (ws.bufferedAmount>128000 || sofaService.inPrivateCall(peer))) continue;
        if (ws.bufferedAmount>256000) { receivers.delete(ws); ws.terminate(); continue; }
        ws.send(json);
      }
    };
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
      client.onMediaLeave = () => {
        client.attending=null;
        sofaService?.revoke?.(client);
      };
      clients.set(ws, client);
      const reply = payload => send(ws,payload);
      const current = () => clients.get(ws) === client && ws.readyState === WebSocket.OPEN && valid(client);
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
        if (message?.type==='chat.attend') {
          if (message.route===1 && ownsMedia(client,message.mediaSession)) {
            client.attending=message.mediaSession;
            reply({type:'chat.attending',route:1,mediaSession:client.attending});
          }
          return;
        }
        if (sofaService && typeof message?.type === 'string' && message.type.startsWith('chat.')) {
          try {
            sofaService.signal(client, message, () => service.snapshot(guestId, roomId), payload => {
              if (ws.bufferedAmount > 256000 && payload.type !== 'chat.end') return sofaService.stop(client, 'network');
              if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
            }, current, {
              media: (session,publish) => client.attending===session && ownsMedia(client,session,publish),
              audience: () => audience(client),
              hostessMemory: value => service.hostessMemory(req,roomId,value),
              myNickname: () => service.nickname?.(req,roomId),
              setNickname: value => service.nickname?.(req,roomId,value),
              reserveAction: (...params) => service.reserveAction(req, roomId, ...params)
            });
          } catch { sofaService.stop(client, 'network'); }
          return;
        }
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
        if (typeof message?.type === 'string' && message.type.startsWith('voice.')) {
          // The server selects one transport for every client on this instance.
          if (voiceService) voiceService.signal(client,message,reply,current,()=>mesh(ws,client,message));
          else mesh(ws,client,message);
        }
      });
      sendSnapshot(ws, client);
      if (sofaService && current()) client.unobserveChat = sofaService.observe(reply);
      if (voiceService?.attach && current()) voiceService.attach(client,reply,current,()=>leaveMesh(client));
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
