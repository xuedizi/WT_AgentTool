import { startToastIfReady, startVisit, finishToast, leaveToast } from './toast.js';
import { backgroundTracks } from '../src/background-catalog.js';
import { firstBackground } from '../src/background-timeline.js';
import { exitDuration } from '../src/sofa.js';
import { observeGame } from './metrics.js';
import { randomUUID } from 'node:crypto';
import { transaction, fail } from './db.js';
import { gameActive, gameWakes, gameViews, tickGames, departGames, gameCommand } from './games.js';
import { startShow, retainShowCast, nextShowWake, confirmShowAudio, expireShowWaits } from './show.js';
import { nextCastBatch, selectionStartsAt, introductions, guideSeatMs, driveMs, arrivalMs, welcomeTable } from '../src/lounge-program.js';

const guideWaitMs = 60000;
const freshPerson = () => ({ journey: 'taxi', journeyAt: 0, companionId: null, chosenAt: null });
function loadState(db, roomId) {
  const stored = db.prepare('SELECT state FROM lounge_state WHERE room_id=?').get(roomId);
  const state = stored
    ? JSON.parse(stored.state)
    : { people: {}, table: null, presentation: null, show: null, showQueued: false };
  const members = db.prepare('SELECT id,slot,offline_deadline FROM members WHERE room_id=? ORDER BY slot').all(roomId);
  state.people = Object.fromEntries(members.map(({ id, slot, offline_deadline }) => {
    const person = state.people[id] ?? freshPerson();
    // Slot is authoritative in members, never persisted in the per-person payload.
    Object.defineProperty(person, 'slot', {value:slot});
    person.online = offline_deadline === null;
    // Pre-upgrade rooms used a shared sofa and a single pending flag.
    if (person.companionId && !person.welcome && !person.needsToast) {
      if (state.sofa && person.chosenAt <= state.sofa.startsAt) person.welcome = state.sofa;
      else if (state.toastPending) person.needsToast = true;
    }
    return [id, person];
  }));
  delete state.toastPending;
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
  const times = [state.toast?.endsAt, nextShowWake(state.show), state.presentation?.expiresAt, ...gameWakes(state)];
  for (const person of Object.values(state.people)) {
    times.push(person.castOffer?.expiresAt);
    if (person.journey === 'driving') times.push(person.guide?.until ?? person.journeyAt + driveMs);
    if (person.journey === 'arrival') times.push(person.journeyAt + arrivalMs);
  }
  const scheduled = times.filter(Number.isFinite);
  return scheduled.length ? Math.min(...scheduled) : null;
}
function save(db, roomId, state, previous, now) {
  syncWelcome(state, previous, now);
  syncCastMusic(state, previous, now);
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
function arrive(person, time) {
  delete person.guide;
  person.journey = 'arrival';
  person.journeyAt = time;
}
// One attendant, one welcome case and up to two requested cases per table.
// Absolute times avoid per-frame writes and survive a server restart.
function queueBeer(state, slot, time, extra = 0) {
  const cases = (state.beerCases ?? []).filter(job => job.returnAt == null || time < job.endsAt);
  state.beerCases = cases;
  if (!slot || cases.some(order => order.slot === slot && (order.extra ?? 0) === extra && order.returnAt == null)) return;
  const walking = 6600 + Math.floor((slot-1)/2)*2600;
  const startsAt = Math.max(time, cases.at(-1)?.endsAt ?? state.table.endsAt) + 650;
  const placedAt = startsAt + walking + 1400;
  const openedAt = placedAt + 3050;
  const servedAt = openedAt + 4200; // Lift one bottle, uncap it and set it on the table.
  cases.push({slot, ...(extra && {extra}), startsAt, placedAt, openedAt, servedAt, endsAt:servedAt + 1650 + walking});
}

function seat(state, person, time) {
  delete person.guide;
  person.journey = 'seated';
  person.journeyAt = time;
  state.table ??= welcomeTable(time);
  person.castOffer = {startsAt:Math.max(time, state.table.endsAt)};
  queueBeer(state, person.slot, time);
  for (const other of Object.values(state.people)) {
    if (other.castOffer?.waitForGuest && other !== person)
      other.castOffer = {startsAt:time,friend:true};
  }
}
function candidatesFor(state, current) {
  return nextCastBatch(invitedCast(state), current);
}
const replyMs = 15000;
function offerFor(person) {
  const offer = person.castOffer;
  if (!offer?.expiresAt) return;
  const {startsAt, expiresAt, reminder, friend} = offer;
  return {startsAt, expiresAt, ...(reminder && {reminder}), ...(friend && {friend})};
}

function startBatch(state, ownerId, candidates, now, waitForModels) {
  const entranceMs = 7000 + Math.floor((state.people[ownerId].slot - 1) / 2) * 2200;
  const batch = {id:randomUUID(),ownerId,candidates,entranceMs};
  state.presentation = waitForModels ? preparePresentation(state,batch,now) : beginPresentation(batch,now);
}

function advanceCastQueue(state, candidates, now) {
  if (!state.castQueue) return;
  const queue = state.castQueue.filter(({memberId}) => {
    const person = state.people[memberId];
    if (!person?.online || person.companionId) return false;
    if (candidates.length) return true;
    // The last candidate was taken. Ask again if a seat becomes free.
    person.castOffer = {startsAt:now};
    return false;
  });
  if (queue.length && !state.presentation && !state.toast && !state.show && !gameActive(state))
    startBatch(state, queue.shift().memberId, candidates, now, true);
  if (queue.length) state.castQueue = queue;
  else delete state.castQueue;
}

function suspendOffer(offer, batch) {
  // A reply sent before another seat won the batch can still arrive in flight.
  if (batch && offer.expiresAt) offer.interruptedUntil = offer.expiresAt;
  delete offer.expiresAt;
  offer.suspended = true;
}

// Run inside the writer transaction on commands, timers, departures and presence changes.
// Only guests already due at selection share the hand-off deadline. Later arrivals
// get a full reply window after the toast, without extending the current wait.
function syncWelcome(state, previous, now) {
  const candidates = candidatesFor(state);
  advanceCastQueue(state, candidates, now);
  const idle = !state.presentation && !state.toast && !state.show && !gameActive(state) && candidates.length > 0;
  const people = Object.values(state.people);
  const readyAt = Math.max(state.table?.endsAt ?? 0,
    state.sofa ? state.sofa.startsAt + exitDuration(state.sofa.slot) : 0,
    (state.dice?.round?.endedAt ?? -5000) + 5000,
    (state.party?.round?.since ?? -5000) + 5000,
    ...people.map(p => p.chosenAt == null ? 0 : p.chosenAt + 3000));
  const selected = previous.presentation && state.people[previous.presentation.ownerId]?.companionId;
  if (!idle || now >= state.castDeadline) delete state.castDeadline;
  if (idle && selected) state.castDeadline = Math.max(now,readyAt) + guideSeatMs + replyMs;

  let waiting = false;
  for (const person of people) {
    const offer = person.castOffer;
    if (!offer || offer.waitForGuest) continue;
    const handoff = state.castDeadline && (selected ? offer.startsAt <= now : offer.expiresAt === state.castDeadline);
    if (person.companionId || now >= offer.expiresAt || (handoff && !person.online)) {
      delete person.castOffer;
      continue;
    }
    if (!idle || (state.castDeadline && !handoff)) {
      suspendOffer(offer,state.presentation);
      continue;
    }
    // Outside a hand-off, a brief disconnect preserves the existing reply clock.
    if (!person.online) continue;
    if (!offer.expiresAt) {
      offer.startsAt = Math.max(offer.startsAt,readyAt,offer.suspended ? now : 0);
      delete offer.suspended;
      delete offer.interruptedUntil;
      offer.expiresAt = offer.startsAt + guideSeatMs + replyMs;
    }
    if (handoff) {
      offer.expiresAt = state.castDeadline;
      waiting = true;
    }
  }
  if (waiting) return;
  delete state.castDeadline;
  startToastIfReady(state,now);
  if (state.toast) {
    for (const {castOffer} of people) if (castOffer?.expiresAt) suspendOffer(castOffer);
  }
}

// Called inside the same transaction that updates members.offline_deadline.
export function syncPresence(db, roomId, now) {
  if (!db.prepare('SELECT 1 FROM lounge_state WHERE room_id=?').get(roomId)) return;
  const state = loadState(db,roomId);
  save(db, roomId, state, structuredClone(state), now);
}

// Both holds share the first frozen position. Only the last release moves the clock.
function holdMusic(background, reason, at) {
  background[reason] = background.pausedAt ?? background.manualPausedAt ?? Math.max(at, background.startedAt);
}
function releaseMusic(background, reason, at) {
  const frozen = background[reason];
  delete background[reason];
  if (background.pausedAt == null && background.manualPausedAt == null)
    background.startedAt += Math.max(0, at - frozen);
}
function musicView(state) {
  const music = state.background ?? (state.table && firstBackground(state.table.startsAt));
  if (music?.manualPausedAt == null) return music;
  const { manualPausedAt, ...anchor } = music;
  return { ...anchor, pausedAt:manualPausedAt, manualPaused:true, ...(anchor.pausedAt != null && {castPaused:true}) };
}

// Keep the cast hold through the hand-off between successive guests.
function syncCastMusic(state, previous, now) {
  const batch = state.presentation;
  if (batch && !batch.waitingForModels) {
    state.background ??= firstBackground(state.table.startsAt);
    holdMusic(state.background, 'pausedAt', batch.startsAt);
    return;
  }
  const pausedAt = state.background?.pausedAt;
  if (pausedAt == null || batch) return;
  const last = previous.presentation;
  const aborted = last && !state.people[last.ownerId]?.companionId;
  if (!aborted && state.castDeadline) return;
  const resumeAt = Math.min(now, aborted ? last.expiresAt : previous.castDeadline ?? now);
  releaseMusic(state.background, 'pausedAt', resumeAt);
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
  const partner = state.show?.partnerId;
  state.show = partner && !state.people[partner] ? null : retainShowCast(state.show, cast, now);
  if (state.showQueued && !cast.size) {
    state.showQueued = false;
    delete state.queuedShowSlot;
    return true;
  }
  return state.show !== previous;
}
function finishQueuedShow(state, now) {
  if (!state.showQueued || gameActive(state)) return;
  state.showQueued = false;
  delete state.soloReturn;
  state.show = startShow(now + 5000, invitedCast(state));
  if (state.show && state.queuedShowSlot) state.show.facingSlot = state.queuedShowSlot;
  delete state.queuedShowSlot;
}
const modelWaitMs = 90000;
const observerGraceMs = 5000;

function beginPresentation({ id, ownerId, candidates, entranceMs = 7000 }, startsAt) {
  const greeting = { text: '老板好！', startsAt: startsAt + entranceMs, endsAt: startsAt + entranceMs + 1500 };
  let cursor = greeting.endsAt + 300;
  const lines = candidates.map((companionId) => {
    const { text, duration } = introductions[companionId];
    const start = cursor;
    cursor += duration;
    return { companionId, text, startsAt: start, endsAt: cursor };
  });
  return { id, ownerId, candidates, startsAt, greeting, readyAt: cursor, expiresAt: cursor + 60000, lines };
}

// Keep the room's existing activity lock, but do not publish an introduction timeline yet.
function preparePresentation(state, batch, now) {
  const waitingForModels = Object.keys(state.people).filter(id =>
    id === batch.ownerId || (state.people[id].journey === 'seated' && state.people[id].online));
  const expiresAt = now + modelWaitMs;
  // An older server on rollback must still reject choices and expire this batch.
  return { ...batch, waitingForModels, expiresAt, startsAt: expiresAt, readyAt: expiresAt, lines: [] };
}

function confirmModels(state, actor, now) {
  const batch = state.presentation;
  if (!batch.waitingForModels?.includes(actor)) return false;
  batch.waitingForModels = batch.waitingForModels.filter(id =>
    id !== actor && (id === batch.ownerId || state.people[id]?.online));
  if (!batch.waitingForModels.length) state.presentation = beginPresentation(batch, now);
  else if (actor === batch.ownerId) batch.expiresAt = Math.min(batch.expiresAt, now + observerGraceMs);
}

function finishVoiceAction(state,event,skipped) {
  const {memberId,activity} = state.voiceAction;
  const companionId = state.people[memberId]?.companionId;
  if (companionId && state.sofa) state.soloReturn = {
    memberId,companionId,round:state.sofa.id,endedAt:event.endsAt,skipped,activity
  };
  delete state.voiceAction;
}
function tick(state, now, recovering) {
  for (const person of Object.values(state.people)) {
    if (person.journey === 'driving') {
      if (person.guide) {
        if (now >= person.guide.until) seat(state, person, person.guide.until);
      } else if (now >= person.journeyAt + driveMs) arrive(person, person.journeyAt + driveMs);
    }
    if (person.journey === 'arrival' && now >= person.journeyAt + arrivalMs)
      seat(state, person, person.journeyAt + arrivalMs);
  }
  const batch = state.presentation;
  if (batch && now >= batch.expiresAt) {
    const ownerReady = batch.waitingForModels && !batch.waitingForModels.includes(batch.ownerId);
    state.presentation = ownerReady ? beginPresentation(batch, batch.expiresAt) : null;
    if (state.presentation && now >= state.presentation.expiresAt) state.presentation = null;
  }
  if (state.show) {
    expireShowWaits(state.show, now);
    if (now >= state.show.endsAt) {
      if (state.voiceAction?.id === state.show.id) {
        finishVoiceAction(state,state.show,state.show.segments.some(segment => segment.skipped));
      } else if (state.show.solo && state.sofa) {
        // Compatibility with persisted one-seat shows before named actions.
        const {companionId, skipped} = state.show.segments[0];
        state.soloReturn = {companionId, round:state.sofa.id, endedAt:state.show.endsAt, skipped};
      }
      state.show = null;
    }
  }
  if (state.toast && now >= state.toast.endsAt) {
    if (state.voiceAction?.id === state.toast.id) finishVoiceAction(state,state.toast,false);
    finishToast(state);
  }
  tickGames(state, now, recovering);
  finishQueuedShow(state, now);
}
export function advanceRooms(db, now, publish, recovering = false, roomId) {
  // An old saved program can still contain uninvited acts even when its next wake lies in the future.
  const condition = recovering
    ? `wake_at<=? OR json_type(state,'$.show')='object' OR json_extract(state,'$.showQueued')=1
       OR json_extract(state,'$.toastPending')=1 OR json_type(state,'$.castQueue')='array'
       OR json_type(state,'$.castDeadline')='integer'
       OR EXISTS (SELECT 1 FROM json_each(state,'$.people')
                  WHERE json_type(value,'$.castOffer.startsAt') IS NOT NULL
                  AND json_type(value,'$.castOffer.expiresAt') IS NULL
                  AND json_type(value,'$.castOffer.suspended') IS NULL)`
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
      if (!due && !pruned && !state.castQueue && !Object.values(state.people).some(p => p.castOffer || p.needsToast)) return false;
      observeGame(db, roomId, previous, state, null, null, now);
      save(db, roomId, state, previous, now);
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
  departGames(state, memberId, now);
  // A replacement in the same seat must not inherit the previous guest's dance.
  const slot = state.people[memberId]?.slot;
  // Once placed, a carton belongs to the table. Otherwise cancel or turn back.
  const pending = state.beerCases?.findIndex(order =>
    order.slot === slot && order.returnAt == null && now < order.placedAt);
  if (pending >= 0) {
    const [order, ...later] = state.beerCases.splice(pending);
    if (now >= order.startsAt) {
      state.beerCases.push({...order, returnAt:now, endsAt:now+850+(now-order.startsAt)});
    }
    for (const job of later) if (job.slot !== slot) queueBeer(state, job.slot, now, job.extra);
  }
  if (slot && state.show?.facingSlot === slot) delete state.show.facingSlot;
  if (slot && state.queuedShowSlot === slot) delete state.queuedShowSlot;
  delete state.people[memberId];
  leaveToast(state, memberId, now);
  if (state.soloReturn && !invitedCast(state).has(state.soloReturn.companionId)) delete state.soloReturn;
  if (state.presentation?.ownerId === memberId) state.presentation = null;
  else if (state.presentation?.waitingForModels) confirmModels(state, memberId, now);
  reconcileShowCast(state, now);
  if (state.voiceAction && ![state.show?.id,state.toast?.id].includes(state.voiceAction.id))
    delete state.voiceAction;
  finishQueuedShow(state, now);
  observeGame(db, roomId, previous, state, null, null, now);
  save(db, roomId, state, previous, now);
}
export function viewExperience(db, roomId, memberId, members) {
  const state = loadState(db, roomId);
  const batch = state.presentation;
  const waiting = batch?.waitingForModels;
  const result = state.soloReturn;
  const self = { memberId, ...state.people[memberId] };
  const offer = offerFor(self);
  const position = state.castQueue?.findIndex(item => item.memberId === memberId) ?? -1;
  if (position >= 0) self.castQueue = {id:state.castQueue[position].id,position:position+1};
  delete self.needsToast;
  if (offer) self.castOffer = offer;
  else delete self.castOffer;
  if (state.voiceAction?.memberId === memberId) self.voiceActionId = state.voiceAction.id;
  if (result && (!result.memberId || result.memberId === memberId) &&
      result.round === state.sofa?.id && result.companionId === self.companionId)
    self[result.activity ? 'actionReturn' : 'soloReturn'] = {
      endedAt:result.endedAt, skipped:result.skipped,...(result.activity && {activity:result.activity})
    };
  return {
    members: members.map(m => {
      const { guide, castOffer, welcome, needsToast, ...person } = state.people[m.memberId];
      return { ...m, ...person };
    }),
    self,
    background: musicView(state),
    table: state.table,
    beerCases: state.beerCases ?? [],
    toast: state.toast ?? null,
    sofa: state.sofa ?? null,
    presentation: waiting ? null : batch,
    preparation: waiting ? {
      id: batch.id, ownerId: batch.ownerId, candidates: batch.candidates, expiresAt: batch.expiresAt,
      needsReady: waiting.includes(memberId), ownerReady: !waiting.includes(batch.ownerId)
    } : null,
    show: state.show,
    showQueued: state.showQueued,
    ...gameViews(state, memberId)
  };
}
function action(state, actor, command, now, slot) {
  const { type, payload = {} } = command,
    person = state.people[actor];
  if (type === 'journey.guideReady') {
    if (!person.guide || person.journey !== 'driving' || payload.journeyAt !== person.journeyAt) return false;
    if (now >= person.guide.until) seat(state, person, person.guide.until);
    else if (person.guide.skipped || now >= person.journeyAt + driveMs) arrive(person, now);
    else delete person.guide;
    return;
  }
  if (type === 'journey.advance' || type === 'journey.skip') {
    // A ready acknowledgement can cross an explicit bypass in flight.
    if (type === 'journey.skip' && payload.from === 'driving' && payload.to === 'seated' &&
        (person.guide || person.journey === 'arrival')) {
      seat(state, person, now);
      return;
    }
    if (payload.from && payload.from !== person.journey) return;
    if (type === 'journey.advance' && person.journey === 'taxi') {
      person.journey = 'driving';
      person.journeyAt = now;
      if (payload.waitForGuide === true) person.guide = { until: now + driveMs + guideWaitMs, skipped: false };
    } else if (type === 'journey.skip' && person.journey === 'driving') {
      if (!person.guide) arrive(person, now);
      else {
        person.guide.skipped = true;
        person.guide.until = Math.min(person.guide.until, now + guideWaitMs);
      }
    } else if (type === 'journey.skip' && person.journey === 'arrival') seat(state, person, now);
    return;
  }
  if (type === 'show.audioReady') return confirmShowAudio(state.show, payload, now);
  if (person.journey !== 'seated') fail(409, 'NOT_SEATED');
  if (type === 'background.pause' || type === 'background.resume') {
    const pause = type === 'background.pause';
    if (pause === (state.background?.manualPausedAt != null)) return false;
    state.background ??= firstBackground(state.table.startsAt);
    if (pause) holdMusic(state.background, 'manualPausedAt', now);
    else releaseMusic(state.background, 'manualPausedAt', now);
    return;
  }
  if (type === 'background.select') {
    if (!backgroundTracks.some(track => track.id === payload.trackId)) fail(400, 'INVALID_TRACK');
    state.background = { trackId: payload.trackId, startedAt: now,
      ...(state.background?.pausedAt != null && {pausedAt:now}),
      ...(state.background?.manualPausedAt != null && {manualPausedAt:now}) };
    return;
  }
  if (!state.table || now < state.table.endsAt) fail(409, 'TABLE_PENDING');
  if (type === 'presentation.unqueue') {
    const index = state.castQueue?.findIndex(item => item.memberId === actor && item.id === payload.id) ?? -1;
    if (index < 0) fail(409, 'STALE_OFFER');
    state.castQueue.splice(index,1);
    return;
  }
  if (type === 'hostess.wait' || type === 'hostess.dismiss') {
    if (payload.offerAt !== undefined && (person.castOffer?.startsAt !== payload.offerAt ||
        !(now < person.castOffer.expiresAt) || now < payload.offerAt)) fail(409,'STALE_OFFER');
    if (type === 'hostess.wait') {
      if (person.companionId || state.presentation || !candidatesFor(state).length) fail(409,'UNAVAILABLE');
      person.castOffer = {waitForGuest:true};
    } else delete person.castOffer;
    return;
  }
  if (type === 'hostess.beer') {
    const count = payload.count;
    const previous = state.beerCases?.filter(j => j.slot === slot && j.extra && j.returnAt == null).length ?? 0;
    if (![1,2].includes(count) || previous + count > 2) fail(409,'UNAVAILABLE');
    for (let i=1;i<=count;i++) queueBeer(state,slot,now,previous+i);
    return;
  }
  if (state.toast && now < state.toast.endsAt && ['presentation.start', 'presentation.defer', 'presentation.dismiss', 'show.request', 'dice.start', 'game.start'].includes(type))
    fail(409, 'ROOM_BUSY');
  if (['presentation.start','presentation.defer','presentation.dismiss'].includes(type)) {
    const batch = state.presentation;
    const enqueue = batch && batch.ownerId !== actor && payload.queue === true && type === 'presentation.start';
    if ((batch && !enqueue && type === 'presentation.start') || state.show || gameActive(state)) fail(409, 'ROOM_BUSY');
    if (person.companionId) fail(409, 'ALREADY_BOUND');
    const candidates = candidatesFor(state);
    if (!candidates.length) fail(409, 'NO_CANDIDATES');
    const later = type === 'presentation.defer';
    if (type !== 'presentation.start' || payload.offerAt !== undefined) {
      const offer = person.castOffer;
      const end = batch ? offer?.interruptedUntil : offer?.expiresAt;
      if (!end || now >= end || now < offer.startsAt || offer.startsAt !== payload.offerAt)
        fail(409, 'STALE_OFFER');
    }
    if (payload.presentationId !== undefined && (!enqueue || payload.presentationId !== batch.id))
      fail(409,'STALE_PRESENTATION');
    if (later && !person.castOffer.reminder) {
      person.castOffer = {startsAt:now + 60000, reminder:true};
      return;
    }
    delete person.castOffer;
    if (type !== 'presentation.start') return;
    if (enqueue) {
      if (!person.online || (payload.presentationId === undefined && payload.offerAt === undefined))
        fail(409,'STALE_OFFER');
      const queue = state.castQueue ??= [];
      if (!queue.some(item => item.memberId === actor)) queue.push({memberId:actor,id:randomUUID()});
      return;
    }
    startBatch(state,actor,candidates,now,payload.waitForModels === true);
  } else if (type === 'presentation.ready' || type === 'presentation.cancel') {
    const batch = state.presentation;
    if (!batch || batch.id !== payload.presentationId || now >= batch.expiresAt) fail(409, 'STALE_PRESENTATION');
    if (type === 'presentation.ready') return confirmModels(state, actor, now);
    if (!batch.waitingForModels) fail(409, 'STALE_PRESENTATION');
    if (batch.ownerId !== actor) fail(403, 'NOT_PRESENTER');
    state.presentation = null;
  } else if (type === 'presentation.next') {
    const batch = state.presentation;
    if (!batch || batch.id !== payload.presentationId || now >= batch.expiresAt || batch.waitingForModels)
      fail(409, 'STALE_PRESENTATION');
    if (batch.ownerId !== actor) fail(403, 'NOT_PRESENTER');
    const candidates = candidatesFor(state,batch.candidates);
    if (!candidates.length) fail(409,'NO_CANDIDATES');
    startBatch(state,actor,candidates,now,true);
  } else if (type === 'companion.choose') {
    const batch = state.presentation;
    if (!batch || batch.id !== payload.presentationId || now >= batch.expiresAt) fail(409, 'STALE_PRESENTATION');
    if (batch.ownerId !== actor) fail(403, 'NOT_PRESENTER');
    if (batch.waitingForModels || now < selectionStartsAt(batch)) fail(409, 'INTRO_PLAYING');
    if (
      !batch.candidates.includes(payload.companionId) ||
      Object.values(state.people).some((p) => p.companionId === payload.companionId)
    )
      fail(409, 'UNAVAILABLE');
    person.companionId = payload.companionId;
    person.chosenAt = now;
    person.needsToast = true;
    state.presentation = null;

  } else if (['show.solo','show.duet','show.rotation','companion.visit'].includes(type)) {
    if (!person.companionId) fail(409, 'COMPANION_REQUIRED');
    if (!state.sofa || payload.round !== state.sofa.id || person.chosenAt > state.sofa.startsAt ||
        state.toast || state.presentation || state.show || state.showQueued || gameActive(state)) fail(409, 'ROOM_BUSY');
    const present = invitedCast(state);
    const target = payload.target ?? person.companionId;
    if (!present.has(target)) fail(409,'UNAVAILABLE');
    const recipient = payload.recipient ?? actor;
    if (state.people[recipient]?.journey !== 'seated' || (payload.recipient && state.people[recipient].online === false) ||
        (type === 'show.duet' && !payload.recipient)) fail(409,'UNAVAILABLE');
    delete state.soloReturn;
    if (type === 'companion.visit') {
      const {activity} = payload;
      if (!['敬酒','打招呼','自我介绍'].includes(activity)) fail(400,'INVALID_COMMAND');
      startVisit(state,recipient,target,activity,now);
      state.voiceAction = {id:state.toast.id,memberId:actor,activity};
    } else {
      const solo = type === 'show.solo', duet = type === 'show.duet';
      const cast = new Set(solo || duet ? [target] : payload.cast);
      if ((!solo && !duet && cast.size < 2) || [...cast].some(id => !present.has(id))) fail(409,'UNAVAILABLE');
      const show = startShow(now,cast,duet ? recipient : undefined);
      if (!show) fail(409,'UNAVAILABLE');
      state.show = {...show,solo,...(!duet && {facingSlot:slot})};
      const activity = duet ? introductions[target].name+'的双人舞' : !solo ? '轮舞' : target !== person.companionId ? introductions[target].name+'的独舞' : undefined;
      state.voiceAction = {id:show.id,memberId:actor,activity};
    }
  } else if (type === 'show.request') {
    const cast = invitedCast(state);
    if (!cast.size) fail(409, 'COMPANION_REQUIRED');
    if (state.presentation) fail(409, 'ROOM_BUSY');
    if (gameActive(state)) {
      if (!state.showQueued) state.queuedShowSlot = slot;
      state.showQueued = true;
    } else if (!state.show) {
      delete state.soloReturn;
      state.show = startShow(now, cast);
      if (state.show) state.show.facingSlot = slot;
    }
  } else {
    gameCommand(state, actor, command, now);
    finishQueuedShow(state, now);
  }
}
export function applyRoomCommand(db, guestId, roomId, command, now, publish, stageReserved = false) {
  if (
    !command ||
    typeof command.id !== 'string' ||
    !/^[\w:.-]{1,128}$/.test(command.id) ||
    typeof command.type !== 'string' ||
    (command.payload !== undefined &&
      (!command.payload || typeof command.payload !== 'object' || Array.isArray(command.payload)))
  )
    fail(400, 'INVALID_COMMAND');
  const member = db.prepare('SELECT id,slot FROM members WHERE guest_id=? AND room_id=?').get(guestId, roomId);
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
    // A successful retry must keep its receipt even during a later reservation.
    if (stageReserved && ['presentation.start','show.request','dice.start','game.start'].includes(command.type))
      fail(409, 'ROOM_BUSY');
    const state = loadState(db, roomId);
    const previous = structuredClone(state);
    const didChange = action(state, member.id, command, now, member.slot) !== false;
    if (didChange) {
      observeGame(db, roomId, previous, state, member.id, command.type, now);
      save(db, roomId, state, previous, now);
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
