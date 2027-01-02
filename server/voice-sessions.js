import { randomUUID } from 'node:crypto';

// Serialize grants and removals per room. Retire empty media rooms after the last queued operation.
// Never cache a JWT in a request ledger, snapshot or log.
export function sessions({ issue, revoke, stop, isolate, url, red=false, ice }) {
  const rooms = new Map();
  const requests = new WeakMap();
  let failed = false;

  function schedule(room, fn, reject) {
    const task = room.tail = room.tail.then(async () => {
      if (failed || room.suspended) return reject?.();
      await fn();
    }).catch(async () => {
      reject?.();
      if (isolate) {
        room.suspended = true;
        for (const p of room.members.values()) { p.client.onMediaLeave?.(); p.send({type:'voice.sfu.closed'}); }
        room.members.clear();
        try {
          await isolate(room.name);
          rooms.delete(room.id);
        } catch {
          console.error('LiveKit cleanup failed. Voice room remains suspended.');
        }
        return;
      }
      if (failed) return;
      failed = true;
      stop();
      for (const state of rooms.values()) {
        for (const p of state.members.values()) { p.client.onMediaLeave?.(); p.send({type:'voice.sfu.closed'}); }
        state.members.clear();
      }
    }).finally(() => {
      if (!room.suspended && room.tail===task && !room.members.size) rooms.delete(room.id);
    });
  }

  function broadcast(room) {
    const members = [...room.members.values()].filter(p => p.valid());
    const roster = members.map(p => ({memberId:p.client.memberId, identity:p.identity}));
    for (const p of members) p.send({type:'voice.sfu.roster', toSession:p.session, roster});
  }

  async function remove(room, entry) {
    room.members.delete(entry.client.memberId);
    entry.client.onMediaLeave?.();
    broadcast(room);
    await revoke(room.name, entry.identity);
  }

  function leave(client, fromSession) {
    const room = rooms.get(client.roomId);
    if (!room || room.suspended) return;
    schedule(room, async () => {
      const current = room.members.get(client.memberId);
      if (current?.client === client && (!fromSession || fromSession === current.session))
        await remove(room, current);
    });
  }

  function signal(client, msg, send, valid) {
    if (failed || msg.type === 'voice.join') return send({type:'voice.sfu.closed', toSession:msg.session});
    if (msg.type === 'voice.leave' && typeof msg.fromSession === 'string' && msg.fromSession)
      return leave(client, msg.fromSession);
    const {session, mode, previous} = msg;
    if (!valid() || !client.memberId || msg.type !== 'voice.sfu.join' ||
        !['mic','listen'].includes(mode) || typeof session !== 'string' ||
        !/^[\w-]{16,64}$/.test(session)) return;
    const seen = requests.get(client) ?? new Set();
    if (seen.has(session)) return;
    if (seen.size >= 128) return send({type:'voice.sfu.closed', toSession:session});
    seen.add(session);
    requests.set(client, seen);
    const room = rooms.get(client.roomId) ?? {id:client.roomId, name:randomUUID(), members:new Map(), tail:Promise.resolve()};
    const reject = () => { if (valid()) send({type:'voice.sfu.closed',toSession:session}); };
    if (room.suspended) return reject();
    rooms.set(client.roomId, room);
    schedule(room, async () => {
      if (!valid()) return;
      const old = room.members.get(client.memberId);
      if (previous != null && (old?.client !== client || previous !== old.session))
        return send({type:'voice.sfu.closed', toSession:session});
      if (old) {
        if (old.client !== client) old.send({type:'voice.replaced', toSession:old.session});
        await remove(room, old);
      }
      if (failed || !valid()) return;
      const identity = randomUUID();
      const token = await issue(room.name, identity, mode);
      if (failed) return;
      if (!valid()) return revoke(room.name, identity);
      room.members.set(client.memberId, {client, session, identity, valid, send, mode});
      send({type:'voice.sfu.ready', toSession:session, url, token, red, ...(ice ? {ice:ice(identity)} : {})});
      broadcast(room);
    },reject);
  }

  function owns(client, session, publish) {
    const entry=rooms.get(client.roomId)?.members.get(client.memberId);
    return !failed && entry?.client===client && entry.session===session && (!publish || entry.mode==='mic');
  }
  return {signal, leave, owns, async drain(roomId) {
    if (roomId===undefined) await Promise.all([...rooms.values()].map(r => r.tail));
    else await rooms.get(roomId)?.tail;
    if (failed) throw Error('Voice isolated after media control failure');
  }};
}
