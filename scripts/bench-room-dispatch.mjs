// In-process SQLite service benchmark. Run with node scripts/bench-room-dispatch.mjs.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StatementSync } from 'node:sqlite';
import { createRoomService } from '../server/api.js';
import { openDatabase } from '../server/db.js';
import { digest } from '../server/session.js';

const directory = mkdtempSync(join(tmpdir(), 'ktv-dispatch-'));
const databasePath = join(directory, 'rooms.sqlite');
const roomId = 'r0';
const requests = [];

function seed() {
  const db = openDatabase(databasePath);
  try {
    db.exec('BEGIN IMMEDIATE');
    for (let i = 0; i <= 100; i++) db.prepare('INSERT INTO rooms(id) VALUES(?)').run('r' + i);
    const people = {};
    for (let i = 0; i < 10; i++) {
      const guest = 'g' + i, member = 'm' + i, session = 'test-session-' + i;
      db.prepare('INSERT INTO guests VALUES(?,?,?)').run(guest, 'guest@example.test', 'suit');
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(session), guest, Date.now() + 600000);
      db.prepare('INSERT INTO members(id,guest_id,room_id,slot) VALUES(?,?,?,?)').run(member, guest, roomId, i + 1);
      people[member] = { journey: 'seated', journeyAt: 1000 };
      requests.push({ headers: { cookie: 'ktv_v2_session=' + session } });
    }
    db.prepare('INSERT INTO lounge_state VALUES(?,?,NULL)').run(roomId, JSON.stringify({people, table:{endsAt:1500}}));
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

// Count executed prepared statements, including repeated executions of a cached statement.
// Transaction BEGIN/COMMIT via db.exec and actual network transfers are outside this count.
let statements = 0, globalSweeps = 0;
function instrument() {
  for (const method of ['get', 'all', 'run']) {
    const original = StatementSync.prototype[method];
    StatementSync.prototype[method] = function (...args) {
      statements++;
      if (/FROM members WHERE offline_deadline<=\? ORDER BY/.test(this.sourceSQL)) globalSweeps++;
      return original.apply(this, args);
    };
  }
}

let service, recipients = 0, sequence = 0;
try {
  seed();
  instrument();
  service = createRoomService({ databasePath, onRoomChanged(id) {
    for (const req of requests.slice(0, recipients)) {
      const guest = service.resolveMember(req, id);
      JSON.stringify(service.snapshot(guest, id));
    }
  }});
  for (recipients of [0, 10]) {
    const samples = [];
    for (let i = 0; i < 250; i++) {
      statements = globalSweeps = 0;
      const start = performance.now();
      service.resolveMember(requests[0], roomId);
      service.command(requests[0], roomId, { id: 'c' + ++sequence, type: 'background.select',
        payload: {trackId: i % 2 ? 'destroyer' : 'warmachine'} });
      if (i >= 50) samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    console.log({ recipients, statements, globalSweeps, samples: samples.length,
      p50Ms: Number(samples[99].toFixed(3)), p95Ms: Number(samples[189].toFixed(3)) });
  }
} finally {
  service?.close();
  rmSync(directory, { recursive: true, force: true });
}
