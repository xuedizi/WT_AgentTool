import { createGuestNames } from './guest-names.js';
import { hostessCommand } from './hostess-agent.js';
import { companionCommand } from './companion-actions.js';
import { randomUUID } from 'node:crypto';
import { sofaWindow, hostessPolicy } from '../src/sofa.js';
import { recordVoice } from './metrics.js';
import { createRoomScheduler } from './room-scheduler.js';
import { applyRoomCommand, syncPresence } from './experience.js';
import { iceConfiguration } from './ice.js';
import { fail, openDatabase, transaction } from './db.js';
import { avatars, currentGuest, digest, me, register } from './session.js';
import { enter, invite, leave, requireMember, snapshot } from './rooms.js';

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) fail(413, 'BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  if (!size) return {};
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    fail(415, 'JSON_REQUIRED');
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  fail(400, 'INVALID_JSON');
}

export function createRoomService({
  databasePath,
  secureCookies = true,
  livekit = false,
  sofaAvailable = () => false,
  onRoomChanged: publish = () => {},
  origin,
  graceMs = 90_000,
  emptyRoomMs = 600_000,
  now = Date.now
} = {}) {
  const db = openDatabase(databasePath ?? ':memory:');
  const names = createGuestNames();
  const hostessNotes = new Map();
  function hostessMemory(req,roomId,value) {
    const guestId = authenticate(req);
    const member = requireMember(db,guestId,roomId,now());
    const key = roomId+'/'+guestId;
    if (value === null) {
      hostessNotes.delete(key);
      applyRoomCommand(db,guestId,roomId,{id:randomUUID(),type:'hostess.dismiss'},now(),onRoomChanged);
    } else if (hostessPolicy.roomMemory && value) {
      hostessNotes.set(key,{member:member.id,value:{...value}});
    }
    const note = hostessNotes.get(key);
    return note?.member === member.id ? {...note.value} : {};
  }
  function onRoomChanged(roomId,departed) {
    if (departed) {
      names.leave(roomId,departed);
      hostessNotes.delete(roomId+'/'+departed);
    }
    if (departed) publish(roomId,departed);
    else publish(roomId);
  }
  function nickname(req,roomId,value) {
    const guestId = authenticate(req);
    const member = requireMember(db,guestId,roomId,now());
    if (value === undefined) return names.own(roomId,member.id);
    return names.set(roomId,member.id,guestId,value);
  }
  let closed = false;
  const scheduler = createRoomScheduler(db, { now, graceMs, emptyRoomMs, onRoomChanged });
  function refreshGuestRoom(guestId) {
    const roomId = db.prepare('SELECT room_id FROM members WHERE guest_id=?').get(guestId)?.room_id;
    scheduler.refresh(roomId);
    return roomId;
  }
  function setPresence(roomId, guestId, online) {
    if (closed) return;
    const changed = transaction(db, () => {
      const update = online
        ? db
            .prepare(
              'UPDATE members SET offline_deadline=NULL WHERE room_id=? AND guest_id=? AND offline_deadline IS NOT NULL'
            )
            .run(roomId, guestId)
        : db
            .prepare(
              'UPDATE members SET offline_deadline=? WHERE room_id=? AND guest_id=? AND offline_deadline IS NULL'
            )
            .run(now() + graceMs, roomId, guestId);
      if (update.changes) syncPresence(db,roomId,now());
      if (update.changes) db.prepare('UPDATE rooms SET revision=revision+1 WHERE id=?').run(roomId);
      return update.changes;
    });
    if (changed) onRoomChanged(roomId);
  }
  function authenticate(req) {
    const guestId = currentGuest(db, req);
    if (!guestId) fail(401, 'SESSION_REQUIRED');
    return guestId;
  }
  function updateAvatar(guestId, avatarId) {
    if (!avatars.has(avatarId)) fail(400, 'INVALID_AVATAR');
    const before = me(db, guestId);
    if (before.avatarId === avatarId) return before;
    transaction(db, () => {
      db.prepare('UPDATE guests SET avatar_id=? WHERE id=?').run(avatarId, guestId);
      if (before.roomId) db.prepare('UPDATE rooms SET revision=revision+1 WHERE id=?').run(before.roomId);
    });
    if (before.roomId) onRoomChanged(before.roomId);
    return me(db, guestId);
  }
  // A short reservation belongs to the live call. Only a committed room action
  // survives a disconnect/restart. The room service has a single writer.
  const reservations = new Map();
  function reserveAction(req, roomId, round, speaker, name, args) {
    const guestId = authenticate(req);
    scheduler.refresh(roomId);
    const view = snapshot(db, guestId, roomId, now());
    function resolve(snapshot) {
      if (snapshot.self.memberId !== view.self.memberId) return;
      if (snapshot.showQueued) return danceConflict('stage_busy');
      if (speaker === 'hostess') return hostessCommand(snapshot,round,name,args);
      const seat = sofaWindow(snapshot, snapshot.serverTime);
      if (seat?.phase !== 'chat') {
        if (snapshot.show) return danceConflict('stage_busy');
        if (snapshot.toast) return danceConflict(snapshot.toast.turns[0]?.activity ? 'visit_busy' : 'toast_busy');
        if (seat?.phase === 'exit') return danceConflict('leaving');
        if (snapshot.presentation || !snapshot.sofa || seat?.phase==='watch') return danceConflict('waiting_seats');
        return danceConflict('room_busy');
      }
      if (seat.id !== round || seat.speaker !== speaker) return;
      if (args.guest !== undefined) {
        const guest = names.resolve(snapshot,args.guest);
        if (!guest.id) return {result:{status:'clarify',reason:guest.reason}};
        return companionCommand(snapshot,name,args,guest.id);
      }
      return companionCommand(snapshot,name,args);
    }
    function danceConflict(status) {
      if (name==='dance_solo' && speaker===view.self.companionId) return {result:{
        status, retry:'仅本次未安排。客人再次明确要求跳舞时，必须重新调用 dance_solo 查询，不可沿用本次结果。'
      }};
    }
    if (reservations.has(roomId)) return danceConflict('room_busy');
    const command = resolve(view);
    if (!command || command.result) return command;
    const id = randomUUID();
    function cancel() {
      if (reservations.get(roomId) === id) reservations.delete(roomId);
    }
    reservations.set(roomId, id);
    return {
      cancel,
      execute() {
        try {
          if (reservations.get(roomId) !== id || authenticate(req) !== guestId) fail(409, 'ROOM_BUSY');
          scheduler.refresh(roomId);
          const current = resolve(snapshot(db,guestId,roomId,now()));
          if (reservations.get(roomId) !== id || JSON.stringify(current) !== JSON.stringify(command))
            fail(409,'ROOM_BUSY');
          applyRoomCommand(db, guestId, roomId, {id,...command}, now(), onRoomChanged);
        } finally { cancel(); }
      }
    };
  }
  function command(req, roomId, cmd) {
    const guestId = authenticate(req);
    requireMember(db, guestId, roomId);
    scheduler.refresh(roomId);
    if (String(cmd?.type).startsWith('hostess.') ||
        ['show.solo','show.duet','show.rotation','companion.visit'].includes(cmd?.type)) fail(400, 'UNKNOWN_COMMAND');
    applyRoomCommand(db, guestId, roomId, cmd, now(), onRoomChanged, reservations.has(roomId));
    return snapshot(db, guestId, roomId, now());
  }
  async function route(req, res, path) {
    const method = req.method;
    if (method !== 'GET') {
      const expected = origin || (req.socket.encrypted ? 'https://' : 'http://') + req.headers.host;
      if (
        (req.headers.origin && req.headers.origin !== expected) ||
        req.headers['sec-fetch-site'] === 'cross-site'
      )
        fail(403, 'INVALID_ORIGIN');
    }
    if (method === 'GET' && path === '/api/entry-options') return {sofaVoice:Boolean(sofaAvailable())};
    if (method === 'POST' && path === '/api/sessions') {
      const { email } = await readBody(req);
      const existing = currentGuest(db, req);
      if (existing) refreshGuestRoom(existing);
      return register(db, req, res, email, secureCookies);
    }
    const guestId = authenticate(req);
    if (method === 'GET' && path === '/api/me') {
      refreshGuestRoom(guestId);
      return me(db, guestId);
    }
    if (method === 'PUT' && path === '/api/me/avatar') {
      const { avatarId } = await readBody(req);
      refreshGuestRoom(guestId);
      return updateAvatar(guestId, avatarId);
    }
    const join = path.match(/^\/api\/invites\/([\w-]+)\/join$/);
    if (method === 'POST' && (path === '/api/rooms' || join)) {
      const body = await readBody(req);
      const previousRoom = refreshGuestRoom(guestId);
      if (join) {
        const target = db.prepare('SELECT room_id FROM invites WHERE token_hash=?').get(digest(join[1]));
        if (target?.room_id !== previousRoom) scheduler.refresh(target?.room_id);
      }
      const time = now();
      return enter(db, guestId, body, join?.[1], {
        initialDeadline: time + graceMs,
        emptyDeadline: time + emptyRoomMs,
        now: time,
        onChanged: onRoomChanged
      });
    }
    const room = path.match(/^\/api\/rooms\/([\w-]+)(?:\/(invite|leave|command|ice|voice-metrics))?$/);
    if (room) {
      if (livekit && ['ice','voice-metrics'].includes(room[2])) fail(404, 'NOT_FOUND');
      if (method === 'POST' && room[2] === 'command') return command(req, room[1], await readBody(req));
      if (method === 'POST' && room[2] === 'voice-metrics') {
        const { peerId, attemptId, status, route } = await readBody(req);
        const memberId = requireMember(db, guestId, room[1], now()).id;
        recordVoice(db, room[1], memberId, peerId, attemptId, status, route);
        return { ok: true };
      }
      requireMember(db, guestId, room[1]);
      scheduler.refresh(room[1]);
      if (method === 'GET' && room[2] === 'ice')
        return iceConfiguration(requireMember(db, guestId, room[1]).id);
      if (method === 'GET' && !room[2]) return snapshot(db, guestId, room[1], now());
      if (method === 'POST' && room[2] === 'invite') return invite(db, guestId, room[1], now());
      if (method === 'POST' && room[2] === 'leave')
        return leave(db, guestId, room[1], now() + emptyRoomMs, onRoomChanged, now());
    }
    fail(404, 'NOT_FOUND');
  }
  return {
    command, reserveAction, nickname, hostessMemory,
    refreshRoom: scheduler.refresh,
    async handle(req, res) {
      const path = req.url.split('?')[0];
      if (!path.startsWith('/api/')) return false;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      try {
        res.end(JSON.stringify(await route(req, res, path)));
      } catch (error) {
        res.statusCode = error.status ?? 500;
        res.end(JSON.stringify({ code: error.status ? error.code : 'INTERNAL_ERROR' }));
      }
      return true;
    },
    memberOnline(roomId, guestId) {
      scheduler.refresh(roomId);
      requireMember(db, guestId, roomId, now());
      setPresence(roomId, guestId, true);
    },
    memberOffline(roomId, guestId) {
      setPresence(roomId, guestId, false);
    },
    resolveMember(req, roomId) {
      const id = authenticate(req);
      requireMember(db, id, roomId, now());
      return id;
    },
    snapshot: (guestId, roomId) => snapshot(db, guestId, roomId, now()),
    close() {
      if (closed) return;
      closed = true;
      names.clear();
      hostessNotes.clear();
      scheduler.close();
      db.close();
    }
  };
}
