import { activeShowSegment, showPhase } from './show-phase.js';
import { pathLength, samplePath } from '../src/journey.js';
import { defaultLayout } from '../src/scene-layout.js';
import { introductions } from '../src/lounge-program.js';

const colors = {
  suit: '#353244',
  casual: '#b7aa89',
  street: '#bc6748',
  luna: '#b77a8b',
  iris: '#57537e',
  coco: '#bd885b',
  beibei: '#59829f'
};
const ids = Object.keys(introductions);
// Keep each performer's movement and stage cues independent of invitation order.
const acts = {
  luna: { style: 0, step: .30, turn: .46, lean: .13, light: '#cb99ff', palette: ['#211e48', '#9b77b9'] },
  iris: { style: 1, step: .17, turn: .25, lean: .25, light: '#ff829a', palette: ['#332337', '#c07691'] },
  coco: { style: 2, step: .40, turn: .65, lean: .17, light: '#ffd783', palette: ['#2c393e', '#cc9d71'] },
  beibei: { style: 3, step: .21, turn: .34, lean: .18, light: '#85cbff', lightScale: .52, palette: ['#1b253e', '#6599bc'] }
};
const clamp = (t) => Math.max(0, Math.min(1, t));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * clamp(t));
const raised = (p, h) => [p[0], p[1] + h, p[2]];
function walk(points, fraction) {
  return {
    ...samplePath(points, pathLength(points) * clamp(fraction)),
    walking: fraction >= 0 && fraction < 1
  };
}
function seatPose(pair, companion) {
  const [x, z] = companion ? pair.companion : pair.guest;
  return { position: [x, pair.seatY ?? 0.3, z], angle: pair.angle, seated: true };
}
function seatedEye(pose) {
  const [x, y, z] = pose.position;
  return [x - 0.27 * Math.sin(pose.angle), y + 1.33, z + 0.27 * Math.cos(pose.angle)];
}
function clearLocalHead(frame, memberId) {
  const id = 'member-' + memberId;
  frame.people = frame.people.filter((p) => {
    if (p.id !== id) return true;
    const [x, y, z] = p.position;
    const sit = p.sitAmount ?? (p.seated ? 1 : 0);
    return Math.hypot(frame.eye[0] - x, frame.eye[1] - (y + 1.62 - 0.29 * sit), frame.eye[2] - z) > 0.48;
  });
  return frame;
}
function routeToSeat(from, destination, layout, pair) {
  const [x, , z] = destination.position;
  if (layout.hall && pair.approach?.length >= 2) {
    const [aisle, turn] = pair.approach;
    const stairs = from === layout.stage ? [[0, .93, -11.24], [0, 0, -9.06]] : [];
    return [from, ...stairs, [0, 0, aisle[2]], aisle, turn, [turn[0], 0, z], [x, 0, z]];
  }
  if (pair.approach) return [from, ...pair.approach, [x, 0, z]];
  const sideAisle = x < 0 ? layout.leftAisleX : layout.rightAisleX;
  const front = [sideAisle, 0, layout.frontAisleZ];
  // Cross behind the table in front of the rear sofas, then approach the assigned cushion.
  if (destination.angle === Math.PI) {
    return [from, front, [sideAisle, 0, layout.rearAisleZ], [x, 0, layout.rearAisleZ], [x, 0, z]];
  }
  return [from, front, [sideAisle, 0, Math.min(z, layout.rearAisleZ)], [x, 0, z]];
}
// The two rows of sofas face opposite directions. Keep the order on screen
// consistent and aim each person at the guest who requested the introductions.
function sofaPresentation(pair, count) {
  const [x, z] = pair.guest;
  const side = Math.sign(x);
  const gap = Math.min(.83, 3.6 / (count + 1));
  const position = i => [side * 1.36, 0, z - side * (i - (count - 1) / 2) * gap];
  const hostess = position(count);
  hostess[0] -= side * .46;
  return {
    center: [side * 1.36, 1.17, z - side * .28],
    candidate: position,
    hostess,
    face: p => Math.atan2(p[0] - x, z - p[2])
  };
}

function settle(route, target, t) {
  if (t >= 1) return target;
  const pose = walk(route, t / 0.88);
  const sitAmount = clamp((t - 0.88) / 0.12);
  pose.position[1] += target.position[1] * sitAmount;
  return {
    ...pose,
    sitAmount,
    angle:
      pose.angle +
      Math.atan2(Math.sin(target.angle - pose.angle), Math.cos(target.angle - pose.angle)) * sitAmount
  };
}
function actor(id, asset, pose) {
  return {
    id,
    asset,
    color: colors[asset] || '#9d7388',
    female: ids.includes(asset) || asset === 'hostess',
    ...pose,
    action: pose.choreo ? 'dance' : pose.selectingSong ? 'selectSong' : pose.carrying ? 'carry' :
      pose.walking ? 'walk' : pose.seated ? 'sit' : pose.active ? 'talk' : 'idle'
  };
}
function guest(member, pose) {
  return actor('member-' + member.memberId, member.avatarId, pose);
}
function leaveForSpot(route, seatTarget, progress, duration) {
  const standMs = Math.min(460, duration * 0.2);
  const dt = progress * duration;
  if (dt < standMs) {
    const sitAmount = 1 - clamp(dt / standMs);
    return { ...seatTarget, position: [seatTarget.position[0], seatTarget.position[1] * sitAmount, seatTarget.position[2]], sitAmount };
  }
  return walk([...route].reverse(), (dt - standMs) / Math.max(1, duration - standMs));
}
export const hallViews = {
  '全厅': {eye:[0, 2.26, 10.83], target:[0, 5.8, -15.52]},
  '月洞': {eye:[0, 2.05, 23], target:[0, 6.9, -15.52]},
  '舞台': {eye:[0, 2.63, -5.54], target:[0, 5.25, -15.52]},
  '俯瞰': {eye:[3.23, 7.32, -9.93], target:[0, 0, 6.4]}
};

// Move along the unobstructed centre aisle. Interpolate the direction separately
// so the camera can turn back toward the audience without crossing its target.
export function hallTour(seconds) {
  const stops = ['全厅', '月洞', '舞台', '俯瞰'];
  const progress = seconds / 8;
  const index = Math.floor(progress) % stops.length;
  const a = hallViews[stops[index]], b = hallViews[stops[(index + 1) % stops.length]];
  const t = clamp((progress % 1) / .8);
  const ease = t * t * (3 - 2 * t);
  const eye = mix(a.eye, b.eye, ease);
  const angles = ({eye, target}) => {
    const [x, y, z] = target.map((n, i) => n - eye[i]);
    return [Math.atan2(x, -z), Math.atan2(y, Math.hypot(x, z))];
  };
  const [yaw, pitch] = mix(angles(a), angles(b), ease);
  return {eye, target: [eye[0] + Math.sin(yaw), eye[1] + Math.tan(pitch), eye[2] - Math.cos(yaw)]};
}

function enterHall(frame, self, target, pair, layout, elapsed) {
  const t = clamp((elapsed - 6300) / 2700);
  const route = [layout.threshold, layout.entryAisle,
    ...routeToSeat(layout.entryAisle, target, layout, pair).slice(1)];
  const player = settle(route, target, t);
  const guide = walk([layout.entryAisle, [0, 0, target.position[2] - 1]], t);
  frame.people.push(guest(self, player), actor('hostess', 'hostess', guide));
  frame.eye = mix(raised(player.position, 1.63), seatedEye(target), (t - .85) / .15);
  frame.target = mix(raised(guide.position, 1.28), layout.tableFocus, (t - .72) / .28);
  return clearLocalHead(frame, self.memberId);
}

export function sceneFrame(snapshot, now, previousPresentation = null, resolveShowSegment = showPhase, layout = defaultLayout, view = '全厅') {
  const { entrance, threshold, stage, seats, lineup, tableFocus, arrivalRoute } = layout;
  const pairFor = member => seats[member.slot - 1] || seats[0];
  const seat = (member, companion = false) => seatPose(pairFor(member), companion);
  const entry = to => [entrance, threshold, layout.entryAisle, to];
  const members = snapshot.members || [];
  const self = { ...members.find((m) => m.memberId === snapshot.self?.memberId), ...snapshot.self };
  const rawSegment = activeShowSegment(snapshot.show, now);
  const performerOwner = rawSegment && ids.includes(rawSegment.companionId) && members.find(m =>
    m.journey === 'seated' && m.companionId === rawSegment.companionId);
  const resolved = performerOwner && resolveShowSegment(rawSegment, now);
  const seg = resolved?.phase ? resolved : showPhase(resolved, now);
  const journey = seg ? 'seated' : self.journey || 'taxi';
  const elapsed = Math.max(0, now - (self.journeyAt ?? now));
  if (layout.hall && journey === 'arrival' && elapsed < 6300) {
    return sceneFrame(snapshot, now, previousPresentation, resolveShowSegment, defaultLayout);
  }
  const f = {
    journey,
    hall: !!layout.hall && (journey === 'seated' || journey === 'arrival'),
    cameraSegment: snapshot.roomId + '/' + (journey === 'driving' ? 'taxi' : journey),
    time: now / 1000,
    people: [],
    quality: { shadows: false },
    theme: 'amber',
    stage: 'interaction',
    door: 0,
    frontDoor: 0,
    table: {},
    photoMode: false,
    eye: [4, 2, 5],
    target: [0, 1, 0],
    taxi: null,
    tray: null,
    cup: null,
    dance: null
  };
  if (journey === 'taxi' || journey === 'driving') {
    const driving = journey === 'driving',
      t = driving ? clamp(elapsed / 6000) : 0;
    const departure = clamp((t - 0.27) / 0.65);
    const x = -33 + 33 * (departure * departure * (3 - 2 * departure));
    f.taxi = { x, door: driving ? 1 - clamp((t - 0.14) / 0.13) : 1 };
    f.eye = [x + 2.85, -1.3, 23.4];
    f.target = [x, -2.37, 18.98];
    if (!driving || t < 0.16)
      f.people.push(
        guest(self, {
          ...walk(
            [
              [x - 0.35, -3.2, 20.5],
              [x - 0.35, -3.2, 19.45]
            ],
            t / 0.16
          ),
          walking: driving,
          angle: Math.PI
        })
      );
    if (t > 0.72) {
      const p = (t - 0.72) / 0.28;
      f.eye = mix(f.eye, [4.7, -0.4, 24.3], p);
      f.target = mix(f.target, [0, -0.8, 15], p);
    }
    return f;
  }
  if (journey === 'arrival' && layout.hall) return enterHall(f, self, seat(self), pairFor(self), layout, elapsed);
  if (journey === 'arrival') {
    const t = clamp(elapsed / 9000);
    const descent = [arrivalRoute[2], arrivalRoute[1], arrivalRoute[0]];
    const seatTarget = seat(self);
    const route = [...arrivalRoute, ...routeToSeat(arrivalRoute.at(-1), seatTarget, layout, pairFor(self)).slice(1)];
    const guideT = (t - 0.28) / 0.72;
    const guideRoute = [...arrivalRoute, [1.9, 0, -2.15]];
    const guestPath = [[0, -3.2, 13.65], ...route];
    const distance = pathLength(guestPath) * clamp(guideT / 0.88);
    const leader =
      t < 0.19 ? walk(descent, t / 0.19)
        : t < 0.28 ? { position: arrivalRoute[0], angle: 0, active: true }
        : walk(guideRoute, distance / pathLength(guideRoute));
    const player =
      t < 0.28
        ? { position: [0, -3.2, 13.65], angle: Math.PI }
        : settle(guestPath, seatTarget, guideT);
    f.people.push(actor('hostess', 'hostess', leader), guest(self, player));
    f.frontDoor = 1;
    f.door = clamp((distance - 20) / 2);
    const greetingEye = [2.3, -1.4, 13.65];
    if (t < 0.28) {
      // Keep the descent in sight, then track back through the opening to reception.
      f.eye = walk([[7.8, -1.4, 11.93], [4.5, -1.4, 11.8], greetingEye], (t - 0.075) / 0.115).position;
      f.target = raised(leader.position, 1.25);
    } else {
      const sit = player.sitAmount ?? (player.seated ? 1 : 0);
      const head = raised(player.position, 1.62 - 0.29 * sit);
      head[0] -= 0.27 * Math.sin(seatTarget.angle) * sit;
      head[2] += 0.27 * Math.cos(seatTarget.angle) * sit;
      f.eye = mix(greetingEye, head, guideT / 0.10);
      f.target = mix(raised(leader.position, 1.25), tableFocus, (guideT - 0.82) / 0.18);
      if (guideT >= 1) {
        f.eye = seatedEye(seatTarget);
        f.target = tableFocus;
      }
    }
    return clearLocalHead(f, self.memberId);
  }

  f.eye = seatedEye(seat(self));
  f.target = tableFocus;
  const placed = snapshot.table,
    presentation = snapshot.presentation;
  // Preserve custom layout anchors and fit longer invitation lists along the same row.
  const lineupPoint = (i, count) => {
    if (count <= lineup.length) return [...lineup[i]];
    const t = i * (lineup.length - 1) / (count - 1);
    return mix(lineup[Math.floor(t)], lineup[Math.ceil(t)], t % 1);
  };
  const cast = new Map();
  const invitation = presentation || previousPresentation;
  const owner = members.find(m => m.memberId === invitation?.ownerId) ?? self;
  const group = layout.hall && invitation && sofaPresentation(pairFor(owner), invitation.candidates.length);
  for (const m of members.filter((m) => m.journey === 'seated' || (!seg && m.memberId === self.memberId))) {
    f.people.push(guest(m, seat(m)));
    if (m.companionId) {
      const id = m.companionId,
        target = seat(m, true);
      const index = invitation?.candidates.indexOf(id);
      const start = group && index >= 0
        ? group.candidate(index)
        : index >= 0
          ? lineupPoint(index, invitation.candidates.length)
          : lineupPoint(Math.max(0, ids.indexOf(id)), ids.length);
      const route = routeToSeat(start, target, layout, pairFor(m));
      cast.set(id, actor(id, id, settle(route, target, (now - (m.chosenAt ?? 0)) / 3000)));
    }
  }
  if (placed && now >= placed.startsAt) {
    const tray = layout.tray ?? [1.16, 0.83, 0.55];
    const route = layout.hall ? [entrance, threshold, [0, 0, 13.4], [-2.36, 0, 12.86]]
      : [entrance, threshold, [2.7, 0, -1.45], [2.15, 0, 0.55]];
    const delivering = now < placed.placedAt;
    if (now < placed.endsAt) {
      const pose = delivering
        ? walk(route, (now - placed.startsAt) / (placed.placedAt - placed.startsAt))
        : walk([...route].reverse(), (now - placed.placedAt) / (placed.endsAt - placed.placedAt));
      f.target = raised(pose.position, 1.2);
      f.people.push(actor('waiter', 'waiter', { ...pose, color: '#ecddbf', carrying: delivering }));
      f.door = 1;
      if (delivering) {
        const hand = [
          pose.position[0] - 0.3 * Math.sin(pose.angle),
          1.07,
          pose.position[2] + 0.3 * Math.cos(pose.angle)
        ];
        f.tray = mix(hand, tray, 1 - (placed.placedAt - now) / 520);
      }
    }
    if (!delivering) f.tray = tray;
  }
  let batch = presentation,
    retreat = 0;
  if (!batch && previousPresentation) {
    const choice = members.find(
      (m) =>
        m.chosenAt >= previousPresentation.startsAt && previousPresentation.candidates.includes(m.companionId)
    );
    const end = choice?.chosenAt ?? previousPresentation.expiresAt;
    if (now >= end && now < end + 2300) {
      batch = previousPresentation;
      retreat = (now - end) / 2300;
    }
  }
  if (batch && !seg) {
    const line = batch.lines?.find((l) => now >= l.startsAt && now < l.endsAt);
    const enterMs = Math.max(400, (batch.lines?.[0]?.startsAt ?? batch.startsAt + 2100) - batch.startsAt);
    const hostessRoute = entry(group ? group.hostess : [2.35, 0, -2.28]);
    const pose = retreat
      ? walk([...hostessRoute].reverse(), retreat)
      : walk(hostessRoute, (now - batch.startsAt) / enterMs);
    const hostessAngle = group ? group.face(pose.position) : 0;
    f.people.push(actor('hostess', 'hostess', { ...pose, angle: pose.walking ? pose.angle : hostessAngle }));
    batch.candidates.forEach((id, i) => {
      if (cast.has(id)) return;
      const position = group ? group.candidate(i) : lineupPoint(i, batch.candidates.length),
        active = line?.companionId === id;
      const angle = group ? group.face(position) : 0;
      if (active) {
        const step = 0.3 * Math.min(1, (now - line.startsAt) / 280, (line.endsAt - now) / 280);
        position[0] -= Math.sin(angle) * step;
        position[2] += Math.cos(angle) * step;
      }
      const route = entry(position),
        pose = retreat
          ? walk([...route].reverse(), retreat)
          : walk(route, (now - batch.startsAt - i * 135) / Math.max(200, enterMs - i * 135));
      cast.set(id, actor(id, id, { ...pose, angle: pose.walking ? pose.angle : angle, active }));
    });
    f.cameraSegment = snapshot.roomId + '/presentation/' + batch.id;
    if (group) {
      f.eye = seatedEye(seat(owner));
      // Follow the entrance from the sofa, then hold the whole row in frame.
      const arrival = clamp((now - batch.startsAt) / enterMs);
      f.target = mix(raised(pose.position, 1.25), group.center, arrival * arrival);
      f.presentationSeat = pairFor(owner).guest;
    } else {
      const speaker = cast.get(line?.companionId);
      f.eye = [0, 1.64, 2.62];
      f.target = speaker ? raised(speaker.position, 1.22) : [0.2, 1.15, -1.45];
    }
    f.door = 1;
  }
  if (seg) {
    const id = seg.companionId, target = seat(performerOwner, true);
    const { hasConsole, phase, progress } = seg;
    const spot = layout.consolePerformer;
    const stageExit = routeToSeat(stage, target, layout, pairFor(performerOwner));
    const aisle = layout.consoleAisle;
    const consoleExit = hasConsole ? [spot, ...routeToSeat(aisle, target, layout, pairFor(performerOwner))] : null;
    let pose;
    if (phase === 'approach-console') {
      pose = leaveForSpot(consoleExit, target, progress, seg.kioskAt - seg.startsAt);
    } else if (phase === 'exit-stage' || phase === 'exit-console') {
      pose = settle(phase === 'exit-stage' ? stageExit : consoleExit, target, progress);
    } else if (phase === 'select-song') {
      pose = {
        position: spot, walking: false, selectingSong: true,
        angle: Math.atan2(spot[0] - layout.consoleScreen[0], layout.consoleScreen[2] - spot[2])
      };
      f.songSelection = { title: seg.title, artist: seg.artist };
    } else if (phase === 'walk-to-stage') {
      pose = hasConsole ? walk(layout.hall ? [spot, aisle, [0, 0, -9.06], [0, .93, -11.24], stage] : [spot, aisle, stage], progress)
        : leaveForSpot(stageExit, target, progress, seg.stageAt - seg.startsAt);
    } else if (phase === 'wait-for-playback') {
      pose = { position: stage, walking: false, angle: 0 };
    } else {
      const beat = seg.danceElapsedMs * seg.bpm / 60000 * Math.PI * 2;
      const act = acts[id] ?? acts.luna;
      const step = Math.sin(beat / 2);
      pose = {
        position: [stage[0] + step * act.step, stage[1], stage[2] + Math.cos(beat / 2) * 0.09],
        angle: step * act.turn,
        choreo: { style: act.style, lean: act.lean, beat }, actionTime: seg.danceElapsedMs / 1000
      };
      f.dance = { id, beat, style: act.style, light: act.light, lightScale: act.lightScale ?? 1,
        palette: act.palette, title: seg.title, artist: seg.artist };
    }
    cast.set(id, actor(id, id, pose));
    const close = Number.isFinite(seg.stageAt)
      ? clamp((now - seg.stageAt + 550) / 850) * clamp((seg.endsAt - now) / 800) : 0;
    if (seg.announcing) {
      const announce = layout.hall ? [1.6, 0, -8.48] : [1.6, 0, -2.1];
      const end = hasConsole ? seg.kioskAt : seg.danceAt;
      const exit = clamp(1 - (end - now) / 750);
      if (exit < 1) {
        const hostess = exit > 0 ? walk([announce, threshold, entrance], exit)
          : { position: announce, angle: 0, active: true };
        f.people.push(actor('hostess', 'hostess', hostess));
      }
    }
    f.cameraSegment = snapshot.roomId + '/show/' + snapshot.show.id;
    f.eye = mix([0.25, 1.82, 0.48], [0.18, 1.66, 1.95], close);
    if (layout.hall) {
      // Track the walk down the aisle, then hold a front-row view of the raised stage.
      f.eye = [0, 2.18 + .38 * close, Math.min(13.8, pose.position[2] + 4.1)];
    }
    f.target = raised(pose.position, 1.02);
    if (hasConsole) {
      const travel = layout.hall ? clamp((-pose.position[2] - 6) / 2.36) : 1;
      const focus = travel * (phase === 'approach-console' ? progress : phase === 'select-song' ? 1 :
        phase === 'walk-to-stage' || phase === 'exit-console' ? 1 - progress : 0);
      f.eye = mix(f.eye, layout.hall ? [-2.74, 1.72, -7.93] : [-2.25, 1.73, -1.35], focus);
      f.target = mix(f.target, [pose.position[0] - 0.12, pose.position[1] + 1.24, pose.position[2] - 0.23], focus);
    }
    f.theme = 'indigo';
    f.door = 1;
  }
  const round = snapshot.dice;
  const playingDice =
    round &&
    (['rolling', 'bidding'].includes(round.phase) ||
      (round.phase === 'result' && now < round.endedAt + 2000));
  if (playingDice && !batch && !seg) {
    const bots = round.bots ?? [round.bot];
    const focus = bots.includes(round.event?.actor) ? round.event.actor : bots[0];
    const companion = cast.get(focus);
    if (companion && companion.seated) {
      const sinceRoll = now - (round.deadline - 60000);
      companion.diceMotion =
        round.phase === 'rolling' && sinceRoll < 1500
          ? 'shake'
          : round.event?.type === 'open'
            ? 'reveal'
            : 'look';
      companion.action = companion.diceMotion;
      companion.active =
        round.phase === 'bidding' && round.event?.actor === focus && now < round.deadline - 42500;
      const [x, , z] = companion.position;
      f.cup = [
        x - 0.42 * Math.sin(companion.angle),
        1.07 +
          (companion.diceMotion === 'shake'
            ? 0.065 * Math.sin(now / 65)
            : companion.diceMotion === 'reveal'
              ? 0.12
              : 0),
        z + 0.42 * Math.cos(companion.angle)
      ];
    }
  }
  if (layout.hall && !batch && !seg && !playingDice && (!placed || now >= placed.endsAt)) {
    f.viewable = true;
    const preset = hallViews[view];
    if (preset) {
      f.eye = preset.eye;
      f.target = preset.target;
      f.cameraSegment += '/' + view;
    }
  }
  if (layout.hall && f.cup) f.target = raised(f.cup, .17);
  f.people.push(...cast.values());
  return clearLocalHead(f, f.presentationSeat ? owner.memberId : self.memberId);
}
