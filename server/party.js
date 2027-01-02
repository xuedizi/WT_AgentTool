import { randomInt, randomUUID } from 'node:crypto';
import { games } from '../src/games/catalog.js';
import { introductions } from '../src/lounge-program.js';
import { tasks, reply } from './party-tasks.js';
import { fail } from './db.js';

const bot = (id) => Object.hasOwn(introductions, id);
const pick = (list) => list[randomInt(list.length)];
const seated = (p) => p?.journey === 'seated' && p.online !== false;
const waiting = (s, kind) => (s.party?.queues[kind] ?? []).filter((id) => seated(s.people[id]));
export const partyActive = (s) => Boolean(s.party?.round?.deadline);
export function partyNextAt(s) {
  const r = s.party?.round;
  return partyActive(s) ? Math.min(r.deadline, r.actAt ?? Infinity) : null;
}

export function scoreBull(dice) {
  const sorted = [...dice].sort((a, b) => b - a);
  for (let i = 0; i < 3; i++)
    for (let j = i + 1; j < 4; j++)
      for (let k = j + 1; k < 5; k++) {
        if ((dice[i] + dice[j] + dice[k]) % 10 === 0)
          return { dice, triple: [i, j, k], rank: dice.reduce((a, b) => a + b, 0) % 10 || 10, sorted };
      }
  return { dice, triple: [], rank: 0, sorted };
}

function phase(r, name, turn, now) {
  r.phase = name;
  r.turn = turn;
  r.revision++;
  r.since = now;
  r.deadline = now + 45000;
  r.actAt = bot(turn) ? now + 2400 : null;
}
function finish(r, now, message, cancelled = false) {
  phase(r, cancelled ? 'cancelled' : 'result', null, now);
  r.message = message;
  r.deadline = null;
  r.secret = {};
}
function draw(r, index, now) {
  r.task = { index, type: tasks[index][0], text: tasks[index][1] };
  phase(r, 'task', r.target, now);
}
function challenge(r, target, now) {
  r.target = target;
  phase(r, 'choose', target, now);
}
function deal(r, now) {
  phase(r, 'play', null, now);
  r.ready = [];
  r.secret.moves = {};
  // Commit companion choices before any human submission.
  for (const id of r.players.filter(bot)) {
    const value = pick([0, 5, 10]);
    const forecast =
      id === 'iris' && r.last
        ? r.last.moves[r.players[0]].value
        : id === 'luna'
          ? pick([0, 5, 5, 10])
          : pick([0, 5, 10]);
    play(r, id, { value, guess: value + forecast }, now);
  }
}
function play(r, id, p, now) {
  if (r.ready.includes(id)) fail(409, 'ALREADY_PLAYED');
  if (r.kind === 'bull') {
    r.secret.moves[id] = scoreBull(Array.from({ length: 5 }, () => randomInt(1, 7)));
  } else {
    if (
      ![0, 5, 10].includes(p.value) ||
      (id === r.caller && (!Number.isInteger(p.guess) || ![0, 5, 10].includes(p.guess - p.value)))
    )
      fail(400, 'INVALID_MOVE');
    r.secret.moves[id] = id === r.caller ? { value: p.value, guess: p.guess } : { value: p.value };
  }
  r.ready.push(id);
  if (r.ready.length !== r.players.length) return;
  const moves = r.secret.moves;
  if (r.kind === 'bull') {
    const key = (id) => moves[id].rank * 100000 + Number(moves[id].sorted.join(''));
    const best = Math.max(...r.players.map(key));
    const worst = Math.min(...r.players.map(key));
    r.scores = moves;
    r.winners = r.players.filter((id) => key(id) === best);
    if (best === worst) return finish(r, now, '全场平局');
    return challenge(r, pick(r.players.filter((id) => key(id) === worst)), now);
  }
  const caller = r.caller;
  const other = r.players.find((a) => a !== caller);
  const total = moves[caller].value + moves[other].value;
  const hit = moves[caller].guess === total;
  r.last = { moves, caller, total, hit, at: now };
  r.streak = hit ? r.streak + 1 : 0;
  if (r.streak === 2) {
    r.winners = [caller];
    return challenge(r, other, now);
  }
  if (!hit) r.caller = other;
  deal(r, now);
}
function start(s, actor, kind, players, now) {
  const { min, max } = games[kind];
  const cast = Object.values(s.people)
    .filter((p) => p.journey === 'seated')
    .map((p) => p.companionId)
    .filter(bot);
  const available = [actor, ...waiting(s, kind), ...cast];
  if (
    !Array.isArray(players) ||
    !players.includes(actor) ||
    players.length < min ||
    players.length > max ||
    new Set(players).size !== players.length ||
    players.some((id) => !available.includes(id))
  )
    fail(409, 'QUEUE_CHANGED');
  s.party.queues[kind] = (s.party.queues[kind] ?? []).filter((id) => !players.includes(id));
  const r = (s.party.round = {
    roundId: randomUUID(),
    kind,
    players: [actor, ...players.filter((id) => id !== actor)],
    revision: 0,
    secret: {}
  });
  if (kind === 'king') {
    const deck = [...players];
    r.king = deck.splice(randomInt(deck.length), 1)[0];
    r.secret.numbers = [];
    while (deck.length) r.secret.numbers.push(deck.splice(randomInt(deck.length), 1)[0]);
    phase(r, 'order', r.king, now);
  } else if (kind === 'truth') {
    phase(r, 'spin', null, now);
    r.actAt = now + 2200;
  } else {
    if (kind === 'fingers') Object.assign(r, { caller: actor, streak: 0 });
    deal(r, now);
  }
}
function move(r, id, p, now) {
  if (r.phase === 'play') return play(r, id, p, now);
  if (id !== r.turn) fail(403, 'NOT_YOUR_TURN');
  if (
    r.phase === 'order' &&
    Number.isInteger(p.number) &&
    p.number >= 1 &&
    p.number < r.players.length &&
    Number.isInteger(p.index) &&
    tasks[p.index]
  ) {
    r.number = p.number;
    r.target = r.secret.numbers[p.number - 1];
    return draw(r, p.index, now);
  }
  if (['choose', 'task'].includes(r.phase) && p.action === 'skip') return finish(r, now, '已跳过挑战');
  if (r.phase === 'choose' && ['truth', 'dare'].includes(p.action))
    return draw(r, pick(tasks.flatMap(([type], i) => (type === p.action ? [i] : []))), now);
  if (r.phase === 'task') {
    if (p.action === 'swap' && !r.swapped) {
      r.swapped = true;
      return draw(
        r,
        pick(tasks.flatMap(([type], i) => (type === r.task.type && i !== r.task.index ? [i] : []))),
        now
      );
    }
    if (p.action === 'done') return finish(r, now, bot(id) ? reply(id, r.task.index) : '已完成挑战');
  }
  fail(400, 'INVALID_MOVE');
}

export function partyCommand(s, actor, cmd, now) {
  const p = cmd.payload ?? {};
  s.party ??= { queues: {} };
  const r = s.party.round;
  if (cmd.type === 'game.move') {
    if (!r || cmd.roundId !== r.roundId || cmd.expectedRoundRevision !== r.revision) fail(409, 'STALE_ROUND');
    if (!partyActive(s) || now >= r.deadline) fail(409, 'ROUND_CLOSED');
    if (!r.players.includes(actor)) fail(403, 'NOT_A_PLAYER');
    return move(r, actor, p, now);
  }
  if (typeof p.kind !== 'string' || !Object.hasOwn(games, p.kind)) fail(400, 'INVALID_GAME');
  if (cmd.type === 'game.queue') {
    const queue = (s.party.queues[p.kind] ??= []);
    if (p.join === false) s.party.queues[p.kind] = queue.filter((id) => id !== actor);
    else if (!queue.includes(actor)) queue.push(actor);
  } else if (cmd.type === 'game.start') {
    if (partyActive(s)) fail(409, 'ROOM_BUSY');
    start(s, actor, p.kind, p.players, now);
  } else fail(400, 'UNKNOWN_COMMAND');
}
export function partyTick(s, now, { recovering = false } = {}) {
  if (!partyActive(s) || now < partyNextAt(s)) return;
  const r = s.party.round;
  if (now >= r.deadline) {
    if (!recovering && ['choose', 'task'].includes(r.phase)) return finish(r, now, '超时跳过挑战');
    return finish(r, now, recovering ? '服务恢复，本局取消' : '等待超时，本局取消', true);
  }
  if (r.phase === 'spin') return challenge(r, pick(r.players), now);
  const action = r.phase === 'task' ? 'done' : ['coco', 'iris'].includes(r.turn) ? 'dare' : 'truth';
  move(r, r.turn, { action, number: randomInt(1, r.players.length), index: randomInt(tasks.length) }, now);
}
export function partyDepart(s, id, now) {
  if (!s.party) return;
  for (const [kind, q] of Object.entries(s.party.queues)) s.party.queues[kind] = q.filter((a) => a !== id);
  const r = s.party.round;
  if (partyActive(s) && r.players.some((a) => a === id || a === s.people[id]?.companionId))
    finish(r, now, '参与者离席，本局取消', true);
}
export function partyView(s, id) {
  const queues = Object.fromEntries(Object.keys(games).map((k) => [k, waiting(s, k)]));
  if (!s.party?.round) return { queues };
  const { secret, actAt, ...round } = s.party.round;
  if (secret.numbers?.includes(id)) round.myNumber = secret.numbers.indexOf(id) + 1;
  if (round.phase === 'order' && round.king === id) round.options = tasks.map(([, text]) => text);
  if (round.kind === 'bull' && secret.moves?.[id]) round.mine = secret.moves[id].dice;
  return { queues, round };
}
