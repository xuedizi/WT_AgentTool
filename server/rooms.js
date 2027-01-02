import { ROOM_CAPACITY } from '../src/room-capacity.js';
import { recordEntry } from './metrics.js';
import { viewExperience, leaveExperience } from './experience.js';
import { randomUUID } from 'node:crypto';
import { fail, transaction } from './db.js';
import { guestTitle } from '../src/lounge-program.js';
import { digest, me, token } from './session.js';

export function requireMember(db, guestId, roomId, at) {
  const row = db
    .prepare('SELECT id,journey,offline_deadline FROM members WHERE guest_id=? AND room_id=?')
    .get(guestId, roomId);
  if (!row || (at !== undefined && row.offline_deadline != null && row.offline_deadline <= at)) fail(403, 'NOT_MEMBER');
  return row;
}

export function snapshot(db, guestId, roomId, now) {
  const self = requireMember(db, guestId, roomId);
  const { revision } = db.prepare('SELECT revision FROM rooms WHERE id=?').get(roomId);
  const members = db
    .prepare(
      `SELECT members.id AS memberId, avatar_id AS avatarId, slot, COALESCE(display_title, '来宾') AS name FROM members
    JOIN guests ON guests.id=members.guest_id WHERE room_id=? ORDER BY slot`
    )
    .all(roomId);
  return {
    roomId,
    revision,
    ...(now === undefined ? {} : { serverTime: now }),
    ...viewExperience(db, roomId, self.id, members)
  };
}

export function enter(
  db,
  guestId,
  { requestId, replaceRoomId, displayTitle },
  invitation,
  { initialDeadline, emptyDeadline, now, onChanged }
) {
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(requestId))
    fail(400, 'INVALID_REQUEST_ID');
  if (replaceRoomId !== undefined && (typeof replaceRoomId !== 'string' || !invitation))
    fail(400, 'INVALID_REPLACEMENT');
  const operation = invitation
    ? 'join:' + digest(invitation) + (replaceRoomId ? ':' + replaceRoomId : '')
    : 'create';
  let departedRoomId;
  let changed = false;
  const result = transaction(db, () => {
    const guest = me(db, guestId);
    if (!guest.avatarId) fail(409, 'AVATAR_REQUIRED');
    const receipt = db
      .prepare('SELECT operation,room_id FROM receipts WHERE guest_id=? AND request_id=?')
      .get(guestId, requestId);
    if (receipt) {
      if (receipt.operation !== operation) fail(409, 'REQUEST_CONFLICT');
      return snapshot(db, guestId, receipt.room_id);
    }
    let roomId = guest.roomId;
    if (invitation) {
      const invite = db
        .prepare(
          `SELECT room_id,expires_at,closed FROM invites JOIN rooms ON rooms.id=room_id
        WHERE token_hash=?`
        )
        .get(digest(invitation));
      if (!invite || invite.closed || (invite.expires_at <= now && guest.roomId !== invite.room_id))
        fail(410, 'INVITE_EXPIRED');
      if (guest.roomId && guest.roomId !== invite.room_id && guest.roomId !== replaceRoomId)
        fail(409, 'ALREADY_IN_ROOM');
      roomId = invite.room_id;
    }
    if (!roomId) {
      roomId = randomUUID();
      db.prepare('INSERT INTO rooms(id) VALUES(?)').run(roomId);
    }
    if (guest.roomId !== roomId) {
      // Only a new membership can choose a room-visible title.
      const title = displayTitle === undefined ? null : guestTitle(displayTitle);
      if (title === '') fail(400, 'INVALID_TITLE');
      const used = db.prepare('SELECT slot FROM members WHERE room_id=? ORDER BY slot').all(roomId);
      let slot = 1;
      for (const row of used) {
        if (row.slot !== slot) break;
        slot++;
      }
      if (slot > ROOM_CAPACITY) fail(409, 'ROOM_FULL');
      if (guest.roomId) {
        removeMember(db, guestId, guest.roomId, emptyDeadline, now);
        departedRoomId = guest.roomId;
      }
      const memberId = randomUUID();
      db.prepare('INSERT INTO members(id,room_id,guest_id,slot,offline_deadline,display_title) VALUES(?,?,?,?,?,?)').run(
        memberId,
        roomId,
        guestId,
        slot,
        initialDeadline,
        title
      );
      recordEntry(db, memberId, now);
      db.prepare('UPDATE rooms SET empty_deadline=NULL,revision=revision+1 WHERE id=?').run(roomId);
      changed = true;
    }
    db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(guestId, requestId, operation, roomId);
    return snapshot(db, guestId, roomId);
  });
  if (departedRoomId) onChanged(departedRoomId, guestId);
  if (changed) onChanged(result.roomId);
  return result;
}

export function invite(db, guestId, roomId, now) {
  requireMember(db, guestId, roomId);
  const raw = token();
  db.prepare('INSERT INTO invites VALUES(?,?,?)').run(digest(raw), roomId, now + 24 * 3600 * 1000);
  return { url: '/?invite=' + raw };
}

function removeMember(db, guestId, roomId, emptyDeadline, now) {
  const member = requireMember(db, guestId, roomId);
  leaveExperience(db, roomId, member.id, now);
  db.prepare('DELETE FROM members WHERE guest_id=? AND room_id=?').run(guestId, roomId);
  db.prepare(
    `UPDATE rooms SET revision=revision+1, empty_deadline=CASE
    WHEN NOT EXISTS(SELECT 1 FROM members WHERE room_id=?) THEN ? ELSE NULL END WHERE id=?`
  ).run(roomId, emptyDeadline, roomId);
}

export function leave(db, guestId, roomId, emptyDeadline, onChanged, now = Date.now()) {
  transaction(db, () => removeMember(db, guestId, roomId, emptyDeadline, now));
  onChanged(roomId, guestId);
  return me(db, guestId);
}
