import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneFrame } from '../v2/scene-frame.js';
import { buildRoom } from '../src/world.js';

const members = ['luna', 'iris', 'coco'].map((companionId, i) => ({
  memberId: 'guest-' + i,
  journey: 'seated',
  slot: i + 1,
  companionId,
  chosenAt: 1000,
  avatarId: ['suit', 'casual', 'street'][i]
}));
const room = { roomId: 'room-a', members, self: { memberId: 'guest-0', journey: 'seated' } };
test('each client sits at their assigned sofa and sees all other guests and companions', () => {
  const seats = [[-3.65, -0.73], [3.65, -0.73], [-2.03, 3.05]];
  for (const [i, self] of members.entries()) {
    const frame = sceneFrame({ ...room, self }, 6000);
    const [x, z] = seats[i];
    assert.ok(Math.hypot(frame.eye[0] - x, frame.eye[2] - z) < 0.6);
    assert.ok(frame.eye[1] > 1.3 && frame.eye[1] < 1.8);
    assert.equal(frame.photoMode, false);
    assert.equal(new Set(frame.people.map((p) => JSON.stringify(p.position))).size, 5);
    assert.deepEqual(frame.people.filter((p) => p.id.startsWith('member-')).map((p) => p.asset),
      members.filter((m) => m !== self).map((m) => m.avatarId));
    assert.deepEqual(sceneFrame({ ...room, self, members: [self] }, 6000).eye, frame.eye);
    const serving = sceneFrame({ ...room, self, table: { startsAt: 4000, placedAt: 7000, endsAt: 9000 } }, 6000);
    assert.deepEqual(serving.eye, frame.eye);
  }
});
test('arrival follows the corridor and settles continuously into each seated camera', () => {
  for (const self of members) {
    const entry = { ...room, self: { ...self, journey: 'arrival', journeyAt: 0 } };
    let last = sceneFrame(entry, 0);
    assert.ok(last.people.some((p) => p.id === 'member-' + self.memberId));
    for (let t = 25; t <= 9000; t += 25) {
      const next = sceneFrame(entry, t);
      assert.ok(Math.hypot(...next.eye.map((n, i) => n - last.eye[i])) < 0.3, 'camera jumped at ' + t);
      assert.equal(next.photoMode, false);
      last = next;
    }
    const seated = sceneFrame({ ...room, self }, 9000);
    assert.deepEqual(last.eye, seated.eye);
    assert.deepEqual(last.target, seated.target);
    assert.ok(!last.people.some((p) => p.id === 'member-' + self.memberId));
  }
});
test('camera segments track room and story identities across snapshots', () => {
  const at = (s, t = 1000) => sceneFrame({ ...room, ...s }, t).cameraSegment;
  const seated = at({});
  assert.equal(typeof seated, 'string');
  assert.equal(seated, at({ revision: 99, members: [members[0]], dice: {phase:'rolling', bots:[]} }));
  assert.notEqual(seated, at({ roomId: 'room-b' }));
  const journey = (j) => at({ self: { ...room.self, journey: j } });
  assert.equal(journey('taxi'), journey('driving'));
  assert.equal(new Set([journey('taxi'), journey('arrival'), seated]).size, 3);
  const presentation = { id: 'first', startsAt: 0, expiresAt: 8000, candidates: ['luna', 'iris'],
    lines: [{companionId: 'luna', startsAt: 0, endsAt: 3000}, {companionId: 'iris', startsAt: 3000, endsAt: 6000}] };
  const unpaired = members.map((m) => ({...m, companionId: null}));
  const intro = { ...room, members: unpaired, presentation };
  const first = sceneFrame(intro, 2000), second = sceneFrame(intro, 4000);
  assert.notEqual(first.cameraSegment, seated);
  assert.equal(first.cameraSegment, second.cameraSegment);
  assert.notDeepEqual(first.target, second.target);
  assert.notEqual(first.cameraSegment, at({presentation: {...presentation, id:'second'}}));
  assert.ok(first.people.some((p) => p.id === 'member-guest-0'));
  const segments = ['luna','iris'].map((companionId, i) => ({
    companionId, startsAt: 3000*i, danceAt: 3000*i+500, endsAt: 3000*(i+1), bpm: 120 }));
  const show = {id: 'matinee', segments};
  assert.equal(at({show}, 1500), at({show}, 4500));
  assert.notEqual(at({show}), at({show: {...show, id:'encore'}}));
  assert.notEqual(at({show}), first.cameraSegment);
  assert.notEqual(at({show}), seated);
});
test('companion approaches all three sofa pairs without walking through the coffee table', () => {
  for (let now = 1000; now <= 4000; now += 30) {
    const { people } = sceneFrame(room, now);
    for (const p of people.filter((p) => p.female))
      assert.ok(!(Math.abs(p.position[0]) <= 1.86 && p.position[2] >= -0.49 && p.position[2] <= 1.69));
  }
});
test('serving tray transfers to a single stable tabletop anchor after delivery', () => {
  const service = { ...room, table: { startsAt: 1000, placedAt: 3400, endsAt: 5500 } };
  assert.equal(sceneFrame(service, 500).tray, null);
  assert.notDeepEqual(sceneFrame(service, 2000).tray, sceneFrame(service, 3400).tray);
  const before = sceneFrame(service, 3400),
    after = sceneFrame(service, 8000);
  assert.deepEqual(before.tray, after.tray);
  assert.ok(before.people.some((p) => p.id === 'waiter'));
  assert.ok(!after.people.some((p) => p.id === 'waiter'));
});
test('restored show snapshots select the appropriate choreography and reuse the seated actor', () => {
  for (const [style, member] of members.entries()) {
    const segment = {
      companionId: member.companionId,
      startsAt: 5000,
      danceAt: 7400,
      endsAt: 32600,
      durationMs: 24000,
      bpm: 125
    };
    const show = { ...room, show: { segments: [segment] } };
    const frame = sceneFrame(show, 10400),
      actors = frame.people.filter((p) => p.id === member.companionId);
    assert.equal(actors.length, 1);
    assert.equal(actors[0].choreo.style, style);
    assert.equal(sceneFrame(show, 32800).people.find((p) => p.id === member.companionId).seated, true);
  }
});
test('dice motion follows published bot and committed phase', () => {
  const rolling = sceneFrame({ ...room, dice: { bot: 'iris', phase: 'rolling', deadline: 70000 } }, 10500);
  assert.equal(rolling.people.find((p) => p.id === 'iris').diceMotion, 'shake');
  assert.ok(rolling.cup);
});
test('journey and introductions can resume midway using only server times', () => {
  const base = { ...room, self: { ...room.self, journey: 'driving', journeyAt: 1000 } };
  assert.ok(sceneFrame(base, 4500).taxi.x > sceneFrame(base, 2000).taxi.x);
  const presentation = {
    startsAt: 1000,
    candidates: ['luna', 'iris', 'coco'],
    lines: [{ companionId: 'iris', startsAt: 3600, endsAt: 6300 }]
  };
  const frame = sceneFrame(
    { ...room, members: members.map((m) => ({ ...m, companionId: null })), presentation },
    4000
  );
  assert.equal(frame.people.find((p) => p.id === 'iris').active, true);
  assert.equal(frame.people.find((p) => p.id === 'coco').active, false);
});
test('a late arrival watches the current dance immediately and resumes the personal journey afterwards', () => {
  const during = {
    ...room,
    self: { ...room.self, journey: 'taxi' },
    members: members.map((m, i) => (i === 0 ? { ...m, journey: 'taxi', companionId: null } : m)),
    show: { segments: [{ companionId: 'iris', startsAt: 5000, danceAt: 7400, bpm: 128, endsAt: 32000 }] }
  };
  const watching = sceneFrame(during, 8500);
  assert.equal(watching.taxi, null);
  assert.equal(watching.dance.id, 'iris');
  assert.ok(!watching.people.some((p) => p.id === 'member-guest-0'));
  assert.ok(sceneFrame(during, 32500).taxi);
});
test('a revealed cup clears after two seconds or when another shared activity appears', () => {
  const result = {
    ...room,
    dice: { phase: 'result', bot: 'iris', event: { actor: 'iris', type: 'open' }, endedAt: 7500 }
  };
  assert.ok(sceneFrame(result, 8999).cup);
  assert.ok(sceneFrame({ ...result, show: { startsAt: 12500, segments: [] } }, 8999).cup);
  assert.equal(sceneFrame(result, 9500).cup, null);
  assert.equal(
    sceneFrame({ ...result, presentation: { startsAt: 7600, candidates: [], lines: [] } }, 8000).cup,
    null
  );
});

test('each performer visits the song console, waits, then walks onstage before dancing', () => {
  for (const member of members) {
    const segment = {companionId:member.companionId, startsAt:5000, kioskAt:9200,
      walkAt:null, danceAt:null, endsAt:50000, durationMs:24000, bpm:120, title:'点歌测试'};
    const show = { ...room, show:{id:'set',segments:[segment]} };
    const at = t => {
      const frame = sceneFrame(show, t);
      return [frame, frame.people.find(p => p.id === member.companionId)];
    };
    const [waiting, singer] = at(9500);
    assert.ok(singer.selectingSong);
    assert.equal(waiting.dance, null);
    assert.ok(Math.hypot(singer.position[0] + 4.43, singer.position[2] + 2.85) < 0.9);
    assert.deepEqual(at(29800)[1].position, singer.position);
    assert.equal(at(29800)[1].walking, false);
    assert.equal(at(5000)[1].sitAmount, 1);
    Object.assign(segment, {walkAt:30000, danceAt:33000, returnAt:47800});
    let previous = at(5000)[1];
    for (let t=5040;t<33000;t+=40) {
      const [frame, p] = at(t);
      const [x,,z] = p.position;
      assert.equal(frame.dance, null);
      assert.ok(!(Math.abs(x) < 1.96 && z > -0.58 && z < 1.78), 'coffee table');
      assert.ok(Math.hypot(...p.position.map((v,i)=>v-previous.position[i])) < 0.4, 'route jumped');
      previous = p;
    }
    assert.equal(at(31100)[1].walking, true);
    assert.equal(at(33500)[0].dance.id, member.companionId);
  }
});
test('client media gate can hold the dancer at the terminal or onstage; skipped songs leave from the terminal', () => {
  const segment={companionId:'iris', startsAt:5000, kioskAt:9000, walkAt:10000,
    danceAt:12000, returnAt:20000, endsAt:22400, bpm:120};
  const state={...room, show:{id:'set',segments:[segment]}};
  const frameAt=(now, override) => sceneFrame(state, now, null, (seg,time) => {
    assert.equal(seg, segment);
    assert.equal(time, now);
    return {...seg,...override};
  });
  const actor = f=>f.people.find(p=>p.id==='iris');
  const terminal=frameAt(16000,{walkAt:null,danceAt:null});
  assert.ok(actor(terminal).selectingSong);
  assert.equal(terminal.dance,null);
  const onstage=frameAt(16000,{waitingForPlayback:true});
  assert.equal(onstage.dance,null);
  assert.deepEqual(actor(onstage).position,[0,0,-1.85]);
  const skipped = {skipped:true, walkAt:null, danceAt:null};
  assert.deepEqual(actor(frameAt(20000,skipped)).position,actor(terminal).position);
  assert.equal(actor(frameAt(21000,skipped)).walking,true);
  assert.equal(frameAt(21000,skipped).dance,null);
  assert.ok(actor(frameAt(22399,skipped)).sitAmount>0.99);
});

const fullHouse = Array.from({ length: 10 }, (_, i) => ({
  memberId: 'customer-' + i, slot: i + 1, journey: 'seated', avatarId: ['suit', 'casual', 'street'][i % 3]
}));

test('every guest and adjacent companion seat is unique and supported by a sofa cushion', () => {
  const geometry = buildRoom();
  const tops = [];
  for (let n = 0; n < geometry.length; n += 27) {
    const y = geometry[n + 1];
    if (y < 0.85 || y > 0.92 || geometry[n + 4] < 0.99) continue;
    tops.push([0, 9, 18].map(d => [geometry[n + d], geometry[n + d + 2]]));
  }
  function onCushion([x, , z]) {
    return tops.some(points => {
      const cross = points.map(([a, b], i) => {
        const [c, d] = points[(i + 1) % 3];
        return (x - a) * (d - b) - (z - b) * (c - a);
      });
      if (Math.abs(cross.reduce((sum, n) => sum + n, 0)) < 0.000001) return false;
      return cross.every(n => n > -0.000001) || cross.every(n => n < 0.000001);
    });
  }
  const seats = [];
  for (const customer of fullHouse) {
    const companion = { ...customer, chosenAt: 0, companionId: 'iris' };
    const clients = fullHouse.map(m => m === customer ? companion : m);
    const self = clients.find(m => m.memberId !== customer.memberId);
    const frame = sceneFrame({ members: clients, self }, 10000);
    const guest = frame.people.find(p => p.id === 'member-' + customer.memberId);
    const iris = frame.people.find(p => p.id === 'iris');
    for (const {position} of [guest, iris]) {
      assert.ok(onCushion(position), 'upholstery under seat ' + customer.slot + ': ' + position);
      for (const other of seats)
        assert.ok(Math.hypot(position[0] - other[0], position[2] - other[2]) >= 0.64, 'seat overlap at ' + customer.slot);
      seats.push(position);
    }
    assert.ok(Math.hypot(guest.position[0] - iris.position[0], guest.position[2] - iris.position[2]) < 0.86);
    const seated = sceneFrame({ members: clients, self: customer }, 10000);
    const arrival = sceneFrame({
      members: clients, self: { ...customer, journey: 'arrival', journeyAt: 0 }
    }, 9000);
    assert.deepEqual(arrival.eye, seated.eye);
  }
});

test('a retired or unbound performer in a restored show never enters the room', () => {
  const show = { id: 'archive', segments: [{ companionId: 'coco', startsAt: 0, danceAt: 2500, endsAt: 26000, bpm: 120 }] };
  const guests = fullHouse.map((m, i) => i === 0 ? { ...m, companionId: 'iris' } : m);
  const frame = sceneFrame({ members: guests, self: guests[0], show }, 15000);
  assert.equal(frame.dance, null);
  assert.ok(!frame.people.some(p => p.id === 'coco'));
  assert.deepEqual(frame.eye, sceneFrame({ members: guests, self: guests[0] }, 15000).eye);
});

test('full-house performers use the aisle on their way to the console and back to their own partner', () => {
  for (const member of fullHouse) {
    const partners = new Map(['luna', 'iris', 'coco'].map((id, offset) => {
      const owner = fullHouse[(member.slot - 1 + offset) % fullHouse.length];
      return [owner.memberId, id];
    }));
    const guests = fullHouse.map(m => ({ ...m, companionId: partners.get(m.memberId) ?? null, chosenAt: 0 }));
    const state = { members: guests, self: guests[0], show: { id: 'show', segments: [{
      companionId: 'luna', startsAt: 10000, kioskAt: 14500, walkAt: 16000,
      danceAt: 18000, returnAt: 33000, endsAt: 36000, bpm: 120
    }] } };
    const poseAt = t => sceneFrame(state, t).people.find(p => p.id === 'luna');
    const ownSeat = poseAt(9500);
    for (const t of [10010, 35990]) {
      const frame = sceneFrame(state, t);
      const singer = frame.people.find(p => p.id === 'luna');
      assert.ok(Math.hypot(frame.eye[0] - singer.position[0], frame.eye[2] - singer.position[2]) > 1.5,
        'show camera clipped the actor beside seat ' + member.slot);
    }
    for (let t = 10000; t < 36000; t += 80) {
      const frame = sceneFrame(state, t);
      const p = frame.people.find(person => person.id === 'luna');
      assert.ok(!(Math.abs(p.position[0]) < 1.98 && p.position[2] > -0.58 && p.position[2] < 1.78));
      const fixed = frame.people.filter(other => other.seated && other.id !== p.id);
      for (const other of fixed)
        assert.ok(Math.hypot(p.position[0] - other.position[0], p.position[2] - other.position[2]) > 0.45);
    }
    const [x, , z] = poseAt(35999).position;
    assert.ok(Math.hypot(x - ownSeat.position[0], z - ownSeat.position[2]) < 0.03);
    assert.deepEqual(poseAt(36000).position, ownSeat.position);
    assert.ok(poseAt(35999).sitAmount > 0.99);
  }
});

test('四人介绍站位互不重叠，贝贝能自我介绍、摇骰和轮舞', () => {
  const candidates = ['luna', 'iris', 'coco', 'beibei'];
  const self = { ...members[0], companionId: null };
  const presentation = { id: 'four', startsAt: 0, expiresAt: 45000, candidates,
    lines: [{ companionId: 'beibei', startsAt: 32000, endsAt: 41400 }] };
  const frame = sceneFrame({ ...room, self, members: [self], presentation }, 34000);
  const row = candidates.map(id => frame.people.find(p => p.id === id));
  assert.equal(new Set(row.map(p => p.position[0])).size, 4);
  assert.equal(row.at(-1).action, 'talk');
  const member = { ...self, companionId: 'beibei' };
  const state = { ...room, self: member, members: [member] };
  const dice = { bot: 'beibei', phase: 'rolling', deadline: 65000 };
  const rolling = sceneFrame({ ...state, dice }, 5500);
  assert.equal(rolling.people.find(p => p.id === 'beibei').action, 'shake');
  const show = { id: 'show', segments: [{ companionId: 'beibei', startsAt: 0,
    danceAt: 2400, endsAt: 28000, bpm: 120 }] };
  const stage = sceneFrame({ ...state, show }, 7200);
  const dancer = stage.people.find(p => p.id === 'beibei');
  assert.equal(dancer.action, 'dance');
  assert.ok([...dancer.position, dancer.angle, dancer.actionTime].every(Number.isFinite));
});
