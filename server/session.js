import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { fail, transaction } from './db.js';

export const avatars = new Map([
  ['suit', '商务西装'],
  ['casual', '都市休闲'],
  ['street', '潮流街头']
]);
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
const cookieName = 'ktv_v2_session';
const lifetimeSeconds = 30 * 24 * 3600;

export function currentGuest(db, req) {
  const raw = (req.headers.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1);
  if (!raw) return null;
  return (
    db
      .prepare('SELECT guest_id FROM sessions WHERE token_hash=? AND expires_at>?')
      .get(digest(raw), Date.now())?.guest_id ?? null
  );
}

export function me(db, guestId) {
  return db
    .prepare(
      `SELECT guests.id AS guestId, avatar_id AS avatarId, room_id AS roomId FROM guests
    LEFT JOIN members ON members.guest_id=guests.id WHERE guests.id=?`
    )
    .get(guestId);
}

export function register(db, req, res, email, secure) {
  if (
    typeof email !== 'string' ||
    email.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email.trim())
  )
    fail(400, 'INVALID_EMAIL');
  const existing = currentGuest(db, req);
  if (existing) return me(db, existing);
  const id = randomUUID();
  const raw = token();
  transaction(db, () => {
    db.prepare('INSERT INTO guests(id,email) VALUES(?,?)').run(id, email.trim());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
      digest(raw),
      id,
      Date.now() + lifetimeSeconds * 1000
    );
  });
  res.setHeader(
    'Set-Cookie',
    cookieName +
      '=' +
      raw +
      '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
      lifetimeSeconds +
      (secure ? '; Secure' : '')
  );
  return me(db, id);
}
