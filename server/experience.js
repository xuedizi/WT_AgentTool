import { backgroundTracks } from '../src/background-catalog.js';
import { firstBackground } from '../src/background-timeline.js';
import { observeGame } from './metrics.js';
import { randomUUID } from 'node:crypto';
import { transaction, fail } from './db.js';
import { diceCommand, diceActive, diceNextAt, diceTick, diceDepart, diceView } from './dice067.js';
import { startShow, retainShowCast, nextShowWake, confirmShowAudio, expireShowWaits } from './show.js';
import { introductions, driveMs, arrivalMs } from '../src/lounge-program.js';

const freshPerson = () => ({ journey: 'taxi', journeyAt: 0, companionId: null, chosenAt: null });
function loadState(db, roomId) {
  const stored = db.prepare('SELECT state FROM lounge_state WHERE room_id=?').get(roomId);
  const state = stored
    ? JSON.parse(stored.state)
    : { people: {}, table: null, presentation: null, show: null, showQueued: false };
  const members = db.prepare('SELECT id,offline_deadline FROM members WHERE room_id=?').all(roomId);
  state.people = Object.fromEntries(members.map(({ id, offline_deadline }) => {
    const person = state.people[id] ?? freshPerson();
    person.online = offline_deadline === null;
    return [id, person];
  }));
  const round = state.dice?.round;
  if (round)
    round.hands = Object.fromEntries(
      db
        .prepare('SELECT actor,hand FROM lounge_cups WHERE room_id=? AND round_id=?')
        .all(roomId, round.roundId)
        .map((row) => [row.actor, JSON.parse(row.hand)])
    );
  return state;
}
function nextWake(state) {
  const times = [nextShowWake(state.show), state.presentation?.expiresAt, diceNextAt(state)];
  for (const person of Object.values(state.people)) {
    if (person.journey === 'driving') times.push(person.journeyAt + driveMs);
    if (person.journey === 'arrival') times.push(person.journeyAt + arrivalMs);
  }
  const scheduled = times.filter(Number.isFinite);
  return scheduled.length ? Math.min(...scheduled) : null;
}
function save(db, roomId, state) {
  const round = state.dice?.round;
  if (round) {
    db.prepare('DELETE FROM lounge_cups WHERE room_id=? AND round_id<>?').run(roomId, round.roundId);
    const put = db.prepare('INSERT OR IGNORE INTO lounge_cups(room_id,round_id,actor,hand) VALUES(?,?,?,?)');
    for (const [actor, hand] of Object.entries(round.hands || {}))
      put.run(roomId, round.roundId, actor, JSON.stringify(hand));
  }
  const json = JSON.stringify(state, (key, value) =>
    key === 'hands' || key === 'online' ? undefined : value
  );
  db.prepare(
    'INSERT INTO lounge_state(room_id,state,wake_at) VALUES(?,?,?) ON CONFLICT(room_id) DO UPDATE SET state=excluded.state,wake_at=excluded.wake_at'
  ).run(roomId, json, nextWake(state));
}
function seat(state, person, time) {
  person.journey = 'seated';
  person.journeyAt = time;
  state.table ??= { startsAt: time, placedAt: time + 2400, endsAt: time + 4500 };
}
function invitedCast(state) {
  return new Set(Object.values(state.people)
    .filter(person => person.journey === 'seated' && person.companionId)
    .map(person => person.companionId));
}
function reconcileShowCast(state, now) {
  if (!state.show && !state.showQueued) return false;
  const cast = invitedCast(state);
  const previous = state.show;
  state.show = retainShowCast(state.show, cast, now);
  if (state.showQueued && !cast.size) {
    state.showQueued = false;
    return true;
  }
  return state.show !== previous;
}
function finishQueuedShow(state, now) {
  if (!state.showQueued || diceActive(state)) return;
  state.showQueued = false;
  state.show = startShow(now + 5000, invitedCast(state));
}
function tick(state, now, recovering) {
  for (const person of Object.values(state.people)) {
    if (person.journey === 'driving' && now >= person.journeyAt + driveMs) {
      person.journey = 'arrival';
      person.journeyAt += driveMs;
    }
    if (person.journey === 'arrival' && now >= person.journeyAt + arrivalMs)
      seat(state, person, person.journeyAt + arrivalMs);
  }
  if (state.presentation && now >= state.presentation.expiresAt) state.presentation = null;
  if (state.show) {
    expireShowWaits(state.show, now);
    if (now >= state.show.endsAt) state.show = null;
  }
  diceTick(state, now, { recovering });
  finishQueuedShow(state, now);
}
export function advanceRooms(db, now, publish, recovering = false, roomId) {
  // An old saved program can still contain uninvited acts even when its next wake lies in the future.
  const condition = recovering
    ? "wake_at<=? OR json_type(state, '$.show')='object' OR json_extract(state, '$.showQueued')=1"
    : 'wake_at<=?';
  const query = 'SELECT room_id,wake_at FROM lounge_state WHERE ';
  const rooms = roomId === undefined ? db.prepare(query + condition).all(now) :
    db.prepare(query + 'room_id=? AND (' + condition + ')').all(roomId, now);
  for (const { room_id: roomId, wake_at: wakeAt } of rooms) {
    const changed = transaction(db, () => {
      const state = loadState(db, roomId);
      const previous = structuredClone(state);
      const due = wakeAt !== null && wakeAt <= now;
      if (due) tick(state, now, recovering);
      const pruned = recovering && reconcileShowCast(state, now);
      if (!due && !pruned) return false;
      observeGame(db, roomId, previous, state, null, null, now);
      save(db, roomId, state);
      db.prepare('UPDATE rooms SET revision=revision+1 WHERE id=?').run(roomId);
      return true;
    });
    if (changed) publish(roomId);
  }
}
export function leaveExperience(db, roomId, memberId, now) {
  if (!db.prepare('SELECT 1 FROM lounge_state WHERE room_id=?').get(roomId)) return;
  const state = loadState(db, roomId);
  const previous = structuredClone(state);
  diceDepart(state, memberId, now);
  delete state.people[memberId];
  if (state.presentation?.ownerId === memberId) state.presentation = null;
  reconcileShowCast(state, now);
  finishQueuedShow(state, now);
  observeGame(db, roomId, previous, state, null, null, now);
  save(db, roomId, state);
}
export function viewExperience(db, roomId, memberId, members) {
  const state = loadState(db, roomId);
  return {
    members: members.map((m) => ({ ...m, ...state.people[m.memberId] })),
    self: { memberId, ...state.people[memberId] },
    background: state.background ?? (state.table && firstBackground(state.table.startsAt)),
    table: state.table,
    presentation: state.presentation,
    show: state.show,
    showQueued: state.showQueued,
    dice: diceView(state, memberId)
  };
}
function action(state, actor, command, now) {
  const { type, payload = {} } = command,
    person = state.people[actor];
  if (type === 'journey.advance' || type === 'journey.skip') {
    if (payload.from && payload.from !== person.journey) return;
    if (type === 'journey.advance' && person.journey === 'taxi') {
      person.journey = 'driving';
      person.journeyAt = now;
    } else if (type === 'journey.skip' && person.journey === 'driving') {
      person.journey = 'arrival';
      person.journeyAt = now;
    } else if (type === 'journey.skip' && person.journey === 'arrival') seat(state, person, now);
    return;
  }
  if (type === 'show.audioReady') return confirmShowAudio(state.show, payload, now);
  if (person.journey !== 'seated') fail(409, 'NOT_SEATED');
  if (type === 'background.select') {
    if (!backgroundTracks.some(track => track.id === payload.trackId)) fail(400, 'INVALID_TRACK');
    state.background = { trackId: payload.trackId, startedAt: now };
    return;
  }
  if (!state.table || now < state.table.endsAt) fail(409, 'TABLE_PENDING');
  if (type === 'presentation.start') {
    if (state.presentation || state.show || diceActive(state)) fail(409, 'ROOM_BUSY');
    if (person.companionId) fail(409, 'ALREADY_BOUND');
    const candidates = Object.keys(introductions).filter(
      (id) => !Object.values(state.people).some((p) => p.companionId === id)
    );
    if (!candidates.length) fail(409, 'NO_CANDIDATES');
    let cursor = now + 1000;
    const lines = candidates.map((companionId) => {
      const { text, duration } = introductions[companionId],
        startsAt = cursor;
      cursor += duration;
      return { companionId, text, startsAt, endsAt: cursor };
    });
    state.presentation = {
      id: randomUUID(),
      ownerId: actor,
      startsAt: now,
      readyAt: cursor,
      expiresAt: cursor + 60000,
      candidates,
      lines
    };
  } else if (type === 'companion.choose') {
    const batch = state.presentation;
    if (!batch || batch.id !== payload.presentationId) fail(409, 'STALE_PRESENTATION');
    if (batch.ownerId !== actor) fail(403, 'NOT_PRESENTER');
    if (now < batch.readyAt) fail(409, 'INTRO_PLAYING');
    if (
      !batch.candidates.includes(payload.companionId) ||
      Object.values(state.people).some((p) => p.companionId === payload.companionId)
    )
      fail(409, 'UNAVAILABLE');
    person.companionId = payload.companionId;
    person.chosenAt = now;
    state.presentation = null;

  } else if (type === 'show.request') {
    const cast = invitedCast(state);
    if (!cast.size) fail(409, 'COMPANION_REQUIRED');
    if (state.presentation) fail(409, 'ROOM_BUSY');
    if (diceActive(state)) state.showQueued = true;
    else state.show ??= startShow(now, cast);
  } else if (type.startsWith('dice.')) {
    if (type !== 'dice.queue' && (state.presentation || state.show)) fail(409, 'ROOM_BUSY');
    diceCommand(state, actor, command, now);
    finishQueuedShow(state, now);
  } else fail(400, 'UNKNOWN_COMMAND');
}
export function applyRoomCommand(db, guestId, roomId, command, now, publish) {
  if (
    !command ||
    typeof command.id !== 'string' ||
    !/^[\w:.-]{1,128}$/.test(command.id) ||
    typeof command.type !== 'string' ||
    (command.payload !== undefined &&
      (!command.payload || typeof command.payload !== 'object' || Array.isArray(command.payload)))
  )
    fail(400, 'INVALID_COMMAND');
  const member = db.prepare('SELECT id FROM members WHERE guest_id=? AND room_id=?').get(guestId, roomId);
  if (!member) fail(403, 'NOT_MEMBER');
  const payload = command.payload || {};
  const signature = JSON.stringify([
    command.type,
    Object.entries(payload).sort(([a], [b]) => a.localeCompare(b)),
    command.roundId,
    command.expectedRoundRevision
  ]);
  const changed = transaction(db, () => {
    const receipt = db
      .prepare('SELECT signature FROM lounge_commands WHERE member_id=? AND command_id=?')
      .get(member.id, command.id);
    if (receipt) {
      if (receipt.signature !== signature) fail(409, 'REQUEST_CONFLICT');
      return false;
    }
    const state = loadState(db, roomId);
    const previous = structuredClone(state);
    const didChange = action(state, member.id, command, now) !== false;
    if (didChange) {
      observeGame(db, roomId, previous, state, member.id, command.type, now);
      save(db, roomId, state);
      db.prepare('UPDATE rooms SET revision=revision+1 WHERE id=?').run(roomId);
    }
    db.prepare('INSERT INTO lounge_commands(member_id,command_id,signature) VALUES(?,?,?)').run(
      member.id,
      command.id,
      signature
    );
    return didChange;
  });
  if (changed) publish(roomId);
}
