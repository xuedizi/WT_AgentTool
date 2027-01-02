import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../server/db.js';
import { applyRoomCommand } from '../server/experience.js';
import { enter, invite, leave } from '../server/rooms.js';
import { digest } from '../server/session.js';

function oldDatabase(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ktv-three-seat-migration-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'old.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE guests(id TEXT PRIMARY KEY, email TEXT NOT NULL, avatar_id TEXT);
    CREATE TABLE rooms(id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, schema_version INTEGER NOT NULL DEFAULT 1, closed INTEGER NOT NULL DEFAULT 0, empty_deadline INTEGER);
    CREATE TABLE members(id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms, guest_id TEXT NOT NULL UNIQUE REFERENCES guests, slot INTEGER NOT NULL CHECK(slot BETWEEN 1 AND 3), journey TEXT NOT NULL DEFAULT 'taxi', offline_deadline INTEGER, UNIQUE(room_id,slot));
    CREATE INDEX members_deadline ON members(offline_deadline);
    CREATE TABLE lounge_commands(member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, command_id TEXT NOT NULL, signature TEXT NOT NULL, PRIMARY KEY(member_id,command_id));
    CREATE TABLE invites(token_hash TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms, expires_at INTEGER NOT NULL);
    CREATE TABLE lounge_state(room_id TEXT PRIMARY KEY REFERENCES rooms, state TEXT NOT NULL, wake_at INTEGER);
    CREATE TABLE receipts(guest_id TEXT NOT NULL REFERENCES guests, request_id TEXT NOT NULL, operation TEXT NOT NULL, room_id TEXT NOT NULL REFERENCES rooms, PRIMARY KEY(guest_id,request_id));
    CREATE TABLE trial_visits(member_id TEXT PRIMARY KEY, entered_at INTEGER NOT NULL, first_bid_at INTEGER, first_round TEXT, settled INTEGER NOT NULL DEFAULT 0, first_show_end INTEGER, restarted INTEGER NOT NULL DEFAULT 0);
    INSERT INTO guests VALUES('g1','g1@example.test','suit'),('g2','g2@example.test','suit'),('g3','g3@example.test','suit');
    INSERT INTO rooms(id,revision) VALUES('room',12);
    INSERT INTO members VALUES('m1','room','g1',1,'seated',NULL),('m2','room','g2',2,'seated',82000),('m3','room','g3',3,'taxi',83000);
    INSERT INTO trial_visits(member_id,entered_at,first_bid_at) VALUES('m1',500,1234);
    INSERT INTO receipts VALUES('g1','original','create','room');
    INSERT INTO lounge_state VALUES('room','{"people":{"m1":{"journey":"seated","companionId":"iris"}},"table":null,"presentation":null,"show":null}',NULL);
  `);
  db.prepare('INSERT INTO invites VALUES(?,?,?)').run(digest('old-invite'), 'room', 999999);
  db.prepare('INSERT INTO lounge_commands VALUES(?,?,?)').run('m1', 'board', JSON.stringify(['journey.advance', [], null, null]));
  assert.throws(() => db.exec("UPDATE members SET slot=10 WHERE id='m2'"), /CHECK/);
  db.close();
  return path;
}

test('opening a populated three-seat database admits ten through its existing invite and preserves receipts, metrics and foreign keys', (t) => {
  const path = oldDatabase(t);
  const opts = { now: 3000, initialDeadline: 99000, emptyDeadline: 40000, onChanged() {} };
  let db = openDatabase(path);
  try {
    const original = enter(db, 'g1', { requestId: 'original' }, null, opts);
    assert.equal(original.revision, 12);
    assert.equal(original.self.memberId, 'm1');
    assert.equal(original.self.companionId, 'iris');
    assert.equal(original.members[0].name, '来宾');
    assert.equal(db.prepare("SELECT offline_deadline FROM members WHERE id='m2'").get().offline_deadline, 82000);
    assert.equal(db.prepare("SELECT first_bid_at FROM trial_visits WHERE member_id='m1'").get().first_bid_at, 1234);
    applyRoomCommand(db, 'g1', 'room', { id: 'board', type: 'journey.advance' }, 3000, () => assert.fail('duplicate command was replayed'));
    for (let seat = 4; seat <= 10; seat++) {
      const id = 'g' + seat;
      db.prepare('INSERT INTO guests VALUES(?,?,?)').run(id, id + '@example.test', 'suit');
      const joined = enter(db, id, { requestId: 'old-link' }, 'old-invite', opts);
      assert.equal(joined.members.at(-1).slot, seat);
    }
    assert.throws(() => db.exec("UPDATE members SET slot=11 WHERE id='m1'"), /CHECK/);
    assert.throws(() => db.exec("UPDATE members SET slot=0 WHERE id='m1'"), /CHECK/);
    assert.throws(() => db.exec("UPDATE members SET slot=2 WHERE id='m1'"), /UNIQUE/);
    const version = db.prepare('PRAGMA schema_version').get().schema_version;
    db.close();
    db = openDatabase(path);
    assert.equal(db.prepare('PRAGMA schema_version').get().schema_version, version);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.throws(() => db.exec("INSERT INTO lounge_commands VALUES('missing','x','x')"), /FOREIGN KEY/);
    assert.ok(invite(db, 'g10', 'room', 3000).url);
    assert.equal(db.prepare("SELECT count(*) AS n FROM lounge_commands WHERE member_id='m1'").get().n, 1);
    leave(db, 'g1', 'room', 40000, () => {}, 3100);
    assert.equal(db.prepare("SELECT count(*) AS n FROM lounge_commands WHERE member_id='m1'").get().n, 0);
  } finally {
    db.close();
  }
});

test('a failed integrity check rolls back the membership rebuild without losing the old rows', (t) => {
  const path = oldDatabase(t);
  let raw = new DatabaseSync(path);
  raw.exec("PRAGMA foreign_keys=OFF; INSERT INTO lounge_commands VALUES('absent-member','x','x')");
  raw.close();
  assert.throws(() => openDatabase(path), /foreign key/i);
  raw = new DatabaseSync(path);
  try {
    assert.equal(raw.prepare('SELECT count(*) AS n FROM members').get().n, 3);
    assert.equal(raw.prepare('SELECT count(*) AS n FROM lounge_commands').get().n, 2);
    assert.throws(() => raw.exec("UPDATE members SET slot=4 WHERE id='m3'"), /CHECK/);
  } finally {
    raw.close();
  }
});
