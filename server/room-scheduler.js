import { advanceRooms } from './experience.js';
import { leave } from './rooms.js';

export function createRoomScheduler(db, { now, graceMs, emptyRoomMs, onRoomChanged }) {
  // A restart drops every connection; keep a grace period for its owner to reconnect.
  db.prepare('UPDATE members SET offline_deadline=? WHERE offline_deadline IS NULL').run(now() + graceMs);
  advanceRooms(db, now(), () => {}, true);

  const expired = 'SELECT room_id,guest_id,offline_deadline FROM members WHERE offline_deadline<=?';
  const closeEmpty = 'UPDATE rooms SET closed=1,empty_deadline=NULL WHERE empty_deadline<=?';
  const allExpired = db.prepare(expired + ' ORDER BY offline_deadline');
  const roomExpired = db.prepare(expired + ' AND room_id=? ORDER BY offline_deadline');
  const closeAll = db.prepare(closeEmpty);
  const closeRoom = db.prepare(closeEmpty + ' AND id=?');
  let sweeping = false;

  function sweep(roomId) {
    if (sweeping) return;
    sweeping = true;
    try {
      const time = now();
      const members = roomId === undefined ? allExpired.all(time) : roomExpired.all(time, roomId);
      for (const member of members) {
        leave(db, member.guest_id, member.room_id, member.offline_deadline + emptyRoomMs, onRoomChanged, time);
      }
      advanceRooms(db, time, onRoomChanged, false, roomId);
      if (roomId === undefined) closeAll.run(time);
      else closeRoom.run(time, roomId);
    } finally {
      sweeping = false;
    }
  }

  const timer = setInterval(() => sweep(), Math.min(graceMs, 250));
  timer.unref();
  return {
    refresh(roomId) { if (roomId) sweep(roomId); },
    close() { clearInterval(timer); }
  };
}
