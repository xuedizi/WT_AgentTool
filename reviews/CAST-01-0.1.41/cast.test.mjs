import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/db.js';
import { enter, leave, snapshot } from '../server/rooms.js';
import { applyRoomCommand, advanceRooms } from '../server/experience.js';
import { nextCastBatch, selectablePresentation } from '../src/lounge-program.js';
import { greetingClip } from '../v2/companion-speech.js';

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

function chooseCast(f,guest,companionId) {
  const batch = f.view(guest).presentation;
  f.tick(Math.max(0, batch.greeting.endsAt - f.time()));
  f.send('companion.choose',{presentationId:batch.id,companionId},guest);
}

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

test('过滤后分批，所有可用人数和单人尾批均有问好音频', () => {
  for (let count = 0; count <= roster.length; count++) {
    const taken = new Set(roster.slice(count));
    const batch = nextCastBatch(taken);
    assert.deepEqual(batch, roster.slice(0, Math.min(count, 10)));
    assert.deepEqual(nextCastBatch(taken, batch), roster.slice(10, count));
    if (count) assert.equal(greetingClip(batch.length), 'greeting/' + Math.min(count, 4));
  }
});

test('客户端与服务端使用同一问好结束时间，兼容无问好的旧批次', () => {
  const self = {journey:'seated', memberId:'me'};
  const presentation = {ownerId:'me', greeting:{endsAt:8500}, readyAt:100300, expiresAt:160300};
  const at = time => selectablePresentation({self,presentation}, time);
  assert.equal(at(8499), null);
  assert.equal(at(8500), presentation);
  assert.equal(at(160300), null);
  delete presentation.greeting;
  assert.equal(at(8500), null);
  assert.equal(at(100300), presentation);
});
