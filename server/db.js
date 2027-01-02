import { ROOM_CAPACITY } from '../src/room-capacity.js';
import { initMetrics } from './metrics.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// SQLite cannot alter a CHECK constraint in place. Keep the old column layout,
// indexes and triggers, and keep child tables pointing at the stable members name.
function migrateMemberCapacity(db) {
  const { sql } = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='members'").get();
  const oldLimit = /CHECK\s*\(\s*slot\s+BETWEEN\s+1\s+AND\s+3\s*\)/i;
  if (!oldLimit.test(sql)) return;
  const definition = sql.slice(sql.indexOf('(')).replace(oldLimit, `CHECK(slot BETWEEN 1 AND ${ROOM_CAPACITY})`);
  const dependent = db.prepare(`SELECT sql FROM sqlite_schema WHERE tbl_name='members'
    AND type IN ('index','trigger') AND sql IS NOT NULL`).all();
  db.exec(`CREATE TABLE members_expanded ${definition}`);
  db.exec(`INSERT INTO members_expanded SELECT * FROM members;
    DROP TABLE members;
    ALTER TABLE members_expanded RENAME TO members`);
  for (const object of dependent) db.exec(object.sql);
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Foreign key check failed during members migration');
}

function initialize(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS guests(id TEXT PRIMARY KEY, email TEXT NOT NULL, avatar_id TEXT);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, guest_id TEXT NOT NULL REFERENCES guests, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, schema_version INTEGER NOT NULL DEFAULT 1, closed INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms, guest_id TEXT NOT NULL UNIQUE REFERENCES guests, slot INTEGER NOT NULL CHECK(slot BETWEEN 1 AND ${ROOM_CAPACITY}), journey TEXT NOT NULL DEFAULT 'taxi', UNIQUE(room_id,slot));
    CREATE TABLE IF NOT EXISTS invites(token_hash TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS lounge_state(room_id TEXT PRIMARY KEY REFERENCES rooms, state TEXT NOT NULL, wake_at INTEGER);
    CREATE INDEX IF NOT EXISTS lounge_wake ON lounge_state(wake_at);
    CREATE TABLE IF NOT EXISTS lounge_cups(room_id TEXT NOT NULL REFERENCES rooms, round_id TEXT NOT NULL, actor TEXT NOT NULL, hand TEXT NOT NULL, PRIMARY KEY(room_id,round_id,actor));
    CREATE TABLE IF NOT EXISTS lounge_commands(member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, command_id TEXT NOT NULL, signature TEXT NOT NULL, PRIMARY KEY(member_id,command_id));
    CREATE TABLE IF NOT EXISTS receipts(guest_id TEXT NOT NULL REFERENCES guests, request_id TEXT NOT NULL, operation TEXT NOT NULL, room_id TEXT NOT NULL REFERENCES rooms, PRIMARY KEY(guest_id,request_id));
  `);
  const columns = db.prepare('PRAGMA table_info(members)').all();
  if (!columns.some((column) => column.name === 'offline_deadline')) {
    db.exec('ALTER TABLE members ADD COLUMN offline_deadline INTEGER');
  }
  if (!columns.some(column => column.name === 'display_title')) {
    db.exec('ALTER TABLE members ADD COLUMN display_title TEXT');
  }
  migrateMemberCapacity(db);
  db.exec('CREATE INDEX IF NOT EXISTS members_deadline ON members(offline_deadline)');
  if (
    !db
      .prepare('PRAGMA table_info(rooms)')
      .all()
      .some((column) => column.name === 'empty_deadline')
  ) {
    db.exec('ALTER TABLE rooms ADD COLUMN empty_deadline INTEGER');
  }
  db.exec('CREATE INDEX IF NOT EXISTS rooms_empty ON rooms(empty_deadline)');
  initMetrics(db);
}

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    // Foreign-key enforcement must be disabled before BEGIN: dropping the old
    // parent would otherwise cascade-delete the members' command receipts.
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=OFF');
    transaction(db, () => initialize(db));
    db.exec('PRAGMA foreign_keys=ON');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function fail(status, code) {
  throw Object.assign(new Error(code), { status, code });
}
