import { aiEntries } from '../src/aigirl.js';
import { serveTable, deliverBeer } from './table-service.js';
import { duetPose, duetLane } from './duet-motion.js';
import { dressCue } from './beibei-dance.js';
import { stageDressToss } from './dress-toss.js';
import { adviceMotion } from './guest-address.js';
import { sofaStep } from './sofa-chat.js';
import { activeShowSegment, showPhase } from './show-phase.js';
import { pathLength, samplePath } from '../src/journey.js';
import { choiceFraming, defaultLayout } from '../src/scene-layout.js';
import { hostessApproachMs, exitDuration } from '../src/sofa.js';
import { activeToast, activeGreeting, guideSeatMs, driveMs, introductions, tableService } from '../src/lounge-program.js';

const colors = {
  ...Object.fromEntries(aiEntries.map(([id,role])=>[id,role.dressColor])),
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
for (const [id,{styleId,dressColor}] of aiEntries) {
  const act = acts[ids[styleId]];
  acts[id] = {...act,light:dressColor,palette:[act.palette[0],dressColor]};
}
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
    if (frame.deliveryView) return false;
    if (frame.guideView || (frame.choiceView > 0 && frame.choiceView < .7)) {
      // Keep the guest ready for the cut back to the sofa after selection.
      (frame.backstage ??= []).push({...p, offstage:true});
      return false;
    }
    const [x, y, z] = p.position;
    const sit = p.sitAmount ?? (p.seated ? 1 : 0);
    return Math.hypot(frame.eye[0] - x, frame.eye[1] - (y + 1.62 - 0.29 * sit), frame.eye[2] - z) > 0.48;
  });
  return frame;
}
function routeToSeat(from, destination, layout, pair, laneX = 0) {
  const [x, , z] = destination.position;
  if (layout.hall && pair.approach?.length >= 2) {
    const [aisle, turn] = pair.approach;
    return [from, [laneX, 0, aisle[2]], aisle, turn, [turn[0], 0, z], [x, 0, z]];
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
// Three empty places beyond each end, plus a quarter spacing for perspective.
const wideHalfWidth = (count, spacing, withGuide) =>
  (count / 2 + 3.25 + (withGuide ? 1 : 0)) * spacing;
const fallbackSpacing = .64;

// File from the door end to the far end. Keep legacy marks for saved batches.
function sofaPresentation(pair, count, queued) {
  const [x, z] = pair.guest;
  const side = Math.sign(x);
  const gap = queued ? .8 : Math.min(.83, 3.6 / (count + 1));
  const direction = queued ? -1 : side;
  const spacing = step => gap + (.68 - gap) * step;
  const position = (i, step) => [side * (1.36 - .96 * step), 0, z - direction * (i - (count - 1) / 2) * spacing(step)];
  return {
    center: [side * 1.36, 1.17, count > 4 ? z : z - (queued ? 1 : side) * .28],
    candidate: position,
    halfWidth: step => wideHalfWidth(count, spacing(step), step === 0),
    hostess() {
      const mark = position(queued ? -1 : count, 0);
      // A recessed guide overlaps the first shoulder in a wide perspective.
      if (count <= 4) mark[0] -= side * .46;
      return mark;
    },
    face: p => Math.atan2(p[0] - x, z - p[2])
  };
}

const smooth = value => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};
// The street and reception share a camera at the stop, even if the guide
// is still loading. Pose depends only on elapsed room time, including skips.
const stopEye = [2.35, -.56, 24.45], stopTarget = [0, .05, 15];
const dropOff = { x: -2.95, z: 18.32, door: 0, yaw: 0, wide: 0 };
const laneZ = p => 18.8 + .78 * Math.sin(Math.PI * p) ** 2 - .48 * smooth((p - .58) / .42);
const choiceProgress = (batch, time) => Number.isFinite(batch.readyAt) ? smooth((time - batch.readyAt) / 850) : 0;
const turnTo = (from, to, t) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * smooth(t);

// Space the line by distance along one path, including outside the door. Each
// walker reaches their own mark in the aisle, then turns and steps to the sofa.
function procession(layout, batch, now, marks, face) {
  const { entrance, threshold, entryAisle, hall } = layout;
  const outside = entrance.map((v,i) => v + (v - threshold[i]) * 3);
  const approach = [outside, entrance, threshold];
  const gate = pathLength(approach);
  const until = batch.greeting.startsAt - now;
  const travel = clamp((now - batch.startsAt) / (batch.greeting.startsAt - batch.startsAt - 1900));
  const step = smooth((1650 - until) / 1200);
  const route = hall ? [...approach, [0, 0, 13], [0, 0, marks[0][2]]]
    : [...approach, entryAisle, ...marks.slice().reverse()];
  const length = pathLength(route);
  return marks.map((mark, index) => {
    const start = gate - .42 - index * .98;
    const finish = length - (hall ? mark[2] - marks[0][2] : pathLength(marks.slice(0,index+1)));
    const distance = start + (finish - start) * travel;
    const pose = samplePath(route, distance);
    const ahead = samplePath(route, Math.min(distance + .22, finish));
    const direction = turnTo(pose.angle, ahead.angle, .5);
    const progress = index === 0 ? smooth((1900 - until) / 1050) : step;
    return {
      position: progress === 1 ? mark : mix(pose.position, mark, progress),
      angle: turnTo(direction, face(mark, index), (2150 - until) / 650),
      walking: hall ? progress < 1 : travel < 1
    };
  });
}

// Stop at the front edge before lowering the pelvis onto the cushion.
// Derive the offset from the last approach, even when the sitter faces a neighbour.
function seatEdge(route) {
  const end=route.at(-1), prev=route.at(-2);
  const distance=Math.hypot(end[0]-prev[0],end[2]-prev[2]);
  return mix(end,prev,Math.min(1,.48/(distance || 1)));
}
function settle(route, target, t, duration=4000) {
  if (t >= 1) return target;
  const lower=duration>0 ? Math.min(.25, 520/duration) : .13;
  const edge=seatEdge(route);
  const pose=walk([...route.slice(0,-1),edge],t/(1-lower));
  const sitAmount=smooth((t-1+lower)/lower);
  const angle=turnTo(pose.angle,target.angle,(t-1+lower+.08)/.1);
  return {...pose,sitAmount,angle,position:mix(pose.position,target.position,sitAmount)};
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
function backstage(id) {
  return actor(id, id, {offstage:true});
}
function guest(member, pose) {
  return actor('member-' + member.memberId, member.avatarId, pose);
}
function waiter(pose) {
  return actor('waiter', 'suit', {color:'#211d2c', ...pose});
}

function leaveForSpot(route, seatTarget, progress, duration) {
  const standMs = Math.min(460, duration * 0.2);
  const dt = progress * duration;
  const edge = seatEdge(route);
  if (dt < standMs) {
    const sitAmount = 1 - smooth(dt / standMs);
    return { ...seatTarget, position: mix(edge,seatTarget.position,sitAmount), sitAmount };
  }
  return walk([edge,...route.slice(0,-1).reverse()], (dt - standMs) / Math.max(1, duration - standMs));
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

// Both game engines put the initiating member first. Keep the players on
// their own cushions and turn participating companions toward that guest.
function faceGameHost(f, players, cast) {
  if (!players?.length) return;
  const host = f.people.find(p => p.id === 'member-' + players[0]);
  if (!host) return;
  for (const id of players) {
    const companion = cast.get(id);
    if (!companion?.seated) continue;
    const dx = companion.position[0] - host.position[0];
    const dz = host.position[2] - companion.position[2];
    const direction = Math.atan2(dx,dz) - companion.angle;
    const yaw = Math.atan2(Math.sin(direction),Math.cos(direction));
    companion.angle += Math.min(.55, Math.max(-.55,yaw));
  }
}

function partyFrame(f, r, cast, now, canFocus) {
  const focus =
    r.king ??
    (r.kind === 'truth' ? r.target : null) ??
    r.players.find((id) => cast.has(id)) ??
    r.last?.caller ??
    r.players[0];
  const companion = cast.get(focus);
  const subject = companion ?? f.people.find((p) => p.id === 'member-' + focus);
  if (!subject || (companion && !canFocus(focus))) return;
  const [x, y, z] = subject.position,
    a = subject.angle;
  const point = (distance, height, side = 0) => [
    x - distance * Math.sin(a) + side * Math.cos(a),
    y + height,
    z + distance * Math.cos(a) + side * Math.sin(a)
  ];
  f.cameraSegment += '/party/' + r.roundId + '/' + subject.id;
  f.eye = point(2.15, 1.62, 0.28);
  f.target = point(0.18, 1.08);
  const age = (now - r.since) / 1000;
  if (companion) companion.active = true;
  if (r.kind === 'bull') {
    const motion = r.scores ? 'reveal' : age < 1.5 ? 'shake' : 'look';
    if (companion) companion.action = companion.diceMotion = motion;
    f.partyTable = point(0.88, 0.68);
    f.cup = point(0.88, 0.68, motion === 'shake' ? 0.055 * Math.sin(age * 19) : 0);
  } else if (r.kind === 'truth') {
    const t = clamp(age / 2.2);
    f.partyTable = point(0.96, 0.60);
    f.partyProp = {
      type: 'bottle',
      position: point(0.96, 0.67),
      angle: a + (r.phase === 'spin' ? Math.PI * 8 * (2 * t - t * t) : 0)
    };
  } else if (r.kind === 'king') {
    f.partyProp = {
      type: 'crown',
      position: point(0.44, 1.73 + 0.025 * Math.sin(age * 3)),
      angle: a + age * 0.6
    };
  } else {
    const elapsed = (now - (r.last?.at ?? r.since)) / 1000;
    // Human render nodes have a member- prefix. Round moves use the original seat ID.
    const value = r.last?.moves[focus]?.value;
    f.partyProp = {
      type: 'hands',
      position: point(0.56, 0.85 + 0.05 * Math.sin(Math.min(elapsed * 8, Math.PI))),
      angle: -a,
      value: value ?? 0,
      revealed: value !== undefined
    };
  }
}

function sofaPoint(pair, distance, depth) {
  const [x, z] = pair.guest;
  const dx = pair.companion[0] - x, dz = pair.companion[1] - z;
  const scale = distance / (Math.hypot(dx, dz) || 1);
  return [x + dx * scale - depth * Math.sin(pair.angle), pair.seatY ?? .3,
    z + dz * scale + depth * Math.cos(pair.angle)];
}

function guideSeat(pair) {
  const span = Math.hypot(pair.companion[0] - pair.guest[0], pair.companion[1] - pair.guest[1]);
  return {position:sofaPoint(pair, (span - .72) / 2 - .62, .16), angle:pair.angle, seated:true};
}

function joinGuest(mark, pair, elapsed, layout, angle, customer) {
  const seat = guideSeat(pair);
  const [x,,z] = seat.position;
  const side = Math.sign(x);
  // The guide starts at the stage end of the row. Pass the short edge of the
  // table and approach the free cushion from the aisle in front of the sofa.
  const end = pair.guest[1] - 2.14;
  const route = layout.hall
    ? [mark, [side * 1.8, 0, end], [side * 4.31, 0, end], [side * 4.31, 0, z], [x, 0, z]]
    : routeToSeat(mark, seat, layout, pair);
  if (layout.hall) seat.angle = turnTo(pair.angle, Math.PI, .4);
  const pose = settle(route, seat, elapsed / guideSeatMs);
  if (elapsed < 260) pose.angle = turnTo(angle, pose.angle, elapsed / 260);
  if (!layout.hall || !customer) return pose;

  const age = elapsed - guideSeatMs;
  const turn = smooth((age + 1200) / 1200);
  customer.position = mix(customer.position, sofaPoint(pair, .1, .21), turn);
  customer.angle = turnTo(pair.angle, 0, .3 * turn);
  customer.legYaw = customer.angle - pair.angle;
  customer.relaxed = true;
  if (pose.seated) {
    customer.chatSide = side;
    customer.chatGesture = 0;
    pose.chatSide = -side;
    pose.chatPitch = -.14;
    pose.relaxed = true;
    pose.legYaw = pose.angle - pair.angle;
    pose.active = age < 3000;
    pose.chatGesture = pose.active ? Math.sin(Math.PI * age / 3000) : 0;
  }
  return pose;
}

// Return to the seated eye as the guest turns along the sofa toward the guide.
function faceGuide(frame, customer, guide, focus) {
  const t = smooth(focus);
  const eye = seatedEye(customer);
  const side = Math.sign(eye[0]);
  const dx = guide.position[0] - eye[0];
  const dz = guide.position[2] - .05 - eye[2];
  const yaw = Math.atan2(dz, -side * dx) * t;
  const distance = frame.choiceFraming.distance * (1 - t) + Math.hypot(dx, dz) * t;
  frame.eye = mix(frame.eye, eye, t);
  frame.target = [frame.eye[0] - side * distance * Math.cos(yaw),
    frame.target[1] * (1 - t) + (guide.position[1] + 1.14) * t,
    frame.eye[2] + distance * Math.sin(yaw)];
  frame.guideView = t;
}

// A personal visit borrows the recommendation seat and never adds a second
// hostess to a shared performance. Release the camera even without a reply.
function visitGuest(frame, self, pair, elapsed, layout, framing, ready, live) {
  const customer = frame.people.find(p => p.id === 'member-' + self.memberId);
  const mark = [Math.sign(pair.guest[0]) * .9, 0, pair.guest[1] - 1.3];
  // If both cushions are occupied the concierge stays across the table.
  if (self.companionId && live && customer) {
    const destination = [Math.sign(pair.guest[0])*1.78,0,pair.guest[1]+.37];
    const pose = walk([mark,destination],elapsed/hostessApproachMs);
    const facing = Math.atan2(destination[0]-customer.position[0],customer.position[2]-destination[2]);
    pose.angle = turnTo(pose.angle,facing,(elapsed-hostessApproachMs+500)/500);
    pose.active = !pose.walking && live.talking;
    frame.people.push(actor('hostess','hostess',pose));
    if (ready) {
      frame.pairView = true;
      frame.presentationSeat = pair.guest;
      frame.cameraSegment += '/hostess-call';
      frame.eye = mix(seatedEye(customer),raised(pose.position,1.53),.36);
      frame.target = raised(pose.position,1.46);
      frame.guideView = 1;
    }
    return;
  }
  const guide = joinGuest(mark, pair, elapsed, layout, pair.angle, customer);
  if (live && guide.seated) {
    guide.active = live.talking;
    guide.chatGesture = live.talking ? .55+.35*Math.sin(elapsed/470) : 0;
  }
  frame.people.push(actor('hostess', 'hostess', guide));
  if (!ready || !customer || (!live && elapsed >= guideSeatMs + 9000)) return;
  frame.cameraSegment += '/cast-visit';
  frame.presentationSeat = pair.guest;
  frame.choiceFraming = framing;
  frame.pairView = true;
  frame.eye = seatedEye(customer);
  frame.target = raised(guide.position, guide.seated ? 1.14 : 1.4 - .26 * (guide.sitAmount ?? 0));
  frame.guideView = smooth((elapsed - guideSeatMs + 900) / 900);
}

function exitFrame(f, step, now, layout, focus) {
  const pair = layout.seats[step.slot - 1];
  if (!pair) return;
  const seat = guideSeat(pair);
  const [x,,z] = seat.position;
  const age = now - step.start;
  const stand = smooth(age / 800);
  const from = [x - .45 * Math.sin(pair.angle), 0, z + .45 * Math.cos(pair.angle)];
  // Leave the main room through the moon gate and turn behind its wall,
  // before reaching the billiard table on the far side.
  const route = layout.hall && pair.approach?.length >= 2
    ? [from, ...pair.approach.slice().reverse(), [0,0,pair.approach[0][2]],
        [0,0,14], layout.threshold, [1.46,0,16.66], [5.2,0,16.78]]
    : [...routeToSeat(layout.threshold, seat, layout, pair).reverse().slice(1), layout.entrance];
  const progress = (age - 800) / (step.end - step.start - 800);
  const pos = walk(route, progress);
  const length = pathLength(route);
  const before = samplePath(route, Math.max(0, progress*length - .28)).position;
  const ahead = samplePath(route, Math.min(length, Math.max(0, progress*length) + .28)).position;
  pos.angle = Math.atan2(before[0]-ahead[0], ahead[2]-before[2]);
  const pose = age < 800 ? {
    ...seat, position:mix(seat.position, from, stand), sitAmount:1-stand,
    angle:turnTo(pair.angle, pos.angle, stand)
  } : pos;
  f.people.push(actor('hostess','hostess',pose));
  if (!focus) return;
  f.cameraSegment += '/exit/' + step.id;
  f.door = smooth((age - 500) / 800);
  f.presentationSeat = pair.guest;
  f.exitView = true;
  const [px,,pz] = pose.position;
  const side = Math.sign(x);
  const near = [px - Math.sin(pair.angle)*2.6, 1.66, pz + Math.cos(pair.angle)*2.6];
  const follow = layout.hall ? [px*.48*(1-smooth((pz-12)/3)), 2.12, Math.min(10.85, pz - 3.05)] : [0,2.1,1.8];
  f.eye = mix(near, follow, smooth((age - 750) / 2300));
  f.target = [px - side * .22 * (1 - stand), 1.13, pz];
}

function sofaFrame(f, step, now, layout, cast, snapshot, pairFor, canFocus) {
  if (step.phase === 'exit') exitFrame(f, step, now, layout, canFocus('hostess'));
  for (const member of snapshot.members) {
    const companion = cast.get(member.companionId);
    const customer = f.people.find(p => p.id === 'member-' + member.memberId);
    if (!customer || !companion?.seated || member.chosenAt > snapshot.sofa.startsAt) continue;
    const pair = pairFor(member);
    const span = Math.hypot(pair.companion[0] - pair.guest[0], pair.companion[1] - pair.guest[1]);
    const gap = Math.min(.60, span);
    const shift = (span - gap) / 2;
    customer.position = sofaPoint(pair, shift, .21);
    companion.position = sofaPoint(pair, shift + gap, companion.id === 'beibei' ? .16 : .24);
    if (layout.hall && companion.id !== 'beibei') companion.position[1] += .09;
    const angle = Math.atan2(customer.position[0]-companion.position[0], companion.position[2]-customer.position[2]);
    customer.angle = turnTo(pair.angle, angle, .32);
    customer.legYaw = customer.angle - pair.angle;
    customer.relaxed = true;
    companion.angle = turnTo(pair.angle, angle + Math.PI, .36);
    if (member.memberId !== snapshot.self.memberId || !step.speaker || !canFocus(companion.id) || !canFocus(customer.id)) continue;
    const elapsed = now - step.start;
    customer.active = step.phase === 'voice' ? step.status === 'speaking' : step.phase === 'reply' && elapsed < 900;
    customer.chatGesture = customer.active && elapsed < 900 ? Math.sin(Math.PI * elapsed / 900) : 0;
    companion.active = step.phase === 'voice' ? step.talking : !customer.active && elapsed < 5600;
    companion.chatGesture = companion.active ? .77*Math.sin(elapsed/820)**2 : 0;
    const dx = customer.position[0] - companion.position[0];
    const dz = customer.position[2] - companion.position[2];
    companion.chatSide = Math.sign(dx*Math.cos(companion.angle) + dz*Math.sin(companion.angle));
    customer.chatSide = -companion.chatSide;
    const center = mix(customer.position, companion.position, .5);
    f.target = [center[0], 1.36, center[2]];
    f.eye = [center[0]-1.62*Math.sin(pair.angle), 1.54, center[2]+1.62*Math.cos(pair.angle)];
    f.cameraSegment += '/chat/' + step.id;
    f.presentationSeat = pair.guest;
    f.pairView = true;
  }
}

function visitFrame(f, turn, pair, home, companion, now, layout) {
  if (!companion) return;
  const away = turn.meetAt > turn.startsAt;
  if (away) {
    const seat = guideSeat(pair);
    if (now < turn.meetAt || now >= turn.leaveAt) {
      const returning = now >= turn.leaveAt;
      const duration = turn.meetAt - turn.startsAt;
      const progress = (now - (returning ? turn.leaveAt : turn.startsAt)) / duration;
      // Connect the two cushion approaches through the centre aisle.
      const outbound = routeToSeat(layout.entryAisle, companion, layout, home).slice(1).reverse();
      const inbound = routeToSeat(layout.entryAisle, seat, layout, pair).slice(1);
      const route = [...outbound,...inbound];
      if (returning) route.reverse();
      const rise = 460 / duration;
      const departure = [...route].reverse();
      route[0] = seatEdge(departure);
      const pose = progress < rise
        ? leaveForSpot(departure, returning ? seat : companion, progress, duration)
        : settle(route, returning ? companion : seat, (progress - rise) / (1 - rise));
      Object.assign(companion, actor(companion.id,companion.asset,{seated:false,...pose}));
      f.target = raised(pose.position,1.1);
      f.eye = [pose.position[0]*.45,2.18,pose.position[2]+3.5];
      f.cameraSegment += '/visit/' + turn.speaker + '/' + returning;
      return;
    }
    Object.assign(companion,seat);
  }
  toastFrame(f,{...turn,startsAt:turn.meetAt,endsAt:turn.leaveAt},pair,companion,now,away);
}

function toastFrame(f, turn, pair, companion, now, away = false, focus = true) {
  const guest = f.people.find(p => p.id === 'member-' + turn.memberId);
  if (!guest || !companion) return;
  const age = now - turn.startsAt, left = turn.endsAt - now;
  const hostess = turn.speaker === 'hostess';
  const sit = smooth(age / 550);
  const lowerAt = turn.greetingAt == null ? turn.endsAt - 100 : turn.greetingAt + 400;
  const lift = smooth((age - 550) / 900) * smooth((lowerAt - now) / 600);
  const clink = smooth((age - 1350) / 620) * smooth((2600 - age) / 360);
  const sip = smooth((age - 2630) / 800) * smooth((4410 - age) / 520);
  const [x, z] = pair.guest;
  const dx = pair.companion[0] - x, dz = pair.companion[1] - z;
  const span = Math.hypot(dx, dz) || 1;
  const along = [dx / span, 0, dz / span];
  const forward = [-Math.sin(pair.angle), 0, Math.cos(pair.angle)];
  const offset = (point, side, depth) => point.map((v, i) => v + along[i] * side + forward[i] * depth);
  // Make room on the other side of the guest without displacing their companion.
  const gap = hostess || away ? -.62 : .72;
  // Sit at the cushion edge so both shins stay in front of the upholstery.
  guest.position = offset(guest.position, (span - .72) / 2, .21);
  let speaker = companion;
  if (hostess) {
    const seat = guideSeat(pair);
    speaker = actor('hostess', 'hostess', {
      ...seat, position:offset(seat.position, 0, .42 * (1 - sit)), sitAmount:sit
    });
    speaker.position[1] *= sit;
    f.people.push(speaker);
  } else if (!away) {
    speaker.position = offset(companion.position, (.72 - span) / 2, companion.id === 'beibei' ? .16 : 0);
  }
  const face = .36 * smooth(age / 810) * smooth(left / 580);
  const toward = Math.atan2(-along[0] * gap, along[2] * gap);
  guest.angle = turnTo(pair.angle, toward, face);
  guest.legYaw = guest.angle - pair.angle;
  speaker.angle = turnTo(pair.angle, toward + Math.PI, face);
  speaker.active = turn.greetingAt == null ? age > 450 && age < 2880 : now >= turn.greetingAt && left > 450;
  const center = mix(guest.position, speaker.position, .5);
  const contact = offset(center, 0, .335);
  contact[1] = 1.42;
  if (turn.activity && turn.activity !== '敬酒') {
    speaker.active = left > 350;
    if (turn.activity === '打招呼') speaker.bow = .32 * smooth(age / 440) * smooth((1450 - age) / 500);
  } else for (const person of [guest, speaker]) {
    person.toastLift = lift;
    person.toastClink = clink;
    person.toastSip = sip;
    const side = (person === guest ? -1 : 1) * Math.sign(gap);
    person.toastRim = offset(contact, side * .044, 0);
    person.toastInward = along.map(v => -v * side);
  }
  if (!focus) return;
  f.target = [center[0], 1.31, center[2]];
  f.eye = offset(f.target, 0, 1.87 - .12 * lift);
  f.eye[1] = 1.55;
  f.toastView = true;
  f.presentationSeat = pair.guest;
  f.cameraSegment += '/toast/' + turn.speaker + '/' + turn.memberId;
}

export function sceneFrame(snapshot, now, previousPresentation = null, resolveShowSegment = showPhase,
  layout = defaultLayout, view = '全厅', canFocus = () => true, framing = choiceFraming(1), conversation) {
  const { entrance, threshold, stage, seats, lineup, tableFocus, arrivalRoute } = layout;
  const pairFor = member => seats[member.slot - 1] || seats[0];
  const seat = (member, companion = false) => {
    const pose = seatPose(pairFor(member), companion);
    // The original three sit clips fold the legs closer to the hip than Beibei's.
    if (layout.hall && companion && ['iris', 'luna', 'coco'].includes(member.companionId)) {
      pose.position[0] -= 0.24 * Math.sin(pose.angle);
      pose.position[1] += 0.09;
      pose.position[2] += 0.24 * Math.cos(pose.angle);
    }
    return pose;
  };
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
      t = driving ? (self.guide?.skipped ? 1 : clamp(elapsed / driveMs)) : 0;
    if (driving) {
      f.backstage = [backstage('hostess')];
      f.backstage.push(waiter({offstage:true}));
    }
    const departure = smooth((t - .245) / .68);
    const x = -33 + (33 + dropOff.x) * departure;
    const follow = smooth((t - .12) / .52);
    const approach = smooth((t - .71) / .29);
    // Point along the tangent of the lane as the driver pulls in.
    const yaw = Math.atan2(laneZ(departure - .001) - laneZ(departure + .001), (33 + dropOff.x) * .002);
    f.taxi = departure === 1 ? { ...dropOff, wide: 1 - approach }
      : { x, z: laneZ(departure), yaw, door: 1 - smooth((t - .125) / .12), wide: 1 - approach };
    // Blend in car space so the dolly never races ahead to a fixed storefront.
    const track = (from, side, end) => {
      if (t === 1) return [...end];
      const pose = mix(mix(from, side, follow), [end[0] - dropOff.x, end[1], end[2]], approach);
      pose[0] += x;
      return pose;
    };
    f.eye = track([2.85, -1.42, 24.02], [-1.65, -1.32, 25.34], stopEye);
    f.target = track([0, -1.79, 18.98], [.72, -1.14, 17.4], stopTarget);
    if (t < .16) {
      // Step behind the open leaf and lower into the back seat before it closes.
      const board = smooth((t - .065) / .095);
      const step = mix([x - .13, -3.2, 20.5], [x - .39, -3.2, 20.03], t / .08);
      f.people.push(guest(self, {
        position: mix(step, [x - .72, -3.2, 19.16], board),
        angle: Math.PI + board * Math.PI / 2,
        walking: driving && t < .08,
        sitAmount: board
      }));
    }
    if (driving && t >= .16 && self.avatarId)
      f.backstage.push(guest(self, {offstage:true, retainOnly:true}));
    return f;
  }
  if (journey === 'arrival') {
    // Only companions already seated in this room will be needed after the walk.
    f.backstage = members.filter(m => m.journey === 'seated' && m.companionId)
      .map(m => backstage(m.companionId));
    f.backstage.push(waiter({offstage:true}));
  }
  if (journey === 'arrival' && layout.hall) return enterHall(f, self, seat(self), pairFor(self), layout, elapsed);
  if (journey === 'arrival') {
    const t = clamp(elapsed / 9000);
    const descent = [arrivalRoute[2], arrivalRoute[1], arrivalRoute[0]];
    const seatTarget = seat(self);
    const route = [...arrivalRoute, ...routeToSeat(arrivalRoute[arrivalRoute.length - 1], seatTarget, layout, pairFor(self)).slice(1)];
    const guideT = (t - 0.28) / 0.72;
    const guideRoute = [...arrivalRoute, [1.9, 0, -2.15]];
    const guestPath = [[0, -3.2, 13.65], ...route];
    const distance = pathLength(guestPath) * clamp(guideT / 0.88);
    const leader =
      t < 0.19 ? walk(descent, t / 0.19)
        : t < 0.28 ? { position: arrivalRoute[0], angle: 0, active: true }
        : walk(guideRoute, distance / pathLength(guideRoute));
    const crossing = [[-2.95,-3.2,17.23],[-.37,-3.2,15.36],guestPath[0]];
    const player = elapsed < 1820 ? {
      ...walk(crossing, elapsed / 1820),
      sitAmount: 1 - smooth(elapsed / 330)
    } :
      t < .28 ? { position: guestPath[0], angle: Math.PI } : settle(guestPath, seatTarget, guideT);
    if (elapsed < 3800) f.parkedTaxi = dropOff;
    f.people.push(actor('hostess', 'hostess', leader), guest(self, player));
    f.frontDoor = smooth((elapsed - 240) / 650);
    f.door = clamp((distance - 20) / 2);
    const greetingEye = [1.89, -1.54, 14.04];
    if (t < 0.28) {
      // Enter between the sliding leaves before arcing right to frame the greeting.
      const enter = smooth(elapsed / 1590);
      const turn = smooth((elapsed - 1360) / 590);
      f.eye = mix(mix(stopEye, [.38,-1.54,14.04], enter), greetingEye, turn);
      const reception = mix(stopTarget, [-.86,-1.52,8.95], smooth(elapsed / 1230));
      f.target = mix(reception, raised(leader.position, 1.25), smooth((elapsed - 1040) / 940));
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
    // The fallback room's original marks only span three performers.
    if (!layout.hall && count > 4) {
      const center = mix(lineup[0], lineup.at(-1), .5);
      center[0] += (i - (count - 1) / 2) * fallbackSpacing;
      return center;
    }
    const t = i * (lineup.length - 1) / (count - 1);
    return mix(lineup[Math.floor(t)], lineup[Math.ceil(t)], t % 1);
  };
  const cast = new Map();
  const invitation = presentation || previousPresentation;
  const owner = invitation && members.find(m => m.memberId === invitation.ownerId && m.journey === 'seated');
  const ownerSeat = owner && seats[owner.slot - 1];
  const group = layout.hall && ownerSeat && sofaPresentation(ownerSeat, invitation.candidates.length, invitation.greeting);
  const cue = group && owner.memberId === self.memberId && conversation?.advice?.batchId === invitation.id
    ? conversation.advice : null;
  function candidateMark(i, time, motion) {
    const position = group.candidate(i, choiceProgress(invitation, time));
    if (motion.id === invitation.candidates[i] && motion.amount > 0) {
      // Step toward the lens so even the outermost candidate stays in frame.
      const stride = .36 * smooth(motion.amount);
      position[0] += Math.sign(position[0]) * stride;
      position[2] += (ownerSeat.guest[1] - position[2]) * stride / framing.distance;
    }
    return position;
  }
  for (const m of members.filter((m) => m.journey === 'seated' || (!seg && m.memberId === self.memberId))) {
    f.people.push(guest(m, seat(m)));
    if (m.companionId) {
      const id = m.companionId,
        target = seat(m, true);
      const index = invitation?.candidates.indexOf(id);
      const start = group && index >= 0
        ? candidateMark(index, m.chosenAt ?? now, adviceMotion(cue, m.chosenAt ?? now))
        : index >= 0
          ? lineupPoint(index, invitation.candidates.length)
          : lineupPoint(Math.max(0, ids.indexOf(id)), ids.length);
      const route = routeToSeat(start, target, layout, pairFor(m));
      cast.set(id, actor(id, id, settle(route, target, (now - (m.chosenAt ?? 0)) / 3000, 3000)));
    }
  }
  if (placed && now >= placed.startsAt) {
    f.tray = layout.tray ?? [1.16, .83, .55];
    f.trayAngle = Math.PI / 2;
    const service = tableService(placed, now);
    if (service && !canFocus('waiter')) {
      if (service.after < 0) f.tray = null;
    } else if (service) {
      const first = members.filter(m => m.journey === 'seated')
        .sort((a,b) => a.journeyAt - b.journeyAt || a.slot - b.slot)[0] ?? self;
      serveTable(f, layout, seat(first).position, service, waiter);
    }
  }
  if (snapshot.preparation) {
    f.backstage = ['hostess', ...snapshot.preparation.candidates].map(backstage);
  }
  let batch = now >= presentation?.expiresAt ? null : presentation, lineupTime = now,
    retreat = 0;
  if (!batch && !snapshot.preparation && invitation) {
    const chosen = owner?.chosenAt >= invitation.startsAt && invitation.candidates.includes(owner.companionId);
    const end = chosen ? owner.chosenAt : invitation.expiresAt;
    if (now >= end && now < end + 2300) {
      batch = invitation;
      lineupTime = end;
      retreat = (now - end) / 2300;
    }
  }
  // Never reassign a departed guest's row to the viewer during a late snapshot.
  if (batch?.ownerId && !ownerSeat) batch = null;
  if (batch && !seg) {
    const line = presentation && batch.lines?.find((l) => now >= l.startsAt && now < l.endsAt);
    const greeting = activeGreeting(batch, now);
    const age = greeting ? now - greeting.startsAt : 0;
    const bow = greeting ? .32 * smooth((age - 120) / 440) * smooth((1350 - age) / 500) : 0;
    const wideRow = batch.candidates.length > 4;
    const faceGuest = group ? group.face : p => ownerSeat
      ? Math.atan2(p[0] - ownerSeat.guest[0], ownerSeat.guest[1] - p[2]) : 0;
    // Keep the shoulders parallel across a wide row. The guide still turns toward the guest.
    const rowAngle = group ? -Math.sign(ownerSeat.guest[0]) * Math.PI / 2 : 0;
    const face = (p, index) => wideRow && index > 0 ? rowAngle : faceGuest(p);
    // Keep facing the sofa as the row steps back together. Depart from the
    // actual mark at selection time, including a tap during the transition.
    const step = group ? choiceProgress(batch, lineupTime) : 0;
    const hostess = group ? group.hostess() : wideRow && !layout.hall ? lineupPoint(-1, batch.candidates.length)
      : [batch.greeting ? -2.35 : 2.35, 0, -2.28];
    const motion = adviceMotion(cue, lineupTime);
    const marks = [hostess, ...batch.candidates.map((_, i) =>
      group ? candidateMark(i, lineupTime, motion) : lineupPoint(i, batch.candidates.length))];
    const entering = batch.greeting && now < batch.greeting.startsAt;
    const queue = entering && procession(layout, batch, now, marks, face);
    const enterMs = Math.max(400, (batch.lines?.[0]?.startsAt ?? batch.startsAt + 2100) - batch.startsAt);
    function poseAt(i) {
      if (queue) return queue[i];
      const position = marks[i];
      if (retreat) return walk(entry(position).reverse(), retreat);
      if (motion.walking && batch.candidates[i-1] === motion.id) {
        return {position, angle:face(position,i), walking:true, walkPhase:motion.amount};
      }
      if (step > 0 && step < 1) return {position, angle:face(position,i), walking:true, backStep:step};
      // Presentations already in progress before the upgrade have no greeting.
      if (!batch.greeting && now < batch.startsAt + enterMs) {
        const delay = Math.max(0, i - 1) * 135;
        const pose = walk(entry(position), (now - batch.startsAt - delay) / Math.max(200, enterMs - delay));
        return pose.walking ? pose : {...pose, angle:face(pose.position,i)};
      }
      return {position, angle:face(position,i), walking:false};
    }
    const customer = owner && f.people.find(p => p.id === 'member-' + owner.memberId);
    const guide = ownerSeat && Number.isFinite(batch.readyAt) && lineupTime >= batch.readyAt
      ? joinGuest(hostess, ownerSeat, now - batch.readyAt, layout, faceGuest(hostess), customer)
      : poseAt(0);
    if (cue && guide.seated) {
      guide.active = now >= cue.start && now < Math.min(cue.until, cue.start + (cue.id ? 7500 : 3000));
      guide.chatGesture = guide.active ? Math.sin(Math.PI * Math.min(1, (now - cue.start) / 3000)) : 0;
    }
    if (entering) {
      const until = batch.greeting.startsAt - now;
      guide.usher = smooth((900 - until) / 350) * smooth(until / 400);
    }
    f.people.push(actor('hostess', 'hostess', guide));
    batch.candidates.forEach((id, i) => {
      if (cast.has(id)) return;
      const pose = poseAt(i+1);
      cast.set(id, actor(id, id, { ...pose, active: !!greeting || line?.companionId === id,
        ...(greeting && {bow, actionTime:age / 1000}) }));
    });
    f.cameraSegment = snapshot.roomId + '/presentation/' + batch.id;
    if (ownerSeat && owner.memberId !== self.memberId) {
      // Keep the viewer's seated eye. Only turn towards the moving row.
      f.presentationSeat = pairFor(self).guest;
      const first = queue ? queue[1].position : marks[1];
      const last = queue ? queue.at(-1).position : marks.at(-1);
      f.target = raised(mix(first, last, .5), 1.25);
      f.observedRow = f.target;
      if (group && wideRow) {
        const distance = Math.hypot(f.eye[0] - f.target[0], f.eye[2] - f.target[2]);
        const span = (marks.at(-1)[2] - marks[1][2]) / 2 + .48;
        f.choiceFraming = {...framing, introWidth: span / distance};
      }
    } else if (group) {
      f.presentationSeat = ownerSeat.guest;
      const [seatX, centerZ] = f.presentationSeat;
      const side = Math.sign(seatX);
      f.target = group.center;
      // Leave shoulder room at both edges when the full line turns to the sofa.
      if (batch.greeting && batch.candidates.length === 4) f.eye[0] += side * .44;
      f.choiceView = step;
      if (wideRow) {
        const introWidth = group.halfWidth(0) / Math.abs(f.eye[0] - group.center[0]);
        framing = {...framing, introWidth, halfWidth: group.halfWidth(1)};
      }
      if (wideRow || f.choiceView > 0) f.choiceFraming = framing;
      if (f.choiceView > 0) {
        // Frame the final standing marks, keeping the table below the shoes.
        const rowX = group.candidate(0, 1)[0];
        const front = rowX + side * framing.distance;
        f.eye = mix(f.eye, [front, framing.eyeHeight, centerZ], f.choiceView);
        f.target = mix(group.center, [rowX, framing.height, centerZ], f.choiceView);
        if (cue && guide.seated) {
          f.target[1] -= framing.stepDrop * smooth(motion.amount);
          const focus = adviceMotion(cue, now).focus;
          if (customer && focus > 0) {
            f.cameraSegment += now < cue.until ? '/guide' : '/return';
            faceGuide(f, customer, guide, focus);
          }
        }
      } else if (queue) {
        const center = mix(guide.position, queue[queue.length-1].position, .5);
        const settle = smooth((3300 - (batch.greeting.startsAt - now)) / 2700);
        f.lineupAmount = settle;
        f.eye = mix([side * 2.12, 1.65, center[2] - 4.6], f.eye, settle);
        f.target = mix(raised(center, 1.03), f.target, settle);
      } else if (!batch.greeting) {
        const arrival = clamp((now - batch.startsAt) / enterMs);
        f.target = mix(raised(guide.position, 1.25), f.target, arrival * arrival);
      }
    } else if (wideRow && ownerSeat) {
      f.presentationSeat = ownerSeat.guest;
      f.eye = [0, 1.64, 2.62];
      f.target = raised(mix(marks[1], marks.at(-1), .5), 1.1);
      const halfWidth = wideHalfWidth(batch.candidates.length, fallbackSpacing, true);
      f.choiceFraming = {...framing, introWidth: halfWidth / (f.eye[2] - f.target[2])};
    } else {
      const speaker = line && canFocus(line.companionId) && cast.get(line.companionId);
      f.eye = [0, 1.64, 2.62];
      f.target = speaker ? raised(speaker.position, 1.22) : [0.2, 1.15, -1.45];
      if (queue) f.target = mix(raised(guide.position, 1.2), f.target, smooth((now - batch.startsAt) / enterMs));
    }
    f.door = 1;
  }
  // Retain the original sofa poses, including the actual guest model for a duet.
  const partner = snapshot.show?.partnerId && members.find(m => m.memberId === snapshot.show.partnerId);
  const solo = Boolean((snapshot.show?.solo || partner) && snapshot.sofa);
  if (solo) sofaFrame(f, {phase:'idle'}, now, layout, cast, snapshot, pairFor, canFocus);
  if (seg && canFocus(seg.companionId)) {
    const id = seg.companionId, target = solo ? cast.get(id) : seat(performerOwner, true);
    const { hasConsole, phase, progress } = seg;
    const pairDance = partner && phase==='dance' ? duetPose(stage,seg,(acts[id] ?? acts.luna).style) : null;
    const spot = layout.consolePerformer;
    // Keep the two dancers in separate lanes until the turn around their table.
    const mark = partner ? [stage[0]-duetLane, stage[1], stage[2]] : stage;
    // Use one world-space heading for every viewer, including late joiners.
    // Older shows have no facing slot, so face the performer's own guest.
    const [guestX, guestZ] = (seats[snapshot.show.facingSlot - 1] ?? pairFor(performerOwner)).guest;
    const audience = layout.hall && !partner ? Math.atan2(mark[0]-guestX, guestZ-mark[2]) : 0;
    const facing = partner ? -Math.PI/2 : audience;
    const stageExit = routeToSeat(mark, target, layout, pairFor(performerOwner), mark[0]);
    const aisle = layout.consoleAisle;
    const consoleExit = hasConsole ? [spot, ...routeToSeat(aisle, target, layout, pairFor(performerOwner))] : null;
    let pose;
    if (phase === 'approach-console') {
      pose = leaveForSpot(consoleExit, target, progress, seg.kioskAt - seg.startsAt);
    } else if (phase === 'exit-stage' || phase === 'exit-console') {
      pose = settle(phase === 'exit-stage' ? stageExit : consoleExit, target, progress, seg.endsAt-seg.returnAt);
    } else if (phase === 'select-song') {
      pose = {
        position: spot, walking: false, selectingSong: true,
        angle: Math.atan2(spot[0] - layout.consoleScreen[0], layout.consoleScreen[2] - spot[2])
      };
      f.songSelection = { title: seg.title, artist: seg.artist };
    } else if (phase === 'walk-to-stage') {
      pose = hasConsole ? walk([spot, aisle, mark], progress)
        : leaveForSpot(stageExit, target, progress, seg.stageAt - seg.startsAt);
    } else if (phase === 'wait-for-playback') {
      pose = { position: mark, walking: false, angle: facing };
    } else {
      const beat = seg.danceElapsedMs * seg.bpm / 60000 * Math.PI * 2;
      const act = acts[id] ?? acts.luna;
      const step = Math.sin(beat / 2);
      // A transfer stays within the stance. Give the legs the local displacement
      // so the support foot can counter the travel of the body.
      const lateral = step * act.step * (layout.hall ? .44 : 1), forward = Math.cos(beat / 2) * (layout.hall ? .045 : .09);
      pose = pairDance?.companion ?? {
        position: [mark[0] + lateral*Math.cos(audience) - forward*Math.sin(audience), mark[1],
          mark[2] + lateral*Math.sin(audience) + forward*Math.cos(audience)],
        angle: facing + step * act.turn * (layout.hall ? .45 : 1),
        choreo: { style: act.style, lean: act.lean, beat,
          sideTravel:lateral, reach:forward }, actionTime: seg.danceElapsedMs / 1000
      };
      f.dance = { id, beat, ...(pairDance && {duetMix:pairDance.close}), style: act.style, light: act.light, lightScale: act.lightScale ?? 1,
        palette: act.palette, title: seg.title, artist: seg.artist };
    }
    if (partner) {
      const index = f.people.findIndex(p => p.id === 'member-'+partner.memberId);
      if (index >= 0) {
        const seated = f.people[index];
        const spot = [stage[0]+duetLane,stage[1],stage[2]];
        const path = routeToSeat(spot,seated,layout,pairFor(partner),spot[0]);
        const travel = seg.kioskAt - seg.startsAt;
        let pose;
        if (phase === 'approach-console') {
          pose = leaveForSpot(path,seated,progress,travel);
        } else if (phase === 'exit-stage' || phase === 'exit-console') {
          pose = settle(path,seated,progress,seg.endsAt-seg.returnAt);
        } else if (pairDance) {
          pose = pairDance.guest;
        } else pose = {position:spot,angle:Math.PI/2};
        f.people[index] = guest(partner,pose);
      }
    }
    if (id === 'beibei' && !partner && phase === 'dance') {
      pose.dressMotion = dressCue(seg);
      const owner = f.people.find(p => p.id === 'member-'+performerOwner.memberId);
      if (pose.dressMotion && owner) pose.dressMotion.ownerId=owner.id;
      if (pose.dressMotion?.fall>0 && owner) {
        const toss = pose.dressMotion.toss = stageDressToss(stage,owner,pose.dressMotion.fall);
        // Resolve a half-turn from the fixed seat axis so the sway cannot
        // flip the turn direction when opposite seats are involved.
        pose.angle = turnTo(facing,toss.angle,toss.turn)+(pose.angle-facing)*(1-toss.turn);
      }
    }
    cast.set(id, actor(id, id, pose));
    const close = Number.isFinite(seg.stageAt)
      ? clamp((now - seg.stageAt + 550) / 850) * clamp((seg.endsAt - now) / 800) : 0;
    if (seg.announcing && !solo) {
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
      // Follow the approach, then hold the aisle center still during the dance.
      f.eye = [0, 2.18 + .38 * close, Math.min(13.8, pose.position[2] + 4.1)];
    }
    f.target = raised(pose.position, 1.02);
    if ((layout.hall || partner) && ['dance','wait-for-playback'].includes(phase)) {
      f.target = raised(stage,1.03);
      // At the standard 1.08 rad FOV, keep 2.1 m on either side for outstretched arms.
      const duetDistance = layout.hall ? Math.min(9.5, Math.max(4.85, 3.5 / (framing.visibleAspect || 1))) : 4.85;
      // In portrait, keep the full arm span until both dancers have
      // finished reaching out. Widen again before the release.
      const proximity = pairDance?.close ?? 0;
      const zoom = framing.visibleAspect < .75 ? smooth((proximity-.58)/.42) : proximity;
      const span = 1.42 + .42*(pairDance?.open ?? 0);
      const nearDistance = Math.min(5.6,Math.max(2.18,span/(framing.visibleAspect || 1)));
      const distance = partner ? duetDistance+(nearDistance-duetDistance)*zoom : 3.65;
      f.eye = [stage[0]-Math.sin(audience)*distance,stage[1]+1.72-.42*zoom,stage[2]+Math.cos(audience)*distance];
    }
    if (hasConsole) {
      const travel = layout.hall ? clamp((-pose.position[2] - 6) / 2.36) : 1;
      const focus = travel * (phase === 'approach-console' ? progress : phase === 'select-song' ? 1 :
        phase === 'walk-to-stage' || phase === 'exit-console' ? 1 - progress : 0);
      f.eye = mix(f.eye, layout.hall ? [-2.74, 1.72, -7.93] : [-2.25, 1.73, -1.35], focus);
      f.target = mix(f.target, [pose.position[0] - 0.12, pose.position[1] + 1.24, pose.position[2] - 0.23], focus);
    }
    const shot=pose.dressMotion?.toss?.shot;
    if (shot && canFocus(pose.dressMotion.toss.ownerId)) {
      f.eye=shot.eye;
      f.target=shot.target;
    }
    f.theme = 'indigo';
    f.door = 1;
  }
  const turn = activeToast(snapshot.toast, now);
  const watchingWelcome = self.welcome && snapshot.toast && !snapshot.toast.turns[0]?.activity;
  const recipient = turn && members.find(m => m.memberId === turn.memberId && (turn.activity || m.companionId));
  if (recipient && canFocus(turn.speaker) && canFocus('member-' + turn.memberId)) {
    if (turn.activity) {
      const owner = members.find(m => m.companionId === turn.speaker);
      if (owner) visitFrame(f,turn,pairFor(recipient),pairFor(owner),cast.get(turn.speaker),now,layout);
    } else toastFrame(f, turn, pairFor(recipient), cast.get(recipient.companionId), now, false, !watchingWelcome);
    if (f.people.some(person => person.toastClink === 1))
      f.clinkId = snapshot.toast.id + '/' + turn.speaker + '/' + turn.memberId;
  } else if (recipient && turn.speaker === 'hostess') {
    f.backstage = [backstage('hostess')];
  }
  // The guide stays on her last cushion while the companions take their turns.
  if (turn && turn.speaker !== 'hostess') {
    const last = snapshot.toast.turns.findLast(t => t.speaker === 'hostess');
    const host = last && members.find(m => m.memberId === last.memberId);
    if (host) f.people.push(actor('hostess', 'hostess', guideSeat(pairFor(host))));
  }
  const round = snapshot.dice;
  const game = snapshot.party?.round;
  const playingDice =
    round &&
    (['rolling', 'bidding'].includes(round.phase) ||
      (round.phase === 'result' && round.endedAt >= (game?.since ?? 0) && now < round.endedAt + 2000));
  if (playingDice && !game?.deadline && !batch && !turn && !seg) {
    faceGameHost(f,round.players,cast);
    const bots = round.bots ?? [round.bot];
    const focus = bots.includes(round.event?.actor) ? round.event.actor : bots[0];
    const companion = cast.get(focus);
    if (companion?.seated && canFocus(focus)) {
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
  const playingParty = game && !batch && !turn && !seg && !playingDice &&
    (game.deadline || (game.phase === 'result' && game.since >= (round?.endedAt ?? 0) && now < game.since + 4000));
  if (playingParty) {
    faceGameHost(f,game.players,cast);
    partyFrame(f, game, cast, now, canFocus);
  }
  const hostess = conversation?.live?.hostess && conversation.live;
  const sofa = !hostess && !batch && (!turn || watchingWelcome) && !seg && !playingParty && !playingDice && sofaStep(snapshot, now, conversation);
  if (sofa) sofaFrame(f, sofa, now, layout, cast, snapshot, pairFor, canFocus);
  if (sofa && !turn && self.welcome && snapshot.sofa && self.welcome.id !== snapshot.sofa.id) {
    const {startsAt:start,slot} = snapshot.sofa;
    const end = start + exitDuration(slot);
    if (now >= start && now < end) exitFrame(f,{start,end,slot},now,layout,false);
  }
  const visit = conversation?.castVisit ?? (hostess && conversation.hostessVisit);
  if (layout.hall && visit && self.castOffer?.startsAt === visit.offerAt && !batch && !snapshot.preparation &&
      !turn && !seg && !playingParty && !playingDice && sofa?.phase !== 'exit') {
    visitGuest(f, self, pairFor(self), now - visit.start, layout, framing, canFocus('hostess'),hostess);
  }
  const idle = !f.exitView && !f.pairView && (!turn || watchingWelcome) && !playingParty && !batch && !seg && !playingDice &&
    (!placed || now >= placed.endsAt);
  if (layout.hall && idle) {
    f.viewable = true;
    const preset = hallViews[view];
    if (preset) {
      f.eye = preset.eye;
      f.target = preset.target;
      f.cameraSegment += '/' + view;
    }
  }
  if (layout.hall && f.cup && !playingParty) f.target = raised(f.cup, .17);
  f.people.push(...cast.values());
  if (!f.backstage && !f.people.some(p => p.id === 'hostess')) {
    // Reuse the guide after arrival and between songs. Empty rooms need no new download.
    f.backstage = [{...backstage('hostess'), retainOnly: !cast.size && !snapshot.show && !self.castOffer}];
  }
  if (snapshot.beerCases?.length && placed && now >= placed.endsAt) {
    const focus = idle && !sofa && !snapshot.preparation && view === '全厅';
    deliverBeer(f, layout, snapshot.beerCases, now, focus ? self.slot : null, waiter, seatedEye(seat(self)), canFocus('waiter'));
  }
  // Keep the same dressed instance between rounds, including late arrivals.
  if (placed && !f.people.some(p => p.id === 'waiter')) {
    (f.backstage ??= []).push(waiter({offstage:true}));
  }
  return clearLocalHead(f, watchingWelcome ? self.memberId : recipient?.memberId ?? self.memberId);
}
