import { randomInt, randomUUID } from 'node:crypto';
import { chooseBotMove } from './dice-bot.js';
import { isLegalBid, settle067 } from '../src/games/packages/dice067/rules.js';
import { introductions } from '../src/lounge-program.js';

const isCompanion = (id) => Object.hasOwn(introductions, id);
function candidates(state, actor) {
  const seated = (person) => person?.journey === 'seated' && person.online !== false;
  const friends = (state.dice?.queue ?? []).filter((id) => id !== actor && seated(state.people[id]));
  const companions = Object.values(state.people)
    .filter((person) => person.journey === 'seated')
    .map((person) => person.companionId)
    .filter(isCompanion);
  return [actor, ...friends, ...companions];
}

function requireDice(condition, code, status = 409) {
  if (!condition) throw Object.assign(new Error(code), { code, status });
}
export function diceActive(state) {
  return ['rolling', 'bidding'].includes(state.dice?.round?.phase);
}
export function diceNextAt(state) {
  if (!diceActive(state)) return null;
  const { deadline, actAt } = state.dice.round;
  return Math.min(deadline, actAt ?? Infinity);
}

function setTurn(round, actor, now) {
  round.phase = 'bidding';
  round.turn = actor;
  round.deadline = now + 45_000;
  round.actAt = isCompanion(actor) ? now + 1000 + Math.floor(Math.random() * 1001) : null;
}
function finish(round, phase, result, now) {
  Object.assign(round, { phase, result, endedAt: now, actAt: null, deadline: null, turn: null });
}
function event(round, actor, type, subtitle, at) {
  round.event = {
    id: round.roundId + '-' + round.revision + '-' + actor + '-' + type,
    actor,
    type,
    subtitle,
    at
  };
}
function takeTurn(round, actor, type, payload, now) {
  requireDice(round.phase === 'bidding' && round.turn === actor, 'NOT_YOUR_TURN');
  const last = round.publicBids.at(-1);
  if (type === 'bid') {
    requireDice(isLegalBid(last, payload), 'INVALID_BID', 400);
    const { count, face } = payload;
    round.publicBids.push({ actor, count, face });
    round.broken ||= face === 1;
    setTurn(round, round.players[(round.players.indexOf(actor) + 1) % round.players.length], now);
    event(round, actor, type, `${count} 个 ${face}`, now);
  } else {
    requireDice(last, 'NO_BID');
    finish(round, 'result', settle067(round.hands, last, actor, round.broken), now);
    event(round, actor, type, '开！亮骰。', now);
  }
}

export function diceCommand(state, actor, command, now) {
  const person = state.people[actor];
  requireDice(person?.journey === 'seated', 'NOT_SEATED', 403);
  const dice = (state.dice ??= { queue: [], round: null });
  const { type, payload = {} } = command;
  if (type === 'dice.queue') {
    if (payload.join === false) dice.queue = dice.queue.filter((id) => id !== actor);
    else if (!dice.queue.includes(actor)) dice.queue.push(actor);
    return;
  }
  if (type === 'dice.start') {
    requireDice(!diceActive(state), 'DICE_ACTIVE');
    const available = candidates(state, actor);
    const friends = available.slice(1).filter((id) => !isCompanion(id));
    if (payload.friends !== undefined)
      requireDice(Array.isArray(payload.friends) && payload.friends.length === friends.length &&
        friends.every((id, i) => payload.friends[i] === id), 'QUEUE_CHANGED');
    // Older clients send just the confirmed queue and expect their own companion to join.
    const selected = payload.players === undefined
      ? available.filter((id) => !isCompanion(id) || id === person.companionId)
      : payload.players;
    requireDice(Array.isArray(selected) && selected.includes(actor) &&
      new Set(selected).size === selected.length && selected.every((id) => available.includes(id)), 'QUEUE_CHANGED');
    requireDice(selected.length >= 2, 'MIN_PLAYERS');
    const players = available.filter((id) => selected.includes(id));
    const bots = players.filter(isCompanion);
    dice.queue = dice.queue.filter((id) => !players.includes(id));
    dice.round = {
      roundId: randomUUID(),
      revision: 1,
      phase: 'rolling',
      players,
      ready: bots,
      turn: null,
      broken: false,
      publicBids: [],
      deadline: now + 60_000,
      actAt: null,
      hands: Object.fromEntries(players.map((id) => [id, Array.from({ length: 5 }, () => randomInt(1, 7))])),
      result: null,
      endedAt: null
    };
    if (bots.length) event(dice.round, bots[0], 'roll', '骰盅摇好了。', now);
    return;
  }
  requireDice(['dice.roll', 'dice.bid', 'dice.open'].includes(type), 'UNKNOWN_COMMAND', 400);
  const round = dice.round;
  requireDice(
    round && command.roundId === round.roundId && command.expectedRoundRevision === round.revision,
    'STALE_ROUND'
  );
  requireDice(diceActive(state) && now < round.deadline, 'ROUND_CLOSED');
  requireDice(round.players.includes(actor), 'NOT_A_PLAYER', 403);
  if (type === 'dice.roll') {
    requireDice(round.phase === 'rolling' && !round.ready.includes(actor), 'CUP_ALREADY_ROLLED');
    round.ready.push(actor);
    event(round, actor, 'roll', '摇好了。', now);
    if (round.ready.length === round.players.length) setTurn(round, round.players[0], now);
  } else takeTurn(round, actor, type.slice(5), payload, now);
  round.revision++;
}

export function diceTick(state, now, { recovering = false } = {}) {
  if (!diceActive(state)) return false;
  const round = state.dice.round;
  if (now >= round.deadline) {
    if (recovering) finish(round, 'cancelled', { reason: '服务恢复，本局取消', losers: [] }, now);
    else {
      const rolling = round.phase === 'rolling';
      const losers = rolling ? round.players.filter((id) => !round.ready.includes(id)) : [round.turn];
      finish(round, 'result', { reason: rolling ? '摇骰超时' : '叫牌超时', losers }, round.deadline);
    }
  } else if (round.actAt !== null && now >= round.actAt) {
    const move = chooseBotMove({
      ownHand: round.hands[round.turn],
      publicBids: round.publicBids,
      playerCount: round.players.length,
      broken: round.broken,
      profile: round.turn
    });
    takeTurn(round, round.turn, move.type, move, now);
  } else return false;
  round.revision++;
  return true;
}

export function diceDepart(state, actor, now) {
  if (!state.dice) return false;
  const { round, queue } = state.dice;
  state.dice.queue = queue.filter((id) => id !== actor);
  const companion = state.people[actor]?.companionId;
  if (!diceActive(state) || (!round.players.includes(actor) && !round.players.includes(companion)))
    return state.dice.queue.length !== queue.length;
  finish(round, 'cancelled', { reason: '参与者离席，本局取消', losers: [] }, now);
  round.revision++;
  return true;
}

export function diceView(state, actor) {
  const { round } = state.dice ?? {};
  const queue = (state.dice?.queue || []).filter((id) => state.people[id]?.online !== false);
  const available = candidates(state, actor);
  if (!round) return { phase: 'idle', queue: [...queue], candidates: available };
  const { hands, actAt, ...visible } = round;
  const bots = round.players.filter(isCompanion);
  const view = structuredClone({ ...visible, queue, candidates: available, bots, bot: bots[0] ?? null });
  if (diceActive(state) && round.ready.includes(actor) && !isCompanion(actor)) view.hand = [...hands[actor]];
  return view;
}
