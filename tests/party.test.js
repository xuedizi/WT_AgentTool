import test from 'node:test';
import assert from 'node:assert/strict';
import { partyCommand, partyView, partyTick, partyDepart, scoreBull } from '../server/party.js';

function setup(kind, players) {
  const s = {
    people: {
      a: { journey: 'seated', companionId: 'iris' },
      b: { journey: 'seated', companionId: 'luna' },
      c: { journey: 'seated' }
    }
  };
  if (players.includes('b')) partyCommand(s, 'b', { type: 'game.queue', payload: { kind } }, 0);
  partyCommand(s, 'a', { type: 'game.start', payload: { kind, players } }, 0);
  return s;
}
const view = (s, id = 'a') => partyView(s, id).round;
function move(s, id, payload, r = view(s, id)) {
  partyCommand(
    s,
    id,
    { type: 'game.move', roundId: r.roundId, expectedRoundRevision: r.revision, payload },
    r.since + 1
  );
}
test('parallel commitments use phase version, hide current moves and require two consecutive hits', () => {
  const s = setup('fingers', ['a', 'b']);
  const first = view(s);
  move(s, 'a', { value: 5, guess: 10 });
  assert.equal(JSON.stringify(view(s, 'c')).includes('guess'), false);
  assert.throws(() => move(s, 'a', { value: 0, guess: 0 }), /ALREADY_PLAYED/);
  assert.throws(() => move(s, 'c', {}), /NOT_A_PLAYER/);
  move(s, 'b', { value: 0 }, first);
  assert.equal(view(s).caller, 'b');
  assert.throws(() => move(s, 'b', {}, first), /STALE_ROUND/);
  for (let i = 0; i < 2; i++) {
    move(s, 'b', { value: 5, guess: 15 });
    move(s, 'a', { value: 10 });
  }
  assert.deepEqual(view(s).winners, ['b']);
  move(s, 'a', { action: 'truth' });
  const old = view(s).task;
  move(s, 'a', { action: 'swap' });
  assert.notEqual(view(s).task.index, old.index);
  assert.throws(() => move(s, 'a', { action: 'swap' }), /INVALID_MOVE/);
  move(s, 'a', { action: 'skip' });
  assert.equal(view(s).phase, 'result');
});
test('bull scoring, private dice and open settlement', () => {
  assert.equal(scoreBull([2, 3, 5, 6, 3]).rank, 9);
  assert.equal(scoreBull([2, 3, 5, 6, 4]).rank, 10);
  assert.equal(scoreBull([1, 1, 1, 1, 1]).rank, 0);
  const s = setup('bull', ['a', 'b', 'iris']);
  move(s, 'a', {});
  assert.equal(view(s).mine.length, 5);
  assert.equal(view(s, 'c').mine, undefined);
  assert.equal(view(s, 'b').scores, undefined);
  move(s, 'b', {});
  assert.equal(Object.keys(view(s).scores).length, 3);
});
test('king hides numbers from king and spectators, task can be completed by either type of player', () => {
  const s = setup('king', ['a', 'iris', 'b', 'luna']);
  const { king, players } = view(s);
  assert.equal(view(s, king).myNumber, undefined);
  assert.equal(view(s, 'c').options, undefined);
  assert.equal(view(s, 'c').secret, undefined);
  const target = players.find((id) => view(s, id).myNumber === 1);
  if (king === 'a' || king === 'b') {
    assert.throws(() => move(s, king, { number: 0, index: 0 }));
    move(s, king, { number: 1, index: 0 });
    assert.equal(view(s).target, target);
  } else partyTick(s, 2500);
  const r = view(s);
  if (['a', 'b'].includes(r.target)) move(s, r.target, { action: 'done' });
  else partyTick(s, r.since + 2500);
  assert.equal(view(s).phase, 'result');
  assert.ok(view(s).message);
});
test('spin, bot commitments, offline queue and departure', () => {
  const s = setup('truth', ['a', 'iris']);
  partyTick(s, 2200);
  assert.ok(view(s).players.includes(view(s).target));
  partyDepart(s, 'a', 2300);
  assert.equal(view(s).phase, 'cancelled');
  const f = setup('fingers', ['a', 'iris']);
  assert.deepEqual(view(f).ready, ['iris']);
  assert.equal(view(f).secret, undefined);
  partyDepart(f, 'a', 100);
  partyCommand(f, 'b', { type: 'game.queue', payload: { kind: 'bull' } }, 100);
  f.people.b.online = false;
  assert.throws(
    () => partyCommand(f, 'a', { type: 'game.start', payload: { kind: 'bull', players: ['a', 'b'] } }, 100),
    /QUEUE_CHANGED/
  );
});

test('all four companions can lose, choose and finish without further room commands', () => {
  for (const id of ['iris', 'luna', 'coco', 'beibei']) {
    const s = { people: { a: { journey: 'seated', companionId: id } } };
    partyCommand(s, 'a', { type: 'game.start', payload: { kind: 'fingers', players: ['a', id] } }, 0);
    for (let i = 0; i < 2; i++) {
      const committed = s.party.round.secret.moves[id].value;
      assert.throws(() => move(s, 'a', { value: 0, guess: 20 }), /INVALID_MOVE/);
      move(s, 'a', { value: 0, guess: committed });
    }
    const next = s.party.round.actAt;
    partyTick(s, next - 1);
    assert.equal(view(s).phase, 'choose');
    partyTick(s, next);
    assert.ok(view(s).task.text);
    partyTick(s, s.party.round.actAt);
    assert.equal(view(s).phase, 'result');
    assert.ok(view(s).message);
    assert.deepEqual(s.party.round.secret, {});
  }
});

test('queue consent is game specific and departed companion cancels a private round', () => {
  const s = setup('bull', ['a', 'luna']);
  partyDepart(s, 'b', 100);
  assert.equal(view(s).phase, 'cancelled');
  partyCommand(s, 'c', { type: 'game.queue', payload: { kind: 'king' } }, 101);
  assert.throws(() => partyCommand(s, 'a', {
    type: 'game.start', payload: { kind: 'truth', players: ['a', 'c'] }
  }, 102), /QUEUE_CHANGED/);
  assert.deepEqual(partyView(s, 'a').queues.king, ['c']);
});
