import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/db.js';
import { enter, invite, leave, snapshot } from '../server/rooms.js';
import { applyRoomCommand, advanceRooms } from '../server/experience.js';
import { backgroundPlaylists, energeticTracks } from '../src/background-catalog.js';
import { startShow, confirmShowAudio } from '../server/show.js';

const roster = ['luna','iris','coco','beibei','mila','qingtian','xiaotang','ruoxi','ningning','yewu','taotao'];
const available = (...taken) => roster.filter(id => !taken.includes(id));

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
  const opts = { now: time, initialDeadline: null, emptyDeadline: time + 600000, onChanged() {} };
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
test('group greeting gates selection, prevents ownership conflicts and releases departed companions', (t) => {
  const { db, roomId, view, send, tick, add, time } = setup(t);
  for (const guest of ['g1', 'g2', 'g3']) {
    if (guest !== 'g1') add(guest);
    send('journey.advance', {}, guest);
    send('journey.skip', {}, guest);
    send('journey.skip', {}, guest);
  }
  tick(view().table.endsAt - time());
  send('presentation.start');
  const p = view().presentation;
  assert.throws(() => send('companion.choose', { presentationId: p.id, companionId: 'iris' }), {
    code: 'INTRO_PLAYING'
  });
  assert.throws(() => send('presentation.start', {}, 'g2'), { code: 'ROOM_BUSY' });
  tick(p.readyAt - time());
  const payload = { presentationId: p.id, companionId: 'iris' };
  assert.throws(() => send('companion.choose', payload, 'g2'), { code: 'NOT_PRESENTER' });
  assert.throws(() => send('companion.choose', {...payload, companionId:'hostess'}), { code: 'UNAVAILABLE' });
  // A tap can arrive before the expiry timer gets its next turn.
  assert.throws(() => applyRoomCommand(db, 'g1', roomId, {id:'late',type:'companion.choose',payload},
    p.expiresAt, () => {}), {code:'STALE_PRESENTATION'});
  send('companion.choose', { presentationId: p.id, companionId: 'iris' });
  assert.equal(view().self.companionId, 'iris');
  send('presentation.start', {}, 'g2');
  const next = view().presentation;
  assert.deepEqual(next.candidates, available('iris'));
  assert.throws(() => send('companion.choose', { presentationId: p.id, companionId: 'luna' }, 'g2'), {
    code: 'STALE_PRESENTATION'
  });
  leave(db, 'g2', roomId, time() + 600000, () => {}, time());
  assert.equal(view().presentation, null);
  assert.equal(view().toast.turns.length,2);
  tick(view().toast.endsAt-time());
  send('presentation.start', {}, 'g3');
  assert.deepEqual(view().presentation.candidates, available('iris'));
});
test('show with one invited companion has one synchronized segment and frees the room at its exact end', (t) => {
  const { view, send, tick, time, add, restart } = setup(t, true);
  send('journey.advance');
  send('journey.skip');
  send('journey.skip');
  tick(view().table.endsAt - time());
  send('presentation.start');
  const p = view().presentation;
  tick(p.readyAt - time());
  send('companion.choose', { presentationId: p.id, companionId: 'coco' });
  tick(view().toast.endsAt - time());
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
  f.tick(f.view().table.endsAt - f.time());
  f.send('presentation.start');
  const intro = f.view().presentation;
  f.tick(intro.readyAt - f.time());
  f.send('companion.choose', { presentationId: intro.id, companionId: 'luna' });
  f.tick(f.view().toast.endsAt - f.time());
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
  assert.equal(after.show.facingSlot,1);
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

test('手动暂停只冻结背景音乐，跨席、重试和重启后从原位续播', t => {
  const f = setup(t, true);
  assert.throws(() => f.send('background.pause'), {code:'NOT_SEATED'});
  prepareCast(f, [null, null]);
  const opening = f.view().background;
  f.tick(2600);
  const pausedAt = f.time();
  f.send('background.pause', {}, 'g1', 'pause');
  const frozen = {...opening, pausedAt, manualPaused:true};
  assert.deepEqual(f.view('g2').background, frozen);
  const revision = f.view().revision;
  f.restart(7600);
  f.send('background.pause', {}, 'g2');
  assert.equal(f.view().revision, revision);
  assert.deepEqual(f.view().background, frozen);
  f.send('background.resume', {}, 'g2');
  f.send('background.pause', {}, 'g1', 'pause');
  f.send('background.resume');
  assert.deepEqual(f.view().background, {...opening, startedAt:opening.startedAt + 7600});
  assert.equal(f.view().revision, revision + 1);
});

test('手动暂停和选人可各自解除，暂停时切歌仍停在新歌开头', t => {
  for (const resumeFirst of [true, false]) {
    const f = setup(t);
    prepareCast(f, [null]);
    f.send('background.pause');
    f.tick(3000);
    f.send('presentation.start');
    const p = f.view().presentation;
    f.tick(2000);
    f.send('background.select', {trackId:'crazy-glue'});
    const changed = f.time();
    if (resumeFirst) f.send('background.resume');
    f.tick(p.readyAt - f.time());
    assert.equal(f.view().background.pausedAt, changed);
    f.send('companion.choose', {presentationId:p.id, companionId:'iris'});
    const toast = f.view().toast;
    if (!resumeFirst) {
      f.tick(1000);
      assert.deepEqual(f.view().background, {trackId:'crazy-glue', startedAt:changed, pausedAt:changed, manualPaused:true});
      f.send('background.resume');
    }
    assert.deepEqual(f.view().background, {trackId:'crazy-glue', startedAt:f.time()});
    assert.deepEqual(f.view().toast, toast);
  }
});

function prepareCast(f, guestCompanions) {
  for (const i of guestCompanions.keys()) {
    const guest = 'g' + (i + 1);
    if (i) f.add(guest);
    f.send('journey.advance', {}, guest);
    f.send('journey.skip', {}, guest);
    f.send('journey.skip', {}, guest);
  }
  f.tick(f.view().table.endsAt - f.time());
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
  if (f.view().toast) f.tick(f.view().toast.endsAt - f.time());
  if (queue) f.send('dice.start');
  f.send('show.request');
  if (queue) f.restart(61000);
  return f.view().show;
}

test('背景音乐暂停和继续不改变骰局截止时间或演出排期', t => {
  const f = setup(t);
  prepareCast(f, ['luna']);
  f.tick(f.view().toast.endsAt - f.time());
  f.send('dice.start');
  const {deadline, roundId} = f.view().dice;
  f.send('background.pause');
  f.tick(1500);
  assert.equal(f.view().dice.roundId, roundId);
  assert.equal(f.view().dice.deadline, deadline);
  f.tick(deadline - f.time() + 1);
  assert.equal(f.view().dice.result.reason, '摇骰超时');
  assert.equal(f.view().dice.endedAt, deadline);
  assert.equal(f.view().background.manualPaused, true);
  f.send('background.resume');

  const other = setup(t);
  const show = requestShow(other, false, ['iris']);
  other.send('show.audioReady', {showId:show.id, trackId:show.segments[0].trackId});
  const program = other.view().show;
  other.tick(program.segments[0].danceAt - other.time() + 100);
  other.send('background.pause');
  other.tick(2000);
  assert.deepEqual(other.view().show, program);
  other.send('background.resume');
  assert.deepEqual(other.view().show, program);
});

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
  assert.equal(show.segments.at(-1).durationMs,31000);
});

test('贝贝独舞加时覆盖全部曲目，双人舞保持原长，重复就绪不再延长',()=>{
  for (const partner of [undefined,'guest-1']) {
    const show=startShow(100,new Set(['beibei']),partner);
    const seg=show.segments[0];
    assert.equal(seg.durationMs,partner ? 24000 : 31000);
    for(const song of energeticTracks)
      assert.ok(song.durationMs-song.danceOffsetMs>=seg.durationMs,song.id);
    const audio={showId:show.id,trackId:seg.trackId};
    assert.ok(confirmShowAudio(show,audio,seg.kioskAt));
    assert.equal(confirmShowAudio(show,audio,seg.kioskAt+50),false);
    assert.equal(show.endsAt,seg.danceAt+seg.durationMs+(partner ? 9000 : 1200));
  }
});

test('party persists private rolls, deduplicates moves, excludes dice and releases queued show', (t) => {
  const f = setup(t, true);
  prepareCast(f, ['luna', null]);
  const a = f.view().self.memberId,
    b = f.view('g2').self.memberId;
  f.send('game.queue', { kind: 'bull' }, 'g2');
  f.send('game.start', { kind: 'bull', players: [a, b, 'luna'] });
  assert.throws(() => f.send('dice.start'), /ROOM_BUSY/);
  assert.throws(() => f.send('presentation.start', {}, 'g2'), /ROOM_BUSY/);
  const r = f.view().party.round;
  const roll = () =>
    applyRoomCommand(
      f.db,
      'g1',
      f.roomId,
      { id: 'roll', type: 'game.move', roundId: r.roundId, expectedRoundRevision: r.revision },
      f.time(),
      () => {}
    );
  roll();
  const mine = f.view().party.round.mine;
  f.send('show.request');
  f.restart(500);
  roll();
  assert.deepEqual(f.view().party.round.mine, mine);
  assert.equal(f.view('g2').party.round.mine, undefined);
  assert.equal(f.view().showQueued, true);
  f.restart(46000);
  assert.equal(f.view().party.round.phase, 'cancelled');
  assert.ok(f.view().show);
});

test('准备介绍时不走台词和选择时钟，按座位确认，最后就绪才进场', t => {
  const f = setup(t, true);
  prepareCast(f, [null, 'iris']);
  f.send('presentation.start', { waitForModels: true }, 'g1', 'call');
  const pending = f.view().preparation;
  const ref = { presentationId: pending.id };
  assert.deepEqual(pending.candidates, available('iris'));
  assert.equal(f.view('g2').presentation, null);
  assert.equal(pending.needsReady, true);
  assert.equal(pending.waitingForModels, undefined);
  assert.throws(() => f.send('presentation.start', {}, 'g2'), /ROOM_BUSY/);
  assert.throws(() => f.send('game.start', {kind:'bull',players:[]}), /ROOM_BUSY/);
  assert.throws(() => f.send('show.request'), /ROOM_BUSY/);
  assert.throws(() => f.send('companion.choose', {...ref, companionId:'coco'}), /INTRO_PLAYING/);
  assert.throws(() => f.send('presentation.cancel', ref, 'g2'), /NOT_PRESENTER/);
  f.send('presentation.ready', ref, 'g2');
  assert.equal(f.view('g2').preparation.needsReady, false);
  assert.equal(f.view().preparation.needsReady, true);
  f.restart(50000);
  f.send('presentation.start', { waitForModels:true }, 'g1', 'call');
  assert.equal(f.view().presentation, null);
  f.send('presentation.ready', ref, 'g1', 'go');
  const batch = f.view().presentation;
  assert.equal(batch.id, pending.id);
  assert.equal(batch.startsAt, f.time());
  assert.deepEqual(batch.greeting, { text:'老板好！', startsAt:f.time()+7000, endsAt:f.time()+8500 });
  assert.equal(batch.lines[0].startsAt, batch.greeting.endsAt + 300);
  assert.equal(batch.expiresAt, batch.readyAt + 60000);
  assert.equal(f.view().preparation, null);
  f.tick(2000);
  f.send('presentation.ready', ref, 'g1', 'go');
  f.send('presentation.ready', ref);
  assert.deepEqual(f.view('g2').presentation, batch);
});

test('慢旁观端仅短暂等待，发起人未就绪则超时释放，取消、离席及过期回执不会开场', t => {
  const f = setup(t, true);
  prepareCast(f, [null, null]);
  function start() {
    f.send('presentation.start', {waitForModels:true});
    return {presentationId:f.view().preparation.id};
  }
  const first = start();
  f.send('presentation.cancel', first);
  assert.equal(f.view().preparation, null);
  const second = start();
  assert.throws(() => f.send('presentation.ready', first), /STALE_PRESENTATION/);
  assert.throws(() => f.send('presentation.cancel', first), /STALE_PRESENTATION/);
  f.restart(90000);
  assert.equal(f.view().preparation, null);
  assert.equal(f.view().presentation, null);
  assert.throws(() => f.send('presentation.ready', second), /STALE_PRESENTATION/);
  const third = start();
  f.send('presentation.ready', third);
  assert.equal(f.view('g2').preparation.ownerReady, true);
  f.tick(4999);
  assert.equal(f.view().presentation, null);
  f.tick(1);
  assert.equal(f.view().presentation.readyAt, f.time()+100300);
  f.tick(160300);
  start();
  leave(f.db, 'g1', f.roomId, f.time()+600000, () => {}, f.time());
  assert.equal(f.view('g2').preparation, null);
  assert.equal(f.view('g2').presentation, null);
});

test('迎宾只等待本人，重连保留等待，迟到确认从迎宾首帧开始，旧回执无效', t => {
  const { send, view, tick, restart, add, time } = setup(t, true);
  add('g2');
  send('journey.advance', {waitForGuide:true});
  const journeyAt = time();
  send('journey.advance', {waitForGuide:true}, 'g2');
  send('journey.guideReady', {journeyAt}, 'g2');
  tick(5999);
  assert.equal(view('g2').self.journey,'driving');
  restart(3001);
  assert.equal(view('g2').self.journey,'arrival');
  assert.ok(view('g2').members.every(m => !('guide' in m)));
  send('journey.guideReady', {journeyAt:journeyAt-1});
  assert.equal(view().self.journey,'driving');
  assert.ok(view().self.guide);
  send('journey.guideReady', {journeyAt});
  assert.equal(view().self.journeyAt,time());
  const revision = view().revision;
  send('journey.guideReady', {journeyAt});
  assert.equal(view().revision,revision);
  tick(8999);
  assert.equal(view().self.journey,'arrival');
  tick(1);
  assert.equal(view().self.journey,'seated');
});
test('跳过行车后可等安姐、直接入座或超时入座，送桌只开始一次', t => {
  const {send, view, add, tick, time} = setup(t);
  for (const g of ['g1','g2','g3']) {
    if (g !== 'g1') add(g);
    send('journey.advance',{waitForGuide:true},g);
    send('journey.skip',{from:'driving'},g);
    assert.ok(view(g).self.guide.skipped);
  }
  send('journey.guideReady',{journeyAt:time()});
  assert.equal(view().self.journey,'arrival');
  send('journey.skip',{from:'driving',to:'seated'},'g2');
  send('journey.guideReady',{journeyAt:time()},'g2');
  assert.equal(view('g2').self.journey,'seated');
  const table = view().table;
  tick(60000);
  assert.equal(view('g3').self.journey,'seated');
  assert.deepEqual(view().table,table);
});

test('远席走完过道再齐声问好，重启保留原排期，问好期间不可选人', t => {
  const f = setup(t, true);
  prepareCast(f, ['luna','iris','coco',null]);
  f.send('presentation.start', {}, 'g4');
  const batch = f.view().presentation;
  assert.deepEqual(batch.candidates, roster.slice(3));
  assert.equal(batch.greeting.startsAt, f.time() + 9200);
  assert.equal(batch.readyAt, batch.lines.at(-1).endsAt);
  f.restart(9600);
  assert.deepEqual(f.view('g4').presentation, batch);
  assert.throws(() => f.send('companion.choose', {presentationId:batch.id, companionId:'beibei'}, 'g4'),
    {code:'INTRO_PLAYING'});
});

test('问好结束的瞬间和介绍中可选未发言者，重启、重复提交与其他席位不能改选', t => {
  for (const delay of [0, 1200, 65000]) {
    const f = setup(t, true);
    prepareCast(f, [null, null]);
    f.send('presentation.start');
    const batch = f.view().presentation;
    assert.deepEqual(batch.candidates, roster.slice(0,10));
    const choice = {presentationId:batch.id, companionId:'yewu'};
    f.tick(batch.greeting.endsAt - f.time() - 1);
    assert.throws(() => f.send('companion.choose', choice), /INTRO_PLAYING/);
    f.restart(1 + delay);
    assert.ok(f.time() < batch.lines.at(-1).startsAt);
    assert.throws(() => f.send('companion.choose', choice, 'g2'), /NOT_PRESENTER/);
    assert.throws(() => f.send('companion.choose', {...choice, companionId:'taotao'}), /UNAVAILABLE/);
    f.send('companion.choose', choice, 'g1', 'early');
    f.send('companion.choose', choice, 'g1', 'early');
    assert.throws(() => f.send('companion.choose', {...choice, companionId:'iris'}), /STALE_PRESENTATION/);
    assert.equal(f.view('g2').presentation, null);
    assert.equal(f.view().self.companionId, 'yewu');
    assert.equal(f.view().self.chosenAt, batch.greeting.endsAt + delay);
  }
});

test('全员选好后安姐按席位逐一敬酒，随后佳丽各敬自己的顾客。重连、重试不重排', t => {
  const f = setup(t, true);
  prepareCast(f, [null, 'iris']);
  assert.equal(f.view().toast, null);
  f.send('presentation.start');
  const intro = f.view().presentation;
  f.tick(intro.readyAt - f.time());
  const payload = { presentationId:intro.id, companionId:'luna' };
  f.send('companion.choose', payload, 'g1', 'last');
  const { toast, self } = f.view();
  const other = f.view('g2').self;
  assert.deepEqual(toast.turns.map(t => [t.speaker, t.memberId]), [
    ['hostess',self.memberId], ['hostess',other.memberId], ['luna',self.memberId], ['iris',other.memberId]
  ]);
  assert.equal(toast.turns[0].startsAt, f.time() + 3000);
  assert.equal(toast.endsAt, f.time() + 30000);
  for (const turn of toast.turns) {
    if (turn.speaker === 'hostess') assert.equal(turn.greetingAt,undefined);
    else {
      assert.equal(turn.greetingAt - turn.startsAt,4500);
      assert.equal(turn.endsAt - turn.greetingAt,4000);
    }
  }
  for (const type of ['presentation.start','dice.start','game.start','show.request'])
    assert.throws(() => f.send(type), /ROOM_BUSY/);
  f.send('background.select', { trackId:'crazy-glue' });
  f.restart(9200);
  f.send('companion.choose', payload, 'g1', 'last');
  assert.deepEqual(f.view('g2').toast, toast);
  f.add('g3');
  assert.deepEqual(f.view('g3').toast, toast);
  f.tick(toast.endsAt - f.time() - 1);
  assert.throws(() => f.send('show.request'), /ROOM_BUSY/);
  f.tick(1);
  assert.equal(f.view().toast, null);
  const sofa = {id:toast.id, startsAt:toast.endsAt, slot:2};
  assert.deepEqual(f.view().sofa, sofa);
  f.restart(1900);
  assert.deepEqual(f.view('g2').sofa, sofa);
  f.send('companion.choose', payload, 'g1', 'last');
  assert.deepEqual(f.view().sofa, sofa);
  assert.equal(f.view().toast, null);
  f.send('show.request');
  assert.ok(f.view().show);
});

test('未选顾客离席后剩余顾客全员就绪。敬酒中离席立即跳过其余轮次，不重复已完成的敬酒', t => {
  const f = setup(t, true);
  prepareCast(f, ['coco', 'iris', null]);
  const remove = id => leave(f.db, id, f.roomId, Infinity, () => {}, f.time());
  assert.equal(f.view().toast, null);
  assert.ok(f.view().background.pausedAt);
  remove('g3');
  assert.equal(f.view().background.pausedAt, undefined);
  const original = f.view().toast;
  assert.equal(original.turns.length, 4);
  f.tick(9000);
  remove('g2');
  const next = f.view().toast;
  assert.deepEqual(next.turns.map(turn => turn.speaker), ['hostess', 'coco']);
  assert.equal(next.turns[0].endsAt, original.turns[0].endsAt);
  assert.equal(next.turns[1].startsAt, f.time());
  assert.equal(next.turns[1].greetingAt, f.time()+4500);
  f.restart(5000);
  assert.deepEqual(f.view().toast,next);
  f.tick(next.endsAt - f.time());
  assert.equal(f.view().toast, null);
  assert.deepEqual(f.view().sofa, {id:original.id, startsAt:next.endsAt, slot:1});
  f.add('g3');
  remove('g3');
  assert.equal(f.view().toast, null);
});

test('四位已入座，第五人仍能选新佳丽或暂缓后开局', t => {
  const f = setup(t, true);
  f.db.prepare('INSERT INTO guests VALUES(?,?,?)').run('g5','fifth@example.org','casual');
  f.db.prepare('INSERT INTO members(id,room_id,guest_id,slot) VALUES(?,?,?,?)').run('fifth',f.roomId,'g5',5);
  f.send('journey.advance', {}, 'g5');
  prepareCast(f, ['iris', 'beibei', 'luna', 'coco']);
  assert.equal(f.view('g5').self.journey, 'seated');
  f.tick(3000);
  assert.ok(f.view('g5').self.castOffer);
  answerCast(f,'g5','presentation.dismiss');
  assert.equal(f.view().background.pausedAt, undefined);
  const {toast} = f.view();
  assert.equal(toast.turns.length, 8);
  assert.deepEqual(toast.turns.slice(4).map(turn => turn.speaker), ['iris','beibei','luna','coco']);
  f.restart(toast.endsAt - f.time()+10000);
  assert.equal(f.view().toast, null);
  f.send('presentation.start',{waitForModels:true},'g5');
  const pending=f.view('g5').preparation;
  assert.deepEqual(pending.candidates,roster.slice(4));
  f.send('presentation.cancel',{presentationId:pending.id},'g5');
  f.send('dice.start',{players:['fifth','iris']},'g5');
  leave(f.db,'g4',f.roomId,Infinity,()=>{},f.time());
  assert.equal(f.view('g5').self.castOffer,undefined);
  f.tick(61000);
  assert.equal(f.view('g5').self.castOffer,undefined);
  assert.equal(f.view().toast,null);
});

test('本席独舞只排一人，重试和重启不重开，回座结果只给本席', t => {
  const f = setup(t,true);
  prepareCast(f,['luna','coco']);
  f.tick(f.view().toast.endsAt-f.time()+10000);
  const payload = {round:f.view().sofa.id};
  assert.throws(()=>f.send('show.solo',{round:'stale'}),{code:'ROOM_BUSY'});
  f.send('show.solo',payload,'g2','solo');
  const show = f.view().show;
  assert.equal(show.solo,true);
  assert.deepEqual(show.segments.map(s=>s.companionId),['coco']);
  assert.throws(()=>f.send('show.solo',payload),{code:'ROOM_BUSY'});
  f.send('show.solo',payload,'g2','solo');
  f.send('show.audioReady',{showId:show.id,trackId:show.segments[0].trackId});
  f.restart(6000);
  assert.equal(f.view().show.id,show.id);
  f.tick(f.view().show.endsAt-f.time());
  assert.equal(f.view().show,null);
  assert.equal(f.view('g2').self.soloReturn.skipped,false);
  assert.doesNotMatch(JSON.stringify(f.view()),/soloReturn/);
  f.send('show.solo',payload,'g2','solo');
  assert.equal(f.view().show,null);
  f.send('show.solo',payload,'g2');
  f.tick(36000);
  assert.equal(f.view('g2').self.soloReturn.skipped,true);
  f.send('show.request');
  assert.equal(f.view().show.segments.length,2);
  assert.equal(f.view('g2').self.soloReturn,undefined);
});

test('独舞中途离席释放舞台，迟到就绪不会给其他席位安排演出或续聊', t => {
  const f = setup(t);
  prepareCast(f,['luna','coco']);
  f.tick(f.view().toast.endsAt-f.time()+10000);
  f.send('show.solo',{round:f.view().sofa.id});
  const {id,segments} = f.view().show;
  leave(f.db,'g1',f.roomId,Infinity,()=>{},f.time());
  f.send('show.audioReady',{showId:id,trackId:segments[0].trackId},'g2');
  f.tick(60000);
  assert.equal(f.view('g2').show,null);
  assert.equal(f.view('g2').self.soloReturn,undefined);
  f.send('dice.start',{},'g2');
  assert.equal(f.view('g2').dice.phase,'rolling');
});

test('预留期间拒绝新开局，但既有成功命令的重复提交仍返回原回执',t=>{
  const f = setup(t);
  prepareCast(f,['luna']);
  f.tick(f.view().toast.endsAt-f.time()+10000);
  const cmd = {type:'show.request',payload:{},id:'previous-show'};
  f.send(cmd.type,cmd.payload,'g1',cmd.id);
  f.tick(35000);
  const send = command => applyRoomCommand(f.db,'g1',f.roomId,command,f.time(),()=>{},true);
  const revision = f.view().revision;
  send(cmd);
  assert.equal(f.view().revision,revision);
  for (const type of ['dice.start','game.start','presentation.start','show.request'])
    assert.throws(()=>send({type,id:'new-'+type}),{code:'ROOM_BUSY'});
  assert.equal(f.view().show,null);
});

test('点名另一席独舞只发布被点名者，回座只给发起席，重启保留排期和归属',t=>{
  const f=setup(t,true);
  prepareCast(f,['luna','coco']);
  f.tick(f.view().toast.endsAt-f.time()+10000);
  const round=f.view().sofa.id;
  assert.throws(()=>f.send('show.solo',{round,target:'iris'}),{code:'UNAVAILABLE'});
  f.send('show.solo',{round,target:'coco'});
  const {show,self}=f.view();
  assert.equal(self.voiceActionId,show.id);
  assert.equal(f.view('g2').show.facingSlot,1);
  assert.deepEqual(show.segments.map(x=>x.companionId),['coco']);
  assert.doesNotMatch(JSON.stringify(f.view('g2')),/voiceAction|actionReturn/);
  f.send('show.audioReady',{showId:show.id,trackId:show.segments[0].trackId});
  f.restart(6000);
  f.tick(f.view().show.endsAt-f.time());
  assert.equal(f.view().self.actionReturn.activity,'可可的独舞');
  assert.equal(f.view().self.voiceActionId,undefined);
  assert.equal(f.view('g2').self.actionReturn,undefined);
  assert.deepEqual(f.view().members.map(m=>m.companionId),['luna','coco']);
});

test('跨席敬酒、招呼和介绍仅面向请求人，不重新问候开麦；访客离席立即撤场',t=>{
  const f=setup(t,true);
  prepareCast(f,['luna','coco']);
  f.tick(f.view().toast.endsAt-f.time()+10000);
  const sofa=f.view().sofa;
  for (const [i,activity] of ['敬酒','打招呼','自我介绍'].entries()) {
    const payload={round:sofa.id,target:'coco',activity};
    f.send('companion.visit',payload,'g1','visit'+i);
    const {toast,self}=f.view();
    const [turn]=toast.turns;
    assert.equal(self.voiceActionId,toast.id);
    assert.equal(turn.memberId,self.memberId);
    assert.equal(turn.speaker,'coco');
    assert.equal(turn.greetingAt,undefined);
    assert.ok(turn.meetAt>turn.startsAt && turn.leaveAt<turn.endsAt);
    assert.deepEqual(f.view('g2').toast,toast);
    assert.equal(f.view('g2').self.voiceActionId,undefined);
    assert.throws(()=>f.send('dice.start'),{code:'ROOM_BUSY'});
    f.restart(1000);
    f.tick(toast.endsAt-f.time());
    f.send('companion.visit',payload,'g1','visit'+i);
    assert.equal(f.view().toast,null);
    assert.equal(f.view().self.actionReturn.activity,activity);
    assert.deepEqual(f.view().sofa,sofa);
  }
  f.send('companion.visit',{round:sofa.id,target:'coco',activity:'敬酒'});
  leave(f.db,'g2',f.roomId,Infinity,()=>{},f.time());
  assert.equal(f.view().toast,null);
  assert.equal(f.view().self.voiceActionId,undefined);
  assert.equal(f.view().self.actionReturn,undefined);
});

test('指定轮舞只排选中的两人，开局只加入请求人与点名佳丽',async t=>{
  const {companionCommand}=await import('../server/companion-actions.js');
  for (const game of ['067','十五二十','五骰牛牛','真心话大冒险','国王游戏']) {
    const f=setup(t);
    prepareCast(f,['luna','coco','iris']);
    f.tick(f.view().toast.endsAt-f.time()+10000);
    const perform=(name,args)=>{
      const {type,payload}=companionCommand(f.view(),name,args);
      f.send(type,payload);
    };
    perform('dance_group',{targets:['可可','艾莉']});
    assert.deepEqual(f.view().show.segments.map(s=>s.companionId).sort(),['coco','iris']);
    f.tick(f.view().show.endsAt-f.time());
    assert.equal(f.view().self.actionReturn.activity,'轮舞');
    const others=game==='国王游戏'?['艾莉']:[];
    perform('play_game',{game,target:'可可',others});
    const round=game==='067'?f.view().dice:f.view().party.round;
    assert.deepEqual(round.players,[f.view().self.memberId,'coco',...(others.length?['iris']:[])]);
  }
});

test('双人舞绑定被点顾客，重试重启不重复，回座只续发起席，舞伴离房撤场',t=>{
  const f=setup(t,true);
  prepareCast(f,['luna','coco','iris']);
  f.tick(f.view().toast.endsAt-f.time()+10000);
  const recipient=f.view('g3').self.memberId, round=f.view().sofa.id;
  const payload={round,target:'coco',recipient};
  assert.throws(()=>f.send('show.duet',{...payload,recipient:'absent'}),{code:'UNAVAILABLE'});
  f.send('show.duet',payload,'g1','duet');
  const {show}=f.view();
  assert.equal(show.partnerId,recipient);
  assert.equal(show.facingSlot,undefined);
  assert.equal(show.solo,false);
  assert.deepEqual(show.segments.map(s=>s.companionId),['coco']);
  f.send('show.duet',payload,'g1','duet');
  f.send('show.audioReady',{showId:show.id,trackId:show.segments[0].trackId});
  f.restart(12500);
  assert.equal(f.view('g3').show.id,show.id);
  f.tick(f.view().show.endsAt-f.time());
  assert.equal(f.view().self.actionReturn.activity,'可可的双人舞');
  assert.equal(f.view('g3').self.actionReturn,undefined);
  assert.deepEqual(f.view().members.map(m=>m.companionId),['luna','coco','iris']);
  f.send('show.duet',payload);
  leave(f.db,'g3',f.roomId,Infinity,()=>{},f.time());
  assert.equal(f.view().show,null);
  assert.equal(f.view().self.voiceActionId,undefined);
  assert.equal(f.view().self.actionReturn,undefined);
});


test('按钮点舞和游戏预约均面向首位请求人，重复请求和离席补位不会改派',t=>{
  for (const queued of [false,true]) {
    const f=setup(t,true);
    prepareCast(f,['luna','iris','coco']);
    f.tick(f.view().toast.endsAt-f.time()+10000);
    if (queued) f.send('dice.start');
    f.send('show.request',{facingSlot:3},'g2');
    f.send('show.request',{},'g1');
    f.restart(queued ? 61000 : 500);
    assert.equal(f.view().show.facingSlot,2);
    assert.equal(f.view('g3').show.facingSlot,2);
    leave(f.db,'g2',f.roomId,Infinity,()=>{},f.time());
    assert.ok(f.view().show);
    assert.equal(f.view().show.facingSlot,undefined);
  }
});

test('按已入座茶几逐箱排队，刷新和重启不重复发酒，送酒不占用娱乐操作', t => {
  const f = setup(t,true);
  const seat = guest => {
    f.send('journey.advance',{from:'taxi'},guest);
    f.send('journey.skip',{from:'driving'},guest);
    f.send('journey.skip',{from:'arrival'},guest,'seat');
  };
  f.add('g2');
  seat('g1');
  const {table,beerCases:[first]} = f.view();
  assert.equal(table.placedAt-table.startsAt,7200);
  assert.equal(table.endsAt-table.startsAt,15500);
  assert.ok(first.startsAt>table.endsAt);
  assert.equal(first.slot,1);
  assert.deepEqual(f.view('g2').beerCases,[first]);
  seat('g2');
  f.send('journey.skip',{from:'arrival'},'g2','seat');
  const jobs=f.view().beerCases;
  assert.deepEqual(jobs.map(j=>j.slot),[1,2]);
  assert.ok(jobs[1].startsAt > first.endsAt);
  for(const j of jobs) assert.ok(j.startsAt<j.placedAt && j.placedAt<j.openedAt && j.openedAt<j.servedAt && j.servedAt<j.endsAt);
  f.restart(first.openedAt-f.time()+2200);
  assert.deepEqual(f.view('g2').beerCases,jobs);
  f.send('presentation.start');
  assert.ok(f.view().presentation);
  f.tick(jobs[1].endsAt-f.time()+3000);
  f.add('g3');
  seat('g3');
  assert.deepEqual(f.view().beerCases.slice(0,2),jobs);
  const third=f.view().beerCases[2];
  assert.ok(third.startsAt>=f.time() && third.slot===3);
  assert.deepEqual(f.view().table,table);
});

test('客人提前离席取消未出发送酒，补位复用已经开箱的桌子', t => {
  const f=setup(t);
  const seat=guest=>{
    for(const command of ['journey.advance','journey.skip','journey.skip']) f.send(command,{},guest);
  };
  seat('g1');
  for(const guest of ['g2','g3']) { f.add(guest); seat(guest); }
  const [first,second]=f.view().beerCases;
  leave(f.db,'g2',f.roomId,Infinity,()=>{},f.time());
  assert.deepEqual(f.view().beerCases.map(j=>j.slot),[1,3]);
  assert.equal(f.view().beerCases[1].startsAt,second.startsAt);
  f.tick(first.endsAt-f.time());
  leave(f.db,'g1',f.roomId,Infinity,()=>{},f.time());
  f.db.prepare("INSERT INTO members(id,room_id,guest_id,slot) VALUES('other',?,'g4',1)").run(f.roomId);
  seat('g4');
  assert.deepEqual(f.view('g4').beerCases.filter(j=>j.slot===1),[first]);
});

test('酒箱刚落地时离席仍完成开瓶摆桌，补位不重送',t=>{
  const f=setup(t,true);
  f.add('g2');
  const seat=guest=>{
    for(const cmd of ['journey.advance','journey.skip','journey.skip']) f.send(cmd,{},guest);
  };
  seat('g1');
  seat('g2');
  const jobs=f.view().beerCases;
  f.tick(jobs[0].placedAt-f.time());
  leave(f.db,'g1',f.roomId,Infinity,()=>{},f.time());
  f.db.prepare("INSERT INTO members(id,room_id,guest_id,slot) VALUES('other',?,'g4',1)").run(f.roomId);
  seat('g4');
  f.restart(jobs[0].servedAt-f.time());
  assert.deepEqual(f.view('g4').beerCases,jobs);
  assert.deepEqual(f.view('g2').beerCases,jobs);
});

test('在途离席让少爷抱回未落地的酒，下一箱在回门后才出发',t=>{
  const f=setup(t,true);
  f.add('g2');
  for(const guest of ['g1','g2'])
    for(const cmd of ['journey.advance','journey.skip','journey.skip']) f.send(cmd,{},guest);
  const [first]=f.view().beerCases;
  f.tick(first.startsAt+2300-f.time());
  leave(f.db,'g1',f.roomId,Infinity,()=>{},f.time());
  const [cancelled,next]=f.view('g2').beerCases;
  assert.equal(cancelled.returnAt,f.time());
  assert.ok(cancelled.endsAt>f.time() && cancelled.endsAt<next.startsAt);
  f.restart(450);
  assert.deepEqual(f.view('g2').beerCases,[cancelled,next]);
});

test('安姐只问本人，稍后提醒跨重启保留，旧答复和并发邀请不抢批次', t => {
  const f = setup(t, true);
  f.send('journey.advance');
  f.tick(15000);
  const startsAt = f.view().table.endsAt;
  assert.deepEqual(f.view().self.castOffer, {startsAt,expiresAt:startsAt+19200});
  assert.throws(() => f.send('presentation.defer', {offerAt:startsAt}), /TABLE_PENDING/);
  f.tick(startsAt - f.time());
  f.send('presentation.defer', {offerAt:startsAt}, 'g1', 'later');
  f.restart(5000);
  f.send('presentation.defer', {offerAt:startsAt}, 'g1', 'later');
  const reminder = {startsAt:startsAt+60000,expiresAt:startsAt+79200, reminder:true};
  assert.deepEqual(f.view().self.castOffer, reminder);
  f.add('g2');
  f.send('journey.advance', {}, 'g2');
  f.tick(15000);
  const second = f.view('g2');
  assert.deepEqual(second.self.castOffer, {startsAt:f.time(),expiresAt:f.time()+19200});
  assert.ok(second.members.every(m => !('castOffer' in m)));
  assert.throws(() => f.send('presentation.start', {offerAt:startsAt}), /STALE_OFFER/);
  f.send('presentation.start', {offerAt:f.time()}, 'g2');
  assert.equal(f.view().self.castOffer, undefined);
  assert.throws(() => f.send('presentation.start'), /ROOM_BUSY/);
  const p = f.view().presentation;
  f.tick(p.readyAt-f.time());
  f.send('companion.choose', {presentationId:p.id, companionId:'luna'}, 'g2');
  assert.equal(f.view('g2').self.castOffer, undefined);
  f.tick(3000);
  const again = f.view().self.castOffer;
  assert.ok(again.reminder && again.startsAt <= f.time());
  assert.throws(() => f.send('presentation.defer', {offerAt:startsAt}), /STALE_OFFER/);
  f.send('presentation.defer', {offerAt:again.startsAt});
  assert.equal(f.view().self.castOffer, undefined);
  assert.equal(f.view().background.pausedAt, undefined);
  assert.equal(f.view().toast.turns.length,2);
  f.tick(f.view().toast.endsAt-f.time());
  f.send('presentation.start');
  assert.deepEqual(f.view().presentation.candidates, available('luna'));
});

test('从实际进场跨两批冻结全房曲目，最后选完原位续播，重复请求不跳进度', t => {
  const f = setup(t, true);
  prepareCast(f, [null,null]);
  const opening = f.view().background;
  f.send('presentation.start', {waitForModels:true});
  const ref = {presentationId:f.view().preparation.id};
  f.send('presentation.ready', ref);
  assert.deepEqual(f.view().background, opening);
  f.tick(5000);
  const frozen = {...opening, pausedAt:f.time()};
  assert.deepEqual(f.view('g2').background, frozen);
  f.restart(50000);
  f.send('companion.choose', {...ref, companionId:'iris'});
  assert.deepEqual(f.view().background, frozen);
  f.tick(4500);
  f.send('presentation.start', {waitForModels:true}, 'g2');
  assert.deepEqual(f.view().background, frozen);
  const second = {presentationId:f.view().preparation.id};
  for (const guest of ['g2','g1']) f.send('presentation.ready', second, guest);
  assert.deepEqual(f.view().presentation.candidates, available('iris'));
  f.tick(f.view().presentation.readyAt - f.time());
  assert.deepEqual(f.view().background, frozen);
  const choose = () => f.send('companion.choose', {...second, companionId:'coco'}, 'g2', 'last');
  choose();
  const resumed = {...opening, startedAt:opening.startedAt + f.time() - frozen.pausedAt};
  assert.deepEqual(f.view().background, resumed);
  assert.ok(f.view().toast);
  f.restart(2000);
  choose();
  assert.deepEqual(f.view('g2').background, resumed);
});

test('暂停时切歌不出声，选人超时、离席和暂缓均可结束暂停', t => {
  for (const end of ['timeout','leave','defer']) {
    const f = setup(t);
    prepareCast(f, [null, null]);
    f.send('presentation.start');
    const p = f.view().presentation;
    f.tick(p.readyAt-f.time());
    f.send('background.select', {trackId:'crazy-glue'}, 'g2');
    assert.deepEqual(f.view().background, {trackId:'crazy-glue', startedAt:f.time(), pausedAt:f.time()});
    if (end === 'timeout') f.tick(60000);
    if (end === 'leave') leave(f.db, 'g1', f.roomId, f.time()+600000, () => {}, f.time());
    if (end === 'defer') {
      f.send('companion.choose', {presentationId:p.id, companionId:'coco'});
      f.tick(5000);
      f.send('presentation.defer', {offerAt:f.view('g2').self.castOffer.startsAt}, 'g2');
    }
    assert.deepEqual(f.view('g2').background, {trackId:'crazy-glue', startedAt:f.time()});
  }
});

test('敬酒期间后到者等安姐离场再受问，已入座佳丽不再进名单', t => {
  const f = setup(t, true);
  prepareCast(f, ['luna']);
  const end = f.view().toast.endsAt;
  f.add('g2');
  f.send('journey.advance', {}, 'g2');
  f.tick(15000);
  assert.equal(f.view('g2').self.castOffer, undefined);
  f.restart(end - f.time());
  const offerAt = f.view('g2').self.castOffer.startsAt;
  assert.equal(offerAt, end + 6600);
  assert.throws(() => f.send('presentation.start', {offerAt}, 'g2'), /STALE_OFFER/);
  f.tick(6600);
  assert.equal(f.view().self.castOffer, undefined);
  assert.equal(f.view().background.pausedAt, undefined);
  f.send('presentation.start', {offerAt}, 'g2');
  assert.deepEqual(f.view().presentation.candidates, available('luna'));
  assert.equal(f.view().background.pausedAt, f.time());
});

test('安姐给本桌加送两箱，去重、重启、离席重排均保留别桌任务', t => {
  const f = setup(t,true);
  f.add('g2');
  for (const guest of ['g1','g2']) f.send('journey.advance',{},guest);
  f.tick(33000);
  for (const guest of ['g1','g2']) {
    for (let i=0;i<2;i++) f.send('hostess.beer',{count:2},guest,'beer');
  }
  assert.throws(()=>f.send('hostess.beer',{count:1}),/UNAVAILABLE/);
  const orders = f.view().beerCases;
  assert.equal(orders.length,6);
  assert.ok(orders.every((job,i)=>!i || job.startsAt>orders[i-1].endsAt));
  f.restart(100);
  assert.deepEqual(f.view().beerCases,orders);
  leave(f.db,'g1',f.roomId,Infinity,()=>{},f.time());
  assert.deepEqual(f.view('g2').beerCases.filter(job=>job.slot===2).map(job=>job.extra??0),[0,1,2]);
  assert.ok(!f.view('g2').beerCases.some(job=>job.slot===1 && job.extra));
});

test('等朋友只在下一位入座后提醒本人，离房与取消不会唤回旧待办',t=>{
  const f=setup(t,true);
  f.send('journey.advance');
  f.tick(34000);
  f.send('hostess.wait');
  f.restart(71000);
  assert.equal(f.view().self.castOffer,undefined);
  f.add('g2');
  f.send('journey.advance',{},'g2');
  assert.equal(f.view().self.castOffer,undefined);
  f.tick(15000);
  assert.equal(f.view().self.castOffer.friend,true);
  assert.ok(!JSON.stringify(f.view('g2').members).includes('friend'));
  f.send('hostess.wait');
  f.send('hostess.dismiss');
  f.add('g3');
  f.send('journey.advance',{},'g3');
  f.tick(15000);
  assert.equal(f.view().self.castOffer,undefined);
});

function answerCast(f, guest, type = 'presentation.start', extra = {}) {
  return f.send(type,{offerAt:f.view(guest).self.castOffer.startsAt,...extra},guest);
}
function chooseCast(f,guest,companionId) {
  const batch = f.view(guest).presentation;
  f.tick(Math.max(0, batch.greeting.endsAt - f.time()));
  f.send('companion.choose',{presentationId:batch.id,companionId},guest);
}
test('安姐走位后给15秒，沉默超时自动收起，旧按钮无效，仍可手动邀请', t => {
  const f=setup(t,true);
  prepareCast(f,[null]);
  const {startsAt,expiresAt}=f.view().self.castOffer;
  assert.equal(expiresAt,startsAt+4200+15000);
  f.restart(14200);
  assert.equal(f.view().self.castOffer.expiresAt,expiresAt);
  f.tick(5000);
  assert.equal(f.view().self.castOffer,undefined);
  assert.throws(()=>f.send('presentation.start',{offerAt:startsAt}),/STALE_OFFER/);
  f.tick(90000);
  assert.equal(f.view().self.castOffer,undefined);
  f.send('presentation.start');
  assert.ok(f.view().presentation);
});
test('十席共用一次答复期限，无人操作也自动续播，仅两位受敬', t=>{
  const f=setup(t,true);
  for (let slot=5;slot<=10;slot++) {
    const id='g'+slot;
    f.db.prepare('INSERT INTO guests VALUES(?,?,?)').run(id,id+'@example.org','suit');
    f.db.prepare('INSERT INTO members(id,room_id,guest_id,slot) VALUES(?,?,?,?)').run(id,f.roomId,id,slot);
    f.send('journey.advance',{},id);
  }
  prepareCast(f,['iris','coco',null,null]);
  const due=f.view('g3').self.castOffer.expiresAt;
  assert.equal(due,f.time()+3000+4200+15000);
  assert.equal(f.view('g10').self.castOffer.expiresAt,due);
  f.tick(due-f.time()-1);
  assert.ok(f.view().background.pausedAt);
  f.restart(1);
  assert.equal(f.view().background.pausedAt,undefined);
  assert.deepEqual(f.view().toast.turns.map(turn=>turn.speaker),['hostess','hostess','iris','coco']);
  f.tick(30000);
  assert.equal(f.view('g10').self.castOffer,undefined);
});
test('拒绝、暂缓、等朋友、仍在路上均不阻塞本席；无人选则不敬酒', t=>{
  for (const type of ['presentation.dismiss','presentation.defer','hostess.wait']) {
    const f=setup(t);
    prepareCast(f,[null,null]);
    f.add('g3');
    answerCast(f,'g2',type);
    answerCast(f,'g1');
    chooseCast(f,'g1','iris');
    assert.equal(f.view().toast.turns.length,2);
    assert.equal(f.view().background.pausedAt,undefined);
  }
  const f=setup(t);
  prepareCast(f,[null,null]);
  for (const id of ['g1','g2']) answerCast(f,id,'presentation.dismiss');
  f.tick(90000);
  assert.equal(f.view().toast,null);
  assert.equal(f.view().self.castOffer,undefined);
});
test('同时答应按受理顺序排队，取消、重放、过期请求不改下一批，名单仅本人可见',t=>{
  const f=setup(t,true);
  prepareCast(f,[null,null,null,null]);
  const offerAt=f.view('g2').self.castOffer.startsAt;
  answerCast(f,'g1');
  const queue={offerAt,queue:true,waitForModels:true};
  for (const id of ['g3','g2','g4']) f.send('presentation.start',queue,id,'enqueue');
  f.send('presentation.start',queue,'g2','enqueue');
  assert.equal(f.view('g2').self.castQueue.position,2);
  assert.ok(f.view().members.every(m=>!m.castQueue && !m.castOffer));
  const {id}=f.view('g3').self.castQueue;
  f.send('presentation.unqueue',{id},'g3');
  assert.throws(()=>f.send('presentation.unqueue',{id},'g3'),/STALE_OFFER/);
  assert.equal(f.view('g2').self.castQueue.position,1);
  f.restart(1000);
  chooseCast(f,'g1','iris');
  const next=f.view('g2').preparation;
  assert.equal(next.ownerId,f.view('g2').self.memberId);
  assert.deepEqual(next.candidates,available('iris'));
  assert.ok(f.view().background.pausedAt);
  f.send('presentation.cancel',{presentationId:next.id},'g2');
  assert.equal(f.view().preparation.ownerId,f.view('g4').self.memberId);
  f.tick(90000);
  assert.equal(f.view().background.pausedAt,undefined);
  assert.equal(f.view().toast.turns.length,2);
});
test('新客补敬只安排新席，老客保留原来的聊天轮次，补敬中离席不影响老客',t=>{
  const f=setup(t,true);
  prepareCast(f,['luna']);
  f.tick(25000);
  const original=f.view().sofa;
  for(const [guest,role] of [['g2','coco'],['g3','iris']]){
    f.add(guest);
    f.send('journey.advance',{},guest);
    f.tick(15000);
    answerCast(f,guest);
    chooseCast(f,guest,role);
    const toast=f.view().toast;
    assert.deepEqual(toast.turns.map(t=>t.speaker),['hostess',role]);
    assert.deepEqual(f.view().self.welcome,original);
    f.restart(9000);
    assert.deepEqual(f.view().toast,toast);
    if(guest==='g3') leave(f.db,guest,f.roomId,Infinity,()=>{},f.time());
    else f.tick(16000);
    assert.equal(f.view().toast,null);
    assert.deepEqual(f.view().self.welcome,original);
  }
});

test('佳丽只绑定一次，下一席准备剩余全员，补位不继承个人迎宾',t=>{
  const f=setup(t,true);
  f.db.prepare('INSERT INTO guests VALUES(?,?,?)').run('g5','fifth@example.org','casual');
  f.db.prepare('INSERT INTO members(id,room_id,guest_id,slot) VALUES(?,?,?,?)').run('fifth',f.roomId,'g5',5);
  f.send('journey.advance',{},'g5');
  prepareCast(f,['iris','luna','coco',null]);
  f.tick(3000);
  const offerAt=f.view('g5').self.castOffer.startsAt;
  answerCast(f,'g4');
  const batch=f.view().presentation;
  assert.deepEqual(batch.candidates,roster.slice(3));
  f.send('presentation.start',{offerAt,queue:true},'g5');
  const {id}=f.view('g5').self.castQueue;
  assert.throws(()=>f.send('presentation.unqueue',{id},'g4'),/STALE_OFFER/);
  chooseCast(f,'g4','beibei');
  assert.equal(f.view('g5').self.castQueue,undefined);
  const next=f.view('g5').preparation;
  assert.deepEqual(next.candidates,roster.slice(4));
  f.send('presentation.cancel',{presentationId:next.id},'g5');
  assert.equal(f.view().toast.turns.length,8);
  assert.equal(f.view().members.filter(p=>p.companionId==='beibei').length,1);
  f.tick(70000);
  leave(f.db,'g4',f.roomId,Infinity,()=>{},f.time());
  assert.equal(f.view('g5').self.castOffer,undefined);
  assert.equal(f.view().presentation,null);
  f.db.prepare('INSERT INTO members(id,room_id,guest_id,slot) VALUES(?,?,?,?)').run('new-fourth',f.roomId,'g4',4);
  assert.equal(f.view('g4').self.welcome,undefined);
  f.send('journey.advance',{},'g4');
  f.tick(15000);
  answerCast(f,'g4');
  chooseCast(f,'g4','beibei');
  assert.deepEqual(f.view().toast.turns.map(t=>t.memberId),['new-fourth','new-fourth']);
});
test('交接时新入座不延长期限，手动暂停保留，补问等安姐离开后再倒计时',t=>{
  const f=setup(t);
  prepareCast(f,['iris',null]);
  const due=f.view('g2').self.castOffer.expiresAt;
  f.send('background.pause');
  f.add('g3');
  f.send('journey.advance',{},'g3');
  f.tick(15000);
  assert.equal(f.view('g3').self.castOffer,undefined);
  assert.equal(f.view('g2').self.castOffer.expiresAt,due);
  f.tick(due-f.time());
  assert.equal(f.view().background.manualPaused,true);
  assert.equal(f.view().background.castPaused,undefined);
  const {toast}=f.view();
  f.tick(toast.endsAt-f.time());
  assert.deepEqual(f.view('g3').self.castOffer,{startsAt:toast.endsAt+6600,expiresAt:toast.endsAt+25800});
});
test('旧版待全员标记升级，仅为旧沙发轮次之后选定的席位补敬',t=>{
  const f=setup(t,true);
  prepareCast(f,[null,null,null]);
  const {state:json}=f.db.prepare('SELECT state FROM lounge_state WHERE room_id=?').get(f.roomId);
  const state=JSON.parse(json);
  state.sofa={id:'prior',startsAt:10000,slot:1};
  state.toastPending=true;
  const [first,second,third]=Object.values(state.people);
  Object.assign(first,{companionId:'iris',chosenAt:1000});
  Object.assign(second,{companionId:'luna',chosenAt:21000});
  delete first.castOffer;
  delete second.castOffer;
  third.castOffer={startsAt:20000};
  f.db.prepare('UPDATE lounge_state SET state=?,wake_at=NULL WHERE room_id=?').run(JSON.stringify(state),f.roomId);
  f.restart(2000);
  assert.deepEqual(f.view().self.welcome,state.sofa);
  const {toast}=f.view();
  assert.deepEqual(toast.turns.map(t=>t.speaker),['hostess','luna']);
  f.restart(20000);
  assert.equal(f.view().toast,null);
  assert.equal(f.view('g2').self.welcome.id,toast.id);
  assert.deepEqual(f.view().self.welcome,state.sofa);
});
test('同一问候的在途暂缓和拒绝仍有效，迟到语音操作不覆盖按钮答复',t=>{
  const f=setup(t);
  prepareCast(f,[null,null,null]);
  const offerAt=f.view('g2').self.castOffer.startsAt;
  answerCast(f,'g1');
  f.send('presentation.defer',{offerAt},'g2');
  f.send('presentation.dismiss',{offerAt},'g3');
  assert.throws(()=>f.send('hostess.dismiss',{offerAt},'g2'),/STALE_OFFER/);
  assert.throws(()=>f.send('hostess.wait',{offerAt},'g3'),/STALE_OFFER/);
  chooseCast(f,'g1','iris');
  assert.equal(f.view().toast.turns.length,2);
  f.tick(offerAt+60000-f.time());
  assert.equal(f.view('g2').self.castOffer.reminder,true);
  assert.equal(f.view('g3').self.castOffer,undefined);
  f.tick(30000);
  assert.equal(f.view('g2').self.castOffer,undefined);
});

test('换批仅限发起人，重试、重连与旧批次不抢位，排队顾客按最新余量接续',t=>{
  const f=setup(t,true);
  prepareCast(f,[null,null]);
  f.send('presentation.start');
  const first=f.view().presentation;
  const pausedAt=f.view().background.pausedAt;
  const payload={presentationId:first.id};
  f.send('presentation.start',{...payload,queue:true},'g2');
  assert.throws(()=>f.send('presentation.next',payload,'g2'),/NOT_PRESENTER/);
  f.send('presentation.next',payload,'g1','change');
  const second=f.view().preparation;
  assert.deepEqual(first.candidates,roster.slice(0,10));
  assert.deepEqual(second.candidates,['taotao']);
  assert.equal(f.view('g2').self.castQueue.position,1);
  f.restart(1000);
  f.send('presentation.next',payload,'g1','change');
  assert.equal(f.view().preparation.id,second.id);
  assert.throws(()=>f.send('presentation.next',payload),/STALE_PRESENTATION/);
  assert.throws(()=>f.send('companion.choose',{...payload,companionId:'iris'}),/STALE_PRESENTATION/);
  const ready=batch=>{
    for (const id of ['g1','g2']) f.send('presentation.ready',{presentationId:batch.id},id);
    assert.equal(f.view().background.pausedAt,pausedAt);
  };
  ready(second);
  f.send('presentation.next',{presentationId:second.id});
  const third=f.view().preparation;
  assert.deepEqual(third.candidates,first.candidates);
  ready(third);
  assert.deepEqual(f.view().presentation.lines.map(l=>l.companionId),third.candidates);
  f.tick(f.view().presentation.readyAt-f.time());
  assert.throws(()=>f.send('companion.choose',{presentationId:third.id,companionId:'taotao'}),/UNAVAILABLE/);
  chooseCast(f,'g1','yewu');
  assert.equal(f.view().self.companionId,'yewu');
  const queued=f.view('g2').preparation;
  assert.equal(queued.ownerId,f.view('g2').self.memberId);
  ready(queued);
  assert.deepEqual(f.view().presentation.candidates,available('yewu'));
  assert.throws(()=>f.send('presentation.next',{presentationId:queued.id},'g2'),/NO_CANDIDATES/);
  chooseCast(f,'g2','taotao');
  assert.deepEqual(f.view().toast.turns.map(t=>t.speaker),['hostess','hostess','yewu','taotao']);
  f.tick(f.view().toast.endsAt-f.time()+10000);
  f.send('show.request');
  assert.deepEqual(f.view().show.segments.map(s=>s.companionId),['yewu','taotao']);
});

test('准备后离席释放的佳丽不插入当批，换批重新核对可选名单', t => {
  const f = setup(t, true);
  prepareCast(f, ['luna', 'iris', null]);
  f.send('presentation.start', {}, 'g3');
  const batch = f.view('g3').presentation;
  assert.deepEqual(batch.candidates, roster.slice(2));
  const payload = {presentationId:batch.id};
  assert.throws(() => f.send('presentation.next', payload, 'g3'), /NO_CANDIDATES/);
  leave(f.db, 'g1', f.roomId, Infinity, () => {}, f.time());
  assert.deepEqual(f.view('g3').presentation.candidates, batch.candidates);
  f.send('presentation.next', payload, 'g3');
  assert.deepEqual(f.view('g3').preparation.candidates, available('iris'));
});

test('十席依次绑定十位佳丽，剩余人选全部到场，重连后敬酒和轮舞均无重复', t=>{
  const f=setup(t,true);
  for (let slot=5;slot<=10;slot++) {
    const id='g'+slot;
    f.db.prepare('INSERT INTO guests VALUES(?,?,?)').run(id,id+'@example.org','suit');
    f.db.prepare('INSERT INTO members(id,room_id,guest_id,slot) VALUES(?,?,?,?)').run(id,f.roomId,id,slot);
    f.send('journey.advance',{},id);
  }
  const cast=['luna','iris','coco','beibei','mila','qingtian','xiaotang','ruoxi','ningning','taotao'];
  prepareCast(f,cast.slice(0,4));
  for (let slot=5;slot<=10;slot++) {
    const id='g'+slot;
    f.send('presentation.start',{},id);
    const batch=f.view(id).presentation;
    assert.ok(batch.candidates.includes(cast[slot-1]));
    assert.deepEqual(batch.candidates,available(...cast.slice(0,slot-1)));
    if (slot===10) {
      assert.deepEqual(batch.candidates,['yewu','taotao']);
      assert.throws(()=>f.send('presentation.next',{presentationId:batch.id},id),/NO_CANDIDATES/);
    }
    chooseCast(f,id,cast[slot-1]);
  }
  f.restart(1000);
  const {toast}=f.view();
  assert.equal(toast.turns.length,20);
  assert.deepEqual(toast.turns.slice(10).map(turn=>turn.speaker),cast);
  f.tick(toast.endsAt-f.time()+10000);
  f.send('show.request');
  const {segments}=f.view().show;
  assert.deepEqual(segments.map(seg=>seg.companionId),cast);
  assert.equal(new Set(segments.map(seg=>seg.trackId)).size,10);
});
