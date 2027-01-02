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

test('贝贝独舞和轮舞按全房进度分次拉下原吊带裙，迟到不重播，跳段和双人舞不触发', () => {
  const self = {...members[0],companionId:'beibei'};
  const segment = {companionId:'beibei',startsAt:10000,kioskAt:12800,walkAt:14000,
    danceAt:15800,durationMs:24000,endsAt:41000,bpm:120};
  const show = {id:'dress',solo:true,segments:[segment]};
  const snap = {...room,self,members:[self,members[1]],show};
  const pose = (ms, viewer=self) => sceneFrame({...snap,self:viewer},segment.danceAt+ms)
    .people.find(p=>p.id==='beibei').dressMotion;
  assert.equal(pose(-2500),undefined);
  assert.equal(pose(-100),undefined);
  const cues = [0,7000,11000,15000,18500].map(ms=>pose(ms));
  assert.ok(cues[1].left<cues[1].right);
  assert.ok(cues[2].right<cues[1].right);
  for(let i=1;i<cues.length;i++)
    assert.ok(cues[i].left+cues[i].right<cues[i-1].left+cues[i-1].right);
  assert.equal(pose(23000).off,true);
  assert.equal(pose(24500),undefined);
  show.solo=false;
  assert.deepEqual(pose(15000,members[1]),cues[3]);
  show.partnerId=members[1].memberId;
  assert.equal(pose(7000),undefined);
  delete show.partnerId;
  segment.skipped=true;
  assert.equal(pose(7000),undefined);
});

test('跨席点舞时原裙飞向贝贝绑定的顾客，十席的投掷、接触和续舞均按房间时间定位',async()=>{
  const {changleLayout}=await import('../src/scene-layout.js');
  const seg={companionId:'beibei',startsAt:10000,kioskAt:12800,walkAt:14000,
    danceAt:15800,durationMs:31000,endsAt:48000,bpm:120};
  for (let slot=1;slot<=10;slot++) {
    const owner={...members[0],companionId:'beibei',slot};
    const requester={...members[1],slot:11-slot};
    const show={id:'cast',solo:slot%2===1,facingSlot:requester.slot,segments:[seg]};
    const snap={...room,members:[owner,requester],show,sofa:{id:'sofa',startsAt:2000}};
    const frame=(ms,self=owner)=>sceneFrame({...snap,self},seg.danceAt+ms,null,undefined,changleLayout);
    const dancer=f=>f.people.find(p=>p.id==='beibei');
    const toss=f=>dancer(f).dressMotion.toss;
    const mid=frame(20880);
    assert.deepEqual(toss(mid),toss(frame(20880,requester)));
    assert.equal(toss(mid).ownerId,'member-'+owner.memberId);
    assert.ok(Math.abs(toss(mid).progress-.5)<1e-6 && toss(mid).point[1]>2.6);
    const landed=frame(22000), target=landed.people.find(p=>p.id===toss(landed).ownerId);
    assert.equal(toss(landed).progress,1);
    assert.ok(Math.hypot(target.position[0]-landed.target[0],target.position[2]-landed.target[2])<.25);
    const encore=frame(30000);
    assert.equal(dancer(encore).action,'dance');
    assert.equal(toss(encore).shot,undefined);
    assert.equal(dancer(frame(31000)).dressMotion,undefined);
    snap.members=[requester];
    assert.equal(dancer(frame(22000,requester)),undefined);
  }
});

test('行车预备安姐和少爷，迎宾准备在座佳丽，轮舞间隙复用报幕人', () => {
  const self = {memberId:'new', slot:4, journeyAt:1000};
  const trip = journey => sceneFrame({...room,self:{...self,journey}},3000);
  assert.equal(trip('taxi').backstage,undefined);
  assert.deepEqual(trip('driving').backstage.map(p=>p.id),['hostess','waiter']);
  assert.deepEqual(trip('arrival').backstage.map(p=>p.id),['luna','iris','coco','waiter']);
  const show = {segments:[{companionId:'iris',startsAt:5000,kioskAt:7800,walkAt:8450,danceAt:10250,bpm:120,endsAt:32000}]};
  const intro = sceneFrame({...room,show},5500);
  assert.equal(intro.people.filter(p=>p.id==='hostess').length,1);
  assert.equal(intro.backstage,undefined);
  assert.ok(sceneFrame({...room,show},11000).backstage.find(p=>p.id==='hostess').offstage);
});

test('慢端加载期间保留在座角色请求，等模型可见再切换游戏道具和舞台特写', () => {
  const loading = state => sceneFrame({...room,...state},11000,null,undefined,undefined,undefined,id=>id!=='iris');
  const dice = {phase:'rolling',bot:'iris',deadline:70400};
  assert.equal(loading({dice}).cup,null);
  assert.ok(sceneFrame({...room,dice},11000).cup);
  for (const kind of ['bull','king','truth','fingers']) {
    const party = {round:{kind,players:['iris'],since:10500,deadline:12000}};
    const frame = loading({party});
    assert.equal(frame.partyProp,undefined);
    assert.equal(frame.cup,null);
    assert.ok(frame.people.some(p=>p.id==='iris'));
    const active = sceneFrame({...room,party},11000);
    assert.ok(active.partyProp || active.cup);
  }
  const show = {segments:[{companionId:'iris',startsAt:5000,danceAt:7400,bpm:128,endsAt:32000}]};
  assert.equal(loading({show}).dance,null);
  assert.ok(loading({show}).people.find(p=>p.id==='iris'));
  assert.ok(sceneFrame({...room,show},11000).dance);
});

test('跨席佳丽沿过道往返，只有被点名者与请求人碰杯，介绍或问候不举杯',async()=>{
  const {changleLayout}=await import('../src/scene-layout.js');
  const turn={speaker:'iris',memberId:'guest-0',activity:'敬酒',startsAt:9000,meetAt:13800,leaveAt:18300,endsAt:23100};
  const snap={...room,self:members[0],toast:{id:'visit',turns:[turn],endsAt:turn.endsAt},sofa:{id:'r',startsAt:1200,slot:1}};
  const frame=time=>sceneFrame(snap,time,undefined,undefined,changleLayout);
  const find=(time,id)=>frame(time).people.find(p=>p.id===id);
  assert.equal(find(11000,'iris').walking,true);
  assert.equal(find(20100,'iris').walking,true);
  const meet=frame(15900);
  assert.deepEqual(meet.people.filter(p=>p.toastClink===1).map(p=>p.id).sort(),['iris','member-guest-0']);
  assert.equal(meet.people.filter(p=>p.id==='iris').length,1);
  assert.ok(find(15900,'iris').position[0]<0);
  assert.ok(find(23099,'iris').position[0]>0);
  turn.activity='自我介绍';
  assert.ok(find(15900,'iris').active);
  assert.equal(frame(15900).clinkId,undefined);
  turn.activity='打招呼';
  assert.ok(find(14500,'iris').bow>0);
  assert.equal(frame(15900).clinkId,undefined);
});

test('游戏中只有参局的佳丽转向发起人，结束后恢复原座方向',async()=>{
  const {changleLayout}=await import('../src/scene-layout.js');
  const idle={...room,self:members[0]};
  const round={players:['guest-0','coco'],deadline:70000,since:10000};
  const pose=(snap,id)=>sceneFrame(snap,11000,undefined,undefined,changleLayout).people.find(p=>p.id===id);
  for(const snap of [{...idle,party:{round:{...round,kind:'fingers'}}},{...idle,dice:{...round,bots:['coco'],phase:'rolling'}}]){
    assert.deepEqual(pose(snap,'coco').position,pose(idle,'coco').position);
    assert.notEqual(pose(snap,'coco').angle,pose(idle,'coco').angle);
    assert.equal(pose(snap,'iris').angle,pose(idle,'iris').angle);
  }
});

test('双人舞只复用被邀请的顾客模型，舞者同拍、分站、各自回原位',async()=>{
  const {changleLayout}=await import('../src/scene-layout.js');
  const seg={companionId:'iris',startsAt:10000,kioskAt:20000,walkAt:21000,danceAt:23000,
    endsAt:55000,durationMs:23000,bpm:120};
  const snap={...room,self:members[0],sofa:{id:'r',slot:1,startsAt:2000},
    show:{id:'duet',partnerId:'guest-2',segments:[seg]}};
  const frame=now=>sceneFrame(snap,now,undefined,undefined,changleLayout);
  const person=(now,id)=>frame(now).people.find(p=>p.id===id);
  const id='member-guest-2';
  assert.ok(person(14500,id).walking);
  const dancer=person(24500,'iris'), partner=person(24500,id);
  assert.equal(frame(24500).people.filter(p=>p.id===id).length,1);
  assert.equal(partner.action,'dance');
  assert.equal(partner.choreo.beat,dancer.choreo.beat);
  assert.ok(partner.position[0]-dancer.position[0]>1.1);
  assert.equal(person(24500,'coco').seated,true);
  assert.equal(person(24500,'member-guest-0').seated,true);
  assert.notEqual(partner.choreo.beat,person(24625,id).choreo.beat);
  assert.ok(person(50000,id).walking);
  assert.deepEqual(person(56000,id).position,person(9000,id).position);
});

test('安姐只到受问者身旁，落座时近景，送酒不抢镜，等待回答时恢复观景', async () => {
  const {changleLayout} = await import('../src/scene-layout.js');
  const {guideSeatMs} = await import('../src/lounge-program.js');
  for (const slot of [1,2,9,10]) {
    const self = {memberId:'new', journey:'seated', slot, avatarId:'suit', castOffer:{startsAt:10000}};
    const snap = {roomId:'r', self, members:[self], table:{startsAt:0, endsAt:10000},
      beerCases:[{slot, startsAt:10650, placedAt:18650, openedAt:21700, endsAt:29950}]};
    const frame = (time,castVisit) => sceneFrame(snap,time,undefined,undefined,changleLayout,
      '全厅',undefined,undefined,{castVisit});
    const visit = {offerAt:10000, start:10000};
    const hostess = f => f.people.find(p => p.id === 'hostess');
    assert.equal(hostess(frame(12000)),undefined);
    assert.ok(hostess(frame(12000,visit)).walking);
    const close = frame(10000+guideSeatMs+500,visit);
    assert.ok(hostess(close).seated && hostess(close).active);
    assert.equal(close.guideView,1);
    assert.ok(!close.deliveryView && !close.people.some(p => p.id === 'member-new'));
    assert.ok(frame(25000,visit).viewable);
    delete self.castOffer;
    assert.equal(hostess(frame(25000,visit)),undefined);
  }
});
