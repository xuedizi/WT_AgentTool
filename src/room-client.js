export async function api(path, method = 'GET', body) {
  const response = await fetch('/api' + path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body)
  });
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok)
    throw Object.assign(new Error(data?.code || 'REQUEST_FAILED'), {
      code: data?.code,
      status: response.status
    });
  return data;
}

export function createRoomClient(roomId, onChange, onStatus, onLost, options = {}) {
  const path = '/rooms/' + encodeURIComponent(roomId);
  const pending = new Map();
  let revision = -1, offset = 0, sampleId = 0, lastClockSample = 0;
  let stopped = false, socket, transport, timer, delay = 500;

  function valid(snapshot) {
    return snapshot?.roomId === roomId && Number.isSafeInteger(snapshot.revision);
  }
  function apply(snapshot, sample, notify = onChange) {
    if (stopped || !valid(snapshot) || snapshot.revision < revision) return;
    const changed = snapshot.revision > revision;
    if (!changed && !sample) return;
    // Reads can finish in a different order from the one in which they began.
    const order = sample?.id ?? ++sampleId;
    if (order > lastClockSample && Number.isFinite(snapshot.serverTime)) {
      const end = Date.now();
      const midpoint = sample ? (sample.start + end) / 2 : end;
      offset = snapshot.serverTime - midpoint;
      lastClockSample = order;
    }
    if (changed) {
      revision = snapshot.revision;
      notify(snapshot);
    }
  }

  async function refresh(isCurrent = () => true) {
    const sample = { id: ++sampleId, start: Date.now() };
    const snapshot = await api(path);
    if (isCurrent()) apply(snapshot, sample);
  }

  function reply(data) {
    if (data.snapshot && !valid(data.snapshot)) return;
    apply(data.snapshot);
    const item = pending.get(data.id);
    if (item) {
      pending.delete(data.id);
      clearTimeout(item.timer);
      if (data.type === 'command.error')
        item.reject(Object.assign(new Error(data.code), { code: data.code, status: data.status }));
      else item.resolve(Boolean(data.snapshot));
    }
    options.onCommandReply?.(data);
  }

  async function send(type, payload = {}, extra = {}) {
    if (stopped) return;
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), n =>
      n.toString(16).padStart(8, '0')
    ).join('');
    const command = { type, id, payload, ...extra };
    if (transport) {
      const acknowledged = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          resolve(false);
        }, 2200);
        pending.set(id, { resolve, reject, timer });
        try {
          if (transport({ type: 'room.command', command })) return;
        } catch {}
        clearTimeout(timer);
        pending.delete(id);
        resolve(false);
      });
      if (acknowledged || stopped) return;
    }
    apply(await api(path + '/command', 'POST', command));
  }

  function connect() {
    if (stopped) return;
    onStatus('连接中…');
    const ws = new WebSocket(
      (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws' + path
    );
    socket = ws;
    const current = () => !stopped && socket === ws;
    const open = () => current() && ws.readyState === WebSocket.OPEN;
    async function syncConnected() {
      try {
        await refresh(open);
        if (!open()) return;
        delay = 500;
        onStatus('已连接');
      } catch (err) {
        if (!current()) return;
        if ([401, 403, 404].includes(err.status)) onLost();
        ws.close();
      }
    }
    ws.onopen = () => {
      if (!current()) return;
      transport = message => {
        if (!open() || (message.type === 'chat.audio' && ws.bufferedAmount > 48000)) return false;
        ws.send(JSON.stringify(message));
        return true;
      };
      options.onConnection?.(transport);
      return syncConnected();
    };
    ws.onmessage = (event) => {
      if (!current()) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (typeof data?.type !== 'string') return;
      if (data.type.startsWith('chat.')) return options.onChat?.(data);
      if (data.type.startsWith('voice.')) return options.onSignal?.(data);
      if (data.type === 'command.ack' || data.type === 'command.error') return reply(data);
      if (data.type !== 'room.changed' || !valid(data.snapshot)) return;
      const gap = data.snapshot.revision > revision + 1;
      apply(data.snapshot);
      if (gap) void syncConnected();
    };
    ws.onerror = () => ws.close();
    ws.onclose = async () => {
      if (!current()) return;
      transport = null;
      options.onConnection?.(null);
      onStatus('连接中断，正在重连…');
      // An upgrade denied after membership expires also looks like a network failure.
      try {
        await refresh(current);
      } catch (err) {
        if (current() && [401, 403, 404].includes(err.status)) {
          onLost();
          return;
        }
      }
      if (current()) timer = setTimeout(connect, delay);
      delay = Math.min(8000, delay * 2);
    };
  }

  return {
    now: () => Date.now() + offset,
    send,
    refresh,
    start(initial, notify = onChange) {
      apply(initial, undefined, notify);
      connect();
    },
    disconnect() {
      stopped = true;
      options.onConnection?.(null);
      clearTimeout(timer);
      socket?.close();
      for (const item of pending.values()) {
        clearTimeout(item.timer);
        item.resolve(false);
      }
      pending.clear();
    }
  };
}

export function watchRoom(initial, onChange, onStatus, onLost, options = {}) {
  const client = createRoomClient(initial.roomId, onChange, onStatus, onLost, options);
  // Existing watchers have already rendered the snapshot passed by their caller.
  client.start(initial, () => {});
  return client.disconnect;
}

// A receipt can outlive its membership. The server returns NOT_MEMBER only
// after locating that receipt. Re-read identity before starting a new operation.
export async function submitEntry({ path, storage, key, replaceRoomId, displayTitle, reconcile, request = api }) {
  function submit() {
    let id = storage.getItem(key);
    if (!id) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, '0')
      ).join('');
      storage.setItem(key, id);
    }
    return request(path, 'POST', { requestId: id, replaceRoomId, displayTitle });
  }
  let snapshot;
  try {
    snapshot = await submit();
  } catch (err) {
    if (err.code !== 'NOT_MEMBER' || err.status !== 403) throw err;
    await reconcile();
    storage.removeItem(key);
    snapshot = await submit();
  }
  storage.removeItem(key);
  return snapshot;
}
