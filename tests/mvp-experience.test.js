import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/db.js';
import { enter, invite, leave, snapshot } from '../server/rooms.js';
import { applyRoomCommand, advanceRooms } from '../server/experience.js';
import { backgroundPlaylists } from '../src/background-catalog.js';

function setup(t, persistent = false) {
  const dir = persistent ? mkdtempSync(join(tmpdir(), 'lounge-recovery-')) : null;
  const path = dir ? join(dir, 'test.sqlite') : ':memory:';
  let db = openDatabase(path);
  t.after(() => {
    db.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  let time = 10_000,
    seq = 0;
  const guests = ['g1', 'g2', 'g3', 'g4'];
  for (const guest of guests)
    db.prepare('INSERT INTO guests VALUES(?,?,?)').run(guest, guest + '@example.org', 'casual');
  const opts = { now: time, initialDeadline: Infinity, emptyDeadline: time + 600000, onChanged() {} };
  const { roomId } = enter(db, guests[0], { requestId: 'create' }, undefined, opts);
  const view = (guest = 'g1') => snapshot(db, guest, roomId, time);
  const send = (type, payload = {}, guest = 'g1', id = String(++seq)) =>
    applyRoomCommand(db, guest, roomId, { type, payload, id }, time, () => {});
  const tick = (duration) => {
    time += duration;
    advanceRooms(db, time, () => {});
  };
  const add = (guest) =>
    db
      .prepare('INSERT INTO members(id,room_id,guest_id,slot) VALUES(?,?,?,?)')
      .run(guest + '-member', roomId, guest, guests.indexOf(guest) + 1);
  return {
    get db() {
      return db;
    },
    roomId,
    view,
    send,
    tick,
    add,
    time: () => time,
    restart(elapsed) {
      db.close();
      time += elapsed;
      db = openDatabase(path);
      advanceRooms(db, time, () => {}, true);
    }
  };
}
test('individual arrival resumes from server time and shares a single welcome table', (t) => {
  const { view, send, tick, add } = setup(t);
  send('journey.advance', {}, 'g1', 'cab');
  assert.equal(view().self.journey, 'driving');
  const revision = view().revision;
  send('journey.advance', {}, 'g1', 'cab');
  assert.equal(view().revision, revision);
  assert.throws(() => send('journey.skip', {}, 'g1', 'cab'), { code: 'REQUEST_CONFLICT' });
  tick(6000);
  assert.equal(view().self.journey, 'arrival');
  tick(9000);
  assert.equal(view().self.journey, 'seated');
  const table = view().table;
  assert.ok(table.placedAt > table.startsAt);
  add('g2');
  send('journey.advance', {}, 'g2');
  send('journey.skip', {}, 'g2');
  send('journey.skip', {}, 'g2');
  assert.equal(view('g2').self.journey, 'seated');
  assert.deepEqual(view('g2').table, table);
  assert.equal(new Set(view().members.map((m) => m.slot)).size, 2);
});
test('introduction gates selection, prevents ownership conflicts and releases departed companions', (t) => {
  const { db, roomId, view, send, tick, add, time } = setup(t);
  for (const guest of ['g1', 'g2', 'g3']) {
    if (guest !== 'g1') add(guest);
    send('journey.advance', {}, guest);
    send('journey.skip', {}, guest);
    send('journey.skip', {}, guest);
  }
  tick(5000);
  send('presentation.start');
  const p = view().presentation;
  assert.throws(() => send('companion.choose', { presentationId: p.id, companionId: 'iris' }), {
    code: 'INTRO_PLAYING'
  });
  assert.throws(() => send('presentation.start', {}, 'g2'), { code: 'ROOM_BUSY' });
  tick(p.readyAt - time());
  send('companion.choose', { presentationId: p.id, companionId: 'iris' });
  assert.equal(view().self.companionId, 'iris');
  send('presentation.start', {}, 'g2');
  const next = view().presentation;
  assert.deepEqual(next.candidates, ['luna', 'coco', 'beibei']);
  assert.throws(() => send('companion.choose', { presentationId: p.id, companionId: 'luna' }, 'g2'), {
    code: 'STALE_PRESENTATION'
  });
  leave(db, 'g2', roomId, time() + 600000, () => {}, time());
  assert.equal(view().presentation, null);
  send('presentation.start', {}, 'g3');
  assert.deepEqual(view().presentation.candidates, ['luna', 'coco', 'beibei']);
});
test('show with one invited companion has one synchronized segment and frees the room at its exact end', (t) => {
  const { view, send, tick, time, add, restart } = setup(t, true);
  send('journey.advance');
  send('journey.skip');
  send('journey.skip');
  tick(5000);
  send('presentation.start');
  const p = view().presentation;
  tick(p.readyAt - time());
  send('companion.choose', { presentationId: p.id, companionId: 'coco' });
  send('show.request');
  const show = view().show;
  assert.deepEqual(show.segments.map(s => s.companionId), ['coco']);
  assert.equal(new Set(show.segments.map(s => s.trackId)).size, 1);
  const playlist = backgroundPlaylists.find(list => list.name === '劲爆摇滚与朋克');
  for (const segment of show.segments) {
    const track = playlist.tracks.find(item => item.id === segment.trackId);
    assert.ok(track, segment.trackId + ' should be in the energetic background playlist');
    assert.equal(segment.title, track.title);
    assert.equal(segment.audioAsset, '/assets/music/background/' + track.id + '.mp3');
    assert.ok(segment.audioOffsetMs > 0 && segment.audioOffsetMs + segment.durationMs <= track.durationMs);
    assert.ok(Number.isFinite(segment.bpm) && segment.bpm > 0);
    assert.ok(segment.announcement.includes(track.title));
  }
  add('g2');
  restart(4000);
  assert.deepEqual(view('g2').show, show);
  send('show.request');
  assert.equal(view().show.id, show.id);
  assert.ok(show.segments.every((s) => s.endsAt - s.danceAt >= 20000));
  tick(show.endsAt - time());
  assert.equal(view().show, null);
  assert.equal(view().self.companionId, 'coco');
});

test('SQLite restart restores the private cup, keeps command receipts, and releases one queued show after an expired game', (t) => {
  const f = setup(t, true);
  f.send('journey.advance');
  f.send('journey.skip');
  f.send('journey.skip');
  f.tick(5000);
  f.send('presentation.start');
  const intro = f.view().presentation;
  f.tick(intro.readyAt - f.time());
  f.send('companion.choose', { presentationId: intro.id, companionId: 'luna' });
  f.send('dice.start', {}, 'g1', 'start-once');
  const round = f.view().dice;
  const command = {
    id: 'roll-once',
    type: 'dice.roll',
    payload: {},
    roundId: round.roundId,
    expectedRoundRevision: round.revision
  };
  applyRoomCommand(f.db, 'g1', f.roomId, command, f.time(), () => {});
  const hand = f.view().dice.hand;
  assert.equal(hand.length, 5);
  f.add('g2');
  assert.equal(f.view('g2').dice.hand, undefined);
  const state = JSON.parse(f.db.prepare('SELECT state FROM lounge_state').get().state);
  assert.equal(state.dice.round.hands, undefined);
  f.send('show.request');
  f.send('show.request');
  f.restart(500);
  assert.deepEqual(f.view().dice.hand, hand);
  applyRoomCommand(f.db, 'g1', f.roomId, command, f.time(), () => assert.fail('retry published twice'));
  f.restart(50000);
  const after = f.view();
  assert.equal(after.dice.phase, 'cancelled');
  assert.deepEqual(after.dice.result.losers, []);
  assert.deepEqual(after.show.segments.map(s => s.companionId), ['luna']);
  assert.equal(after.showQueued, false);
  f.tick(1000);
  assert.equal(f.view().show.id, after.show.id);
});

test('seated guests share a looping background playlist across switches, retries and restarts', (t) => {
  const { send, add, view, restart, tick, time } = setup(t, true);
  add('g2');
  for (const guest of ['g1', 'g2']) {
    send('journey.advance', {}, guest);
    send('journey.skip', {}, guest);
    send('journey.skip', {}, guest);
  }
  send('background.select', { trackId: 'crazy-glue' }, 'g2', 'change');
  const selected = { trackId: 'crazy-glue', startedAt: time() };
  assert.deepEqual(view().background, selected);
  tick(2000);
  send('background.select', { trackId: 'crazy-glue' }, 'g2', 'change');
  assert.deepEqual(view('g2').background, selected);
  assert.throws(() => send('background.select', { trackId: 'missing' }), { code: 'INVALID_TRACK' });
  restart(1000);
  assert.deepEqual(view().background, selected);
});

function prepareCast(f, guestCompanions) {
  for (const i of guestCompanions.keys()) {
    const guest = 'g' + (i + 1);
    if (i) f.add(guest);
    f.send('journey.advance', {}, guest);
    f.send('journey.skip', {}, guest);
    f.send('journey.skip', {}, guest);
  }
  f.tick(5000);
  for (const [i, companionId] of guestCompanions.entries()) {
    if (!companionId) continue;
    const guest = 'g' + (i + 1);
    f.send('presentation.start', {}, guest);
    const intro = f.view(guest).presentation;
    f.tick(intro.readyAt - f.time());
    f.send('companion.choose', { presentationId: intro.id, companionId }, guest);
  }
}

function requestShow(f, queue = false, cast = ['luna', 'iris', 'coco']) {
  prepareCast(f, cast);
  if (queue) f.send('dice.start');
  f.send('show.request');
  if (queue) f.restart(61000);
  return f.view().show;
}

test('a seated guest without a companion can request precisely the bound cast in program order', t => {
  const f = setup(t);
  prepareCast(f, [null, 'coco', 'iris']);
  f.send('show.request');
  const program = f.view().show;
  assert.deepEqual(program.segments.map(s => s.companionId), ['iris', 'coco']);
  assert.equal(new Set(program.segments.map(s => s.trackId)).size, 2);
});

test('a room without invited companions cannot start or queue a show', t => {
  const f = setup(t);
  prepareCast(f, [null, null]);
  assert.throws(() => f.send('show.request'), { code: 'COMPANION_REQUIRED' });
  assert.equal(f.view().show, null);
  f.send('dice.queue', { join: true }, 'g2');
  f.send('dice.start');
  assert.throws(() => f.send('show.request', {}, 'g2'), { code: 'COMPANION_REQUIRED' });
  assert.equal(f.view().showQueued, false);
});

test('transferring a guest removes their pending song without interrupting the active performance', t => {
  const f = setup(t);
  const show = requestShow(f, false, ['luna', 'iris']);
  f.send('show.audioReady', { showId: show.id, trackId: show.segments[0].trackId });
  const playing = f.view().show.segments[0];
  f.tick(playing.danceAt - f.time() + 200);
  const options = { now: f.time(), initialDeadline: Infinity, emptyDeadline: Infinity, onChanged() {} };
  const other = enter(f.db, 'g3', { requestId: 'other' }, undefined, options);
  const token = new URL(invite(f.db, 'g3', other.roomId, f.time()).url, 'http://localhost').searchParams.get('invite');
  enter(f.db, 'g2', { requestId: 'move', replaceRoomId: f.roomId }, token, options);
  assert.deepEqual(f.view().show, { ...show, segments: [playing], endsAt: playing.endsAt });
  assert.equal(snapshot(f.db, 'g2', other.roomId, f.time()).self.companionId, null);
});

test('the next invited performer starts immediately when the current owner leaves', t => {
  const f = setup(t);
  const show = requestShow(f, false, ['luna', 'coco', null]);
  f.send('show.audioReady', { showId: show.id, trackId: show.segments[0].trackId });
  f.tick(7000);
  leave(f.db, 'g1', f.roomId, Infinity, () => {}, f.time());
  const [next] = f.view('g3').show.segments;
  assert.equal(next.companionId, 'coco');
  assert.equal(next.trackId, show.segments[1].trackId);
  assert.equal(next.startsAt, f.time());
  assert.equal(next.kioskAt - next.startsAt, 2800);
  f.send('show.audioReady', { showId: show.id, trackId: next.trackId }, 'g3');
  assert.ok(Number.isFinite(f.view('g3').show.segments[0].walkAt));
  leave(f.db, 'g2', f.roomId, Infinity, () => {}, f.time());
  assert.equal(f.view('g3').show, null);
});

test('a queued program uses the cast still in the room after a departure', t => {
  const f = setup(t);
  prepareCast(f, ['coco', 'iris', null]);
  f.send('dice.start');
  f.send('show.request');
  leave(f.db, 'g2', f.roomId, Infinity, () => {}, f.time());
  f.tick(180000);
  assert.deepEqual(f.view().show.segments.map(s => s.companionId), ['coco']);
});

test('an empty queued cast cancels the pending show even with other seated guests', t => {
  const f = setup(t);
  prepareCast(f, ['iris', null]);
  f.send('dice.start');
  f.send('show.request');
  leave(f.db, 'g1', f.roomId, Infinity, () => {}, f.time());
  assert.equal(f.view('g2').showQueued, false);
  assert.equal(f.view('g2').show, null);
});

test('startup prunes old uninvited acts before their next wake and preserves the retained song', t => {
  const f = setup(t, true);
  const original = requestShow(f);
  const row = JSON.parse(f.db.prepare('SELECT state FROM lounge_state').get().state);
  row.people[f.view().self.memberId].companionId = null;
  row.people[f.view('g3').self.memberId].companionId = null;
  f.db.prepare('UPDATE lounge_state SET state=?').run(JSON.stringify(row));
  f.restart(1500);
  const saved = f.view().show;
  assert.deepEqual(saved.segments.map(s => s.companionId), ['iris']);
  assert.equal(saved.segments[0].startsAt, f.time());
  assert.equal(saved.segments[0].trackId, original.segments[1].trackId);
  assert.equal(saved.id, original.id);
  f.send('show.audioReady', { showId: saved.id, trackId: saved.segments[0].trackId });
  assert.ok(Number.isFinite(f.view().show.segments[0].walkAt));
});

test('only the first current-song readiness advances the shared schedule, including during the walk to the kiosk', (t) => {
  const f = setup(t, true);
  const show = requestShow(f, true);
  const [first, second, third] = show.segments;
  const ready = (segment, guest = 'g1', id = show.id) =>
    f.send('show.audioReady', { showId: id, trackId: segment.trackId }, guest);
  assert.ok(show.startsAt > f.time());
  const revision = f.view().revision;
  ready(first);
  f.tick(show.startsAt - f.time());
  ready(second);
  ready(first, 'g1', 'an-old-show');
  assert.equal(f.view().revision, revision);
  assert.equal(first.kioskAt, first.startsAt + 2800);
  assert.equal(first.walkAt, null);
  assert.equal(first.skipped, false);
  assert.equal(first.danceAt, first.kioskAt + 30000 + 1800);
  ready(first, 'g2');
  const synced = f.view().show;
  const [confirmed, moved, last] = synced.segments;
  assert.equal(confirmed.walkAt, first.kioskAt + 650);
  assert.equal(confirmed.danceAt, confirmed.walkAt + 1800);
  assert.equal(confirmed.endsAt, confirmed.danceAt + confirmed.durationMs + 1200);
  const gained = first.endsAt - confirmed.endsAt;
  assert.ok(gained > 0);
  for (const [old, next] of [[second, moved], [third, last]]) {
    for (const key of ['startsAt', 'kioskAt', 'danceAt', 'endsAt']) assert.equal(next[key], old[key] - gained);
    assert.equal(next.walkAt, null);
  }
  assert.equal(synced.endsAt, last.endsAt);
  assert.equal(moved.startsAt, confirmed.endsAt);
  f.restart(1000);
  ready(first);
  assert.deepEqual(f.view('g2').show, synced);
  assert.equal(f.view().revision, revision + 1);
  f.tick(moved.kioskAt + 12000 - f.time());
  ready(first);
  ready(moved);
  const late = f.view().show.segments[1];
  assert.equal(late.walkAt, f.time());
  assert.equal(late.danceAt, f.time() + 1800);
});

test('missing audio gives the performer an exit without a dance and later songs survive restarts', (t) => {
  const f = setup(t, true);
  const show = requestShow(f);
  const [first] = show.segments;
  const timeout = first.startsAt + 2800 + 30000;
  f.restart(timeout - f.time() - 1);
  assert.equal(f.view().show.segments[0].skipped, false);
  f.restart(1);
  f.send('show.audioReady', { showId: show.id, trackId: first.trackId });
  const [skipped, next] = f.view().show.segments;
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.walkAt, null);
  assert.equal(skipped.returnAt, timeout);
  assert.equal(skipped.endsAt, timeout + 1200);
  assert.ok(skipped.danceAt >= skipped.endsAt);
  assert.equal(next.startsAt, skipped.endsAt);
  f.tick(next.startsAt - f.time());
  f.send('show.audioReady', { showId: show.id, trackId: next.trackId });
  const confirmed = f.view().show.segments[1];
  assert.equal(confirmed.walkAt, next.kioskAt + 650);
  const final = f.view().show.segments[2];
  f.restart(final.kioskAt + 30000 + 1199 - f.time());
  assert.ok(f.view().show.segments[2].skipped);
  assert.equal(f.view().show.endsAt, f.time() + 1);
  f.tick(1);
  assert.equal(f.view().show, null);
});

test('a single recovery tick catches up across every unattended song', (t) => {
  const f = setup(t, true);
  const show = requestShow(f);
  const exitAt = show.startsAt + 3 * (2800 + 30000 + 1200);
  assert.ok(show.endsAt > exitAt);
  f.restart(exitAt - f.time());
  assert.equal(f.view().show, null);
  f.send('dice.start');
  assert.ok(f.view().dice.roundId);
});

test('active shows persisted before audio gating retain their original fixed timeline', (t) => {
  const f = setup(t, true);
  const show = requestShow(f);
  let cursor = show.startsAt;
  for (const segment of show.segments) {
    delete segment.kioskAt;
    delete segment.walkAt;
    delete segment.skipped;
    segment.startsAt = cursor;
    segment.danceAt = cursor + 2400;
    cursor = segment.endsAt = segment.danceAt + segment.durationMs + 1200;
  }
  show.endsAt = cursor;
  const state = JSON.parse(f.db.prepare('SELECT state FROM lounge_state').get().state);
  state.show = show;
  f.db.prepare('UPDATE lounge_state SET state=?,wake_at=?').run(JSON.stringify(state), show.endsAt);
  f.restart(4000);
  f.send('show.audioReady', { showId: show.id, trackId: show.segments[0].trackId });
  assert.deepEqual(f.view().show, show);

  // An older database may contain the full cast even though only its current dancer was invited.
  state.people[f.view().self.memberId].companionId = null;
  state.people[f.view('g3').self.memberId].companionId = null;
  f.db.prepare('UPDATE lounge_state SET state=?').run(JSON.stringify(state));
  const active = show.segments[1];
  f.restart(active.danceAt + 500 - f.time());
  assert.deepEqual(f.view().show, {
    ...show, startsAt: active.startsAt, endsAt: active.endsAt, segments: [active]
  });
  f.tick(active.endsAt - f.time());
  assert.equal(f.view().show, null);
});

test('a delayed room wake cannot confirm songs out of sequence using a superseded schedule', (t) => {
  const f = setup(t);
  const show = requestShow(f);
  const second = show.segments[1];
  applyRoomCommand(f.db, 'g1', f.roomId, {
    id: 'delayed', type: 'show.audioReady', payload: { showId: show.id, trackId: second.trackId }
  }, second.startsAt, () => assert.fail('pending first song must be resolved first'));
  assert.deepEqual(f.view().show, show);
});

test('a newly joined audience member can report their song is buffered while watching the show', (t) => {
  const f = setup(t);
  const show = requestShow(f, false, ['luna']);
  f.add('g3');
  f.tick(show.startsAt - f.time());
  f.send('show.audioReady', {showId: show.id, trackId: show.segments[0].trackId}, 'g3');
  assert.ok(Number.isFinite(f.view().show.segments[0].walkAt));
  assert.equal(f.view('g3').self.journey, 'taxi');
});

test('贝贝与原有三位佳丽能同时入座并各自参加一次轮舞', t => {
  const f = setup(t);
  const show = requestShow(f, false, ['beibei', 'iris', 'coco', 'luna']);
  assert.equal(f.view().self.companionId, 'beibei');
  assert.deepEqual(show.segments.map(s => s.companionId), ['luna', 'iris', 'coco', 'beibei']);
  assert.equal(new Set(show.segments.map(s => s.trackId)).size, 4);
});
