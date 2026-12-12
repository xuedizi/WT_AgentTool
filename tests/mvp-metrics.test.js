import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/db.js';
import { initMetrics, recordEntry, observeGame, recordVoice, readMetrics } from '../server/metrics.js';

function setup(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  initMetrics(db);
  db.exec(`INSERT INTO rooms(id) VALUES('r'),('other');
    INSERT INTO guests(id,email) VALUES('a',''),('b',''),('c','');
    INSERT INTO members(id,guest_id,room_id,slot) VALUES('a','a','r',1),('b','b','r',2),('c','c','other',1);`);
  return db;
}

test('visit timing, first settlement, completed shows and repeat play survive replays and transfer', (t) => {
  const db = setup(t);
  for (const id of ['a', 'b']) recordEntry(db, id, 100);
  recordEntry(db, 'a', 125);
  const people = { a: { journey: 'seated' }, b: { journey: 'taxi' } };
  let state = { people };
  function change(next, time, type = null, actor = null) {
    observeGame(db, 'r', state, next, actor, type, time);
    state = next;
  }
  const initial = { roundId: 'r1', players: ['a', 'luna'], bot: 'luna', phase: 'bidding', publicBids: [] };
  change({ people, dice: { round: initial } }, 130);
  change({ people, dice: { round: { ...initial, publicBids: [{ actor: 'luna' }] } } }, 135);
  change({ people, dice: { round: { ...initial, publicBids: [{ actor: 'a' }] } } }, 150, 'dice.bid', 'a');
  change(state, 155, 'dice.bid', 'a');
  change({ people, dice: { round: { ...initial, phase: 'cancelled' } } }, 160);
  change({ ...state, show: { id: 's', endsAt: 200 } }, 170);
  change({ ...state, show: null }, 201);
  const second = { ...initial, roundId: 'r2', players: ['a', 'b', 'luna'] };
  change({ people, dice: { round: second } }, 210);
  change({ people, dice: { round: { ...second, phase: 'result' } } }, 220);
  change(state, 221);
  db.exec("DELETE FROM members WHERE id='a'");
  recordEntry(db, 'new-a', 230);
  const report = readMetrics(db);
  assert.equal(report.visits, 3);
  assert.deepEqual(report.timeToFirstHumanBid, { samples: 1, meanMs: 50 });
  assert.deepEqual(report.firstRoundSettlement, { numerator: 1, denominator: 2, rate: 0.5 });
  assert.deepEqual(report.roundAfterFirstCompletedShow, { numerator: 2, denominator: 2, rate: 1 });
});

test('voice denominator counts directional attempts once and relay requires a known connected route', (t) => {
  const db = setup(t);
  const send = (id, status, route) => recordVoice(db, 'r', 'a', 'b', id, status, route);
  assert.equal(readMetrics(db).peerVoiceConnection.rate, null);
  assert.throws(() => recordVoice(db, 'r', 'a', 'c', 'attempt', 'started'), { code: 'NOT_MEMBER' });
  assert.throws(() => send('a'.repeat(65), 'started'), { code: 'INVALID_VOICE_METRIC' });
  send('one', 'started');
  send('one', 'failed');
  send('one', 'connected', 'relay');
  send('two', 'connected');
  send('two', 'started');
  send('two', 'connected', 'relay');
  send('two', 'connected', 'direct');
  send('three', 'connected', 'direct');
  send('four', 'started');
  send('five', 'connected');
  const report = readMetrics(db);
  assert.deepEqual(report.peerVoiceConnection, { numerator: 3, denominator: 5, rate: 0.6 });
  assert.deepEqual(report.selectedRelayAmongKnownRoutes, { numerator: 1, denominator: 2, rate: 0.5 });
  assert.equal(report.connectedWithUnknownRoute, 1);
});
