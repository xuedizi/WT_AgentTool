import test from 'node:test';
import assert from 'node:assert/strict';
import { diceCommand, diceView, diceActive, diceTick, diceDepart } from '../server/dice067.js';
import { chooseBotMove } from '../server/dice-bot.js';
import { isLegalBid, settle067, scoreCup } from '../src/games/packages/dice067/rules.js';

const room = () => ({
  people: Object.fromEntries(
    ['a', 'b', 'c'].map((id) => [id, { journey: 'seated', companionId: id === 'a' ? 'luna' : null }])
  )
});
function act(s, id, type, now = 0, payload = {}) {
  const { roundId, revision } = diceView(s, id);
  diceCommand(s, id, { type: 'dice.' + type, payload, roundId, expectedRoundRevision: revision }, now);
}
test('queue, ordered seats, private cups, stale command and departure', () => {
  const s = room();
  act(s, 'c', 'queue');
  act(s, 'b', 'queue');
  act(s, 'a', 'start');
  const v = diceView(s, 'a');
  assert.deepEqual(v.players, ['a', 'c', 'b', 'luna']);
  assert.equal(v.hand, undefined);
  act(s, 'a', 'roll');
  assert.equal(diceView(s, 'a').hand.length, 5);
  assert.equal(diceView(s, 'c').hand, undefined);
  assert.throws(() =>
    diceCommand(s, 'c', { type: 'dice.roll', roundId: v.roundId, expectedRoundRevision: v.revision }, 20)
  );
  act(s, 'c', 'roll');
  act(s, 'b', 'roll');
  act(s, 'a', 'bid', 10, { count: 1, face: 4 });
  act(s, 'c', 'open', 20);
  assert.equal(diceView(s, 'a').result.cups.length, 4);
  act(s, 'a', 'start');
  diceDepart(s, 'c', 30);
  assert.ok(diceActive(s));
  diceDepart(s, 'a', 40);
  assert.equal(diceView(s, 'b').phase, 'cancelled');
});
test('deadline and single bot event survive serialization', () => {
  let s = room();
  act(s, 'a', 'start');
  act(s, 'a', 'roll');
  act(s, 'a', 'bid', 2, { count: 15, face: 2 });
  s = JSON.parse(JSON.stringify(s));
  assert.ok(diceTick(s, 3000));
  assert.equal(diceView(s, 'a').result.cups.length, 2);
  assert.equal(diceTick(s, 3100), false);
  act(s, 'a', 'start', 4000);
  assert.ok(diceTick(s, 64000));
  assert.deepEqual(diceView(s, 'a').result.losers, ['a']);
});
test('two straights and reproducible legal bot choices', () => {
  const hands = { a: [1, 2, 3, 4, 6], b: [2, 3, 4, 5, 6] };
  assert.deepEqual(settle067(hands, { actor: 'a', count: 2, face: 3 }, 'b', false).losers, ['b']);
  const last = { actor: 'a', count: 3, face: 6 };
  for (const profile of ['luna', 'iris', 'coco', 'beibei']) {
    const move = chooseBotMove(
      { ownHand: [4, 4, 4, 4, 4], publicBids: [last], playerCount: 2, broken: false, profile },
      () => 0.5
    );
    assert.ok(move.type === 'open' || isLegalBid(last, move));
  }
});
test('profiles choose distinct reproducible responses to the same public claims', () => {
  const profiles = ['luna', 'iris', 'coco'];
  for (const [ownHand, count, expected] of [
    [[1, 2, 3, 4, 5], 3, ['open', 'bid', 'open']],
    [[1, 2, 2, 4, 5], 4, ['bid', 'bid', 'open']],
    [[2, 4, 2, 2, 3], 3, ['bid', 'bid', 'open']]
  ]) {
    const choices = profiles.map(
      (profile) =>
        chooseBotMove(
          { ownHand, publicBids: [{ count, face: 4 }], playerCount: 2, broken: false, profile },
          () => 0.5
        ).type
    );
    assert.deepEqual(choices, expected);
  }
});
test('seeded simulations preserve legal play and profile challenge rates', () => {
  let seed = 541;
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const opened = { iris: 0, luna: 0, coco: 0 };
  for (let i = 0; i < 300; i++) {
    const input = {
      ownHand: Array.from({ length: 5 }, () => 1 + Math.floor(rng() * 6)),
      publicBids: [{ count: 1 + Math.floor(rng() * 7), face: 1 + Math.floor(rng() * 6) }],
      playerCount: 2,
      broken: rng() < 0.5
    };
    for (const profile of Object.keys(opened)) {
      const move = chooseBotMove({ ...input, profile }, rng);
      if (move.type === 'open') opened[profile]++;
      else assert.ok(isLegalBid(input.publicBids[0], move));
    }
  }
  assert.ok(opened.coco > opened.luna && opened.luna > opened.iris);
});
test('restart keeps unexpired hands and cancels an expired turn without a loser', () => {
  let s = room();
  act(s, 'a', 'start');
  act(s, 'a', 'roll');
  const hand = diceView(s, 'a').hand;
  s = JSON.parse(JSON.stringify(s));
  assert.equal(diceTick(s, 100, { recovering: true }), false);
  assert.deepEqual(diceView(s, 'a').hand, hand);
  assert.ok(diceTick(s, 45_000, { recovering: true }));
  assert.equal(diceView(s, 'a').phase, 'cancelled');
  assert.deepEqual(diceView(s, 'a').result.losers, []);
});

test('a queued friend with a reserved offline seat cannot block a new round', () => {
  const state = room();
  act(state, 'b', 'queue');
  state.people.b.online = false;
  assert.deepEqual(diceView(state, 'a').queue, []);
  assert.throws(() => act(state, 'a', 'start', 1, { friends: ['b'] }), { code: 'QUEUE_CHANGED' });
  act(state, 'a', 'start', 2, { friends: [] });
  assert.deepEqual(diceView(state, 'a').players, ['a', 'luna']);
});

test('only selected guests play and unused registrations carry over', () => {
  const s = room();
  s.people.a.companionId = null;
  act(s, 'b', 'queue');
  act(s, 'c', 'queue');
  act(s, 'a', 'start', 0, { players: ['a', 'c'] });
  assert.deepEqual(diceView(s, 'a').players, ['a', 'c']);
  assert.deepEqual(diceView(s, 'b').queue, ['b']);
  act(s, 'a', 'roll');
  act(s, 'c', 'roll');
  act(s, 'a', 'bid', 1, { count: 1, face: 4 });
  act(s, 'c', 'open', 2);
  assert.equal(diceView(s, 'b').result.cups.length, 2);
});

test('a lone player, duplicate, unregistered guest or absent companion cannot start a round', () => {
  const s = room();
  for (const players of [[], ['a'], ['a', 'a'], ['a', 'b'], ['a', 'iris'], ['luna', 'b']]) {
    assert.throws(() => act(s, 'a', 'start', 0, { players }));
    assert.equal(diceView(s, 'a').phase, 'idle');
  }
});

test('each selected companion rolls and takes her own turn', () => {
  const s = room();
  s.people.b.companionId = 'iris';
  act(s, 'a', 'start', 0, { players: ['a', 'luna', 'iris'] });
  assert.deepEqual(diceView(s, 'a').ready, ['luna', 'iris']);
  act(s, 'a', 'roll');
  act(s, 'a', 'bid', 1, { count: 1, face: 4 });
  s.dice.round.hands.luna = [4, 4, 4, 4, 4];
  assert.ok(diceTick(s, 3000));
  assert.equal(diceView(s, 'a').turn, 'iris');
  assert.ok(diceTick(s, 6000));
  assert.equal(diceView(s, 'a').event.actor, 'iris');
});

test('a selected companion leaving with her guest cancels the round', () => {
  const s = room();
  s.people.b.companionId = 'iris';
  act(s, 'a', 'start', 0, { players: ['a', 'iris'] });
  diceDepart(s, 'b', 10);
  assert.equal(diceView(s, 'a').phase, 'cancelled');
});

test('067按每盅判顺子、凑豹、纯豹、全1和普通万能1', () => {
  for (const [faces,face,broken,count] of [
    [[1,2,3,4,6],1,true,0], [[2,3,4,5,6],5,false,0],
    [[1,1,4,4,4],4,false,6], [[1,1,4,4,4],3,false,0],
    [[1,1,4,4,4],4,true,3], [[1,1,4,4,4],1,true,2],
    [[6,6,6,6,6],6,true,7], [[6,6,6,6,6],4,false,0],
    [[1,1,1,1,1],5,false,7], [[1,1,1,1,1],5,true,0], [[1,1,1,1,1],1,true,7],
    [[1,2,2,4,6],2,false,3], [[1,2,2,4,6],2,true,2],
  ]) assert.equal(scoreCup(faces,face,broken),count);
});
