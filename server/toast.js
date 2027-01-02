import { randomUUID } from 'node:crypto';
import { introductions } from '../src/lounge-program.js';
import { gameActive } from './games.js';

const hostessMs = 5000;
const drinkMs = 4500;
const greetingMs = 4000;

// loadState supplies members in seat order, including seats held during reconnect.
export function startToastIfReady(state, now) {
  if (state.toast || state.presentation || state.show || gameActive(state)) return;
  const guests = Object.entries(state.people).filter(([,p]) => p.companionId && p.needsToast);
  if (!guests.length) return;

  const turns = [];
  // Leave time for the last companion to walk to her seat.
  let cursor = Math.max(now, ...guests.map(([, p]) => (p.chosenAt ?? 0) + 3000));
  function add(speaker, memberId) {
    const startsAt = cursor;
    const greetingAt = speaker === 'hostess' ? undefined : startsAt + drinkMs;
    cursor = greetingAt == null ? startsAt + hostessMs : greetingAt + greetingMs;
    turns.push({speaker, memberId, startsAt, endsAt:cursor, ...(greetingAt == null ? {} : {greetingAt})});
  }
  for (const [id] of guests) add('hostess', id);
  for (const [id, person] of guests) add(person.companionId, id);
  state.toast = { id: randomUUID(), turns, endsAt: cursor };
  for (const [,person] of guests) delete person.needsToast;
}

// A requested visit borrows the public choreography only. It has no private
// greeting cue, never restarts the opening ceremony and keeps the sofa round.
export function startVisit(state, memberId, speaker, activity, now) {
  const travel = state.people[memberId].companionId === speaker ? 0 : 4800;
  const duration = activity === '自我介绍' ? introductions[speaker].duration :
    activity === '敬酒' ? drinkMs : 3000;
  const meetAt = now + travel, leaveAt = meetAt + duration, endsAt = leaveAt + travel;
  const turn = {speaker,memberId,activity,startsAt:now,meetAt,leaveAt,endsAt};
  state.toast = {id:randomUUID(),turns:[turn],endsAt};
}

export function finishToast(state) {
  const {id, endsAt, turns} = state.toast;
  const last = turns.findLast(turn => turn.speaker === 'hostess');
  const slot = state.people[last?.memberId]?.slot;
  if (slot) {
    state.sofa = {id, startsAt:endsAt, slot};
    for (const turn of turns) {
      const person = state.people[turn.memberId];
      if (person && turn.speaker === 'hostess') person.welcome = state.sofa;
    }
  }
  state.toast = null;
}

export function leaveToast(state, memberId, now) {
  const toast = state.toast;
  if (!Object.values(state.people).some(p => p.companionId)) {
    delete state.sofa;
  }
  const visit = toast?.turns[0];
  if (visit?.activity && !Object.values(state.people).some(p => p.companionId === visit.speaker)) {
    state.toast = null;
    return;
  }
  if (!toast || !toast.turns.some(turn => turn.memberId === memberId)) return;
  let cursor = Math.max(now, toast.turns[0].startsAt);
  const turns = [];
  for (const turn of toast.turns) {
    if (turn.memberId === memberId) continue;
    if (turn.startsAt <= now) {
      turns.push(turn);
      cursor = Math.max(cursor, turn.endsAt);
    } else {
      const shift = cursor - turn.startsAt;
      const next = {...turn, startsAt:cursor, endsAt:turn.endsAt + shift};
      if (turn.greetingAt != null) next.greetingAt += shift;
      turns.push(next);
      cursor = next.endsAt;
    }
  }
  state.toast = turns.length ? { ...toast, turns, endsAt: cursor } : null;
  if (state.toast && cursor <= now) finishToast(state);
}
