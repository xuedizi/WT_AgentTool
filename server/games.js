import { partyCommand, partyActive, partyNextAt, partyTick, partyDepart, partyView } from './party.js';
import { diceCommand, diceActive, diceNextAt, diceTick, diceDepart, diceView } from './dice067.js';
import { fail } from './db.js';

// Keep the 067 wire format and private cup storage compatible with existing rooms.
const engines = [
  {
    prefix: 'dice.',
    field: 'dice',
    active: diceActive,
    nextAt: diceNextAt,
    tick: diceTick,
    depart: diceDepart,
    view: diceView,
    command: diceCommand
  },
  {
    prefix: 'game.',
    field: 'party',
    active: partyActive,
    nextAt: partyNextAt,
    tick: partyTick,
    depart: partyDepart,
    view: partyView,
    command: partyCommand
  }
];
export const gameActive = (state) => engines.some((engine) => engine.active(state));
export const gameWakes = (state) => engines.map((engine) => engine.nextAt(state));
export const gameViews = (state, id) =>
  Object.fromEntries(engines.map((engine) => [engine.field, engine.view(state, id)]));
export function tickGames(state, now, recovering) {
  for (const engine of engines) engine.tick(state, now, { recovering });
}
export function departGames(state, id, now) {
  for (const engine of engines) engine.depart(state, id, now);
}
export function gameCommand(state, actor, command, now) {
  const engine = engines.find((item) => command.type.startsWith(item.prefix));
  if (!engine) fail(400, 'UNKNOWN_COMMAND');
  if (
    command.type !== engine.prefix + 'queue' &&
    (state.show || state.presentation || engines.some((other) => other !== engine && other.active(state)))
  )
    fail(409, 'ROOM_BUSY');
  engine.command(state, actor, command, now);
}
