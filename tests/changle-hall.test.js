import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { castGroups } from '../src/lounge-program.js';
import { choiceFraming, resolveLayout, defaultLayout } from '../src/scene-layout.js';
import { validateAssets } from '../src/scene-assets.js';
import { presentationFov } from '../src/babylon-renderer.js';
import { presentationTables } from '../src/changle-hall.js';
import { beginAdvice } from '../v2/guest-address.js';
import { hallTour, sceneFrame } from '../v2/scene-frame.js';
import { handleRequest } from '../scripts/server-handler.mjs';

const manifest = validateAssets(JSON.parse(await readFile('assets/scene.json', 'utf8')));
const layout = resolveLayout(manifest);
const members = Array.from({length: 10}, (_, i) => ({
  memberId: 'guest-' + i, avatarId: 'suit', slot: i + 1, journey: 'seated',
  companionId: i === 0 ? 'iris' : undefined, chosenAt: 0
}));
const room = {roomId: 'hall', self: members[0], members};
const frame = (props, time, view) => sceneFrame({...room, ...props}, time, null, undefined, layout, view);

test('published hall serves its model, cover and sunset texture but excludes original source files', async () => {
  assert.ok(layout.hall);
  assert.deepEqual(resolveLayout({}), defaultLayout);
  for (const [url, type] of [[manifest.venue.url.slice(1), 'model/gltf-binary'],
    ['/assets/venues/changle-weiyang.jpg', 'image/jpeg'], ['/assets/textures/changle-sunset.png', 'image/png'],
    ['/changle-weiyang/index.html', null]]) {
    let status;
    await handleRequest({method: 'HEAD', url, headers: {}}, {
      writeHead(code, headers) {
        status = code;
        if (type) assert.equal(headers['Content-Type'], type);
      }, end() {}
    });
    assert.equal(status, type ? 200 : 404);
  }
});

test('hall keeps the street, uses all ten seat pairs and restores personal views after service', () => {
  assert.equal(frame({self: {...room.self, journey: 'taxi'}}, 0).hall, false);
  const seats = new Set();
  for (const self of members) {
    const arrival = {...self, journey: 'arrival', journeyAt: 0};
    assert.equal(frame({self:arrival}, 4400).hall, false);
    const last = frame({self:arrival}, 9000);
    const seated = frame({self}, 10000, '我的座位');
    assert.equal(last.hall, true);
    assert.deepEqual(last.eye, seated.eye);
    assert.equal(seated.people.some(p => p.id === 'member-' + self.memberId), false);
    const pair = layout.seats[self.slot - 1];
    for (const point of [pair.guest, pair.companion]) seats.add(point.join());
  }
  assert.equal(seats.size, 20);
  const table = {startsAt: 0, placedAt: 3400, endsAt: 5500};
  assert.deepEqual(frame({table}, 4000).tray, layout.tray);
  assert.ok(!frame({table}, 4000).viewable);
  assert.deepEqual(frame({table}, 6000).eye, [0, 2.26, 10.83]);
  assert.deepEqual(frame({table}, 6000, '月洞').eye, [0, 2.05, 23]);
  for (let i = 0; i <= 320; i++) {
    const {eye, target} = hallTour(i / 10);
    assert.ok([...eye, ...target].every(Number.isFinite));
    assert.ok(Math.hypot(...target.map((v,j) => v-eye[j])) >= .99);
  }
});

test('轮舞从点歌台沿平地前往两排沙发的中点，绕桌回座', () => {
  const show = {id: 'show', segments: [{companionId:'iris', bpm:120, startsAt:10000,
    kioskAt:14500, walkAt:16000, danceAt:18000, returnAt:33000, endsAt:36000}]};
  const pose = t => frame({show}, t).people.find(p => p.id === 'iris');
  assert.deepEqual(pose(15000).position, layout.consolePerformer);
  assert.equal(pose(18200).action, 'dance');
  const center = layout.seats.reduce((z,pair) => z + (pair.guest[1]+pair.companion[1])/2,0) / layout.seats.length;
  assert.ok(Math.abs(layout.stage[2]-center) < 1e-6);
  assert.equal(layout.stage[0],0);
  assert.equal(pose(18200).position[1],0);
  assert.ok(Math.abs(pose(18200).position[2]-center) <= .25);
  for (let t = 10000; t <= 36000; t += 30) {
    const [x, y, z] = pose(t).position;
    assert.ok(z >= layout.consoleAisle[2] - .01);
    if (Math.abs(x) <= 2) assert.equal(y,0);
    for (const {guest} of layout.seats) {
      assert.ok(Math.abs(x - Math.sign(guest[0])*3.22) > .76 || Math.abs(z - (guest[1]-.46)) > 1.33);
    }
  }
  assert.equal(pose(36000).seated, true);
});

test('独舞与合舞位于两排沙发中央，所有席位中途观看时镜头对准同一落点', () => {
  const seg = {companionId:'iris',bpm:120,startsAt:10000,kioskAt:20000,walkAt:21000,
    danceAt:23000,returnAt:44000,endsAt:53000};
  const sofa = {id:'chat',slot:1,startsAt:1000};
  for (const duet of [false,true]) {
    const show = {id:'show',segments:[seg],...(duet ? {partnerId:'guest-9'} : {solo:true})};
    for (const self of members) {
      const shot = frame({show,sofa,self},24500);
      const dancers = shot.people.filter(p=>p.action==='dance');
      assert.equal(dancers.length,duet ? 2 : 1);
      for (const {position:[x,y,z]} of dancers) {
        assert.equal(y,0);
        assert.ok(Math.abs(x) <= 1.3 && Math.abs(z - 1.96) < .25);
      }
      assert.equal(shot.target[0],0);
      assert.equal(shot.target[2],layout.stage[2]);
      assert.ok(shot.eye[2] > layout.stage[2]);
      assert.ok(frame({show,sofa,self},54000).people.find(p=>p.id==='iris').seated);
    }
  }
});

test('窄屏合舞留足两人的侧步和伸臂空间，不改变舞者和灯光的落点', () => {
  const show = {id:'duet',partnerId:'guest-9',segments:[{companionId:'iris',bpm:120,
    startsAt:10000,kioskAt:20000,walkAt:21000,danceAt:23000,endsAt:53000}]};
  const at = aspect => sceneFrame({...room,show},25000,null,undefined,layout,'全厅',()=>true,choiceFraming(aspect));
  const desktop = at(1.5);
  for (const aspect of [390/820,360/900]) {
    const phone = at(aspect);
    assert.deepEqual(phone.people,desktop.people);
    assert.deepEqual(phone.target,desktop.target);
    assert.ok((phone.eye[2]-phone.target[2])*aspect*Math.tan(1.08/2) >= 2.05);
  }
});

test('十席点舞方向由发起席决定，换观察者不改变朝向，双人舞双方相向', () => {
  const seg = {companionId:'iris',bpm:120,startsAt:10000,kioskAt:20000,walkAt:21000,
    danceAt:23000,returnAt:44000,endsAt:53000};
  for (const {slot} of members) {
    const show = {id:'show',facingSlot:slot,segments:[seg]};
    const [x,z] = layout.seats[slot-1].guest;
    for (const time of [23000,23250,23750]) {
      const shot = frame({show},time);
      const dancer = shot.people.find(p=>p.id==='iris');
      const other = frame({show,self:members[9]},time).people.find(p=>p.id==='iris');
      assert.deepEqual(dancer,other);
      const angle = Math.atan2(-x,z-layout.stage[2]);
      assert.ok(Math.cos(dancer.angle-angle) > .94);
      assert.ok(Math.cos(Math.atan2(-shot.eye[0],shot.eye[2]-layout.stage[2])-angle) > .99);
    }
  }
  const show = {id:'duet',partnerId:'guest-9',segments:[seg]};
  const pair = frame({show},23250).people;
  assert.ok(-Math.sin(pair.find(p=>p.id==='iris').angle) > .94);
  assert.ok(Math.sin(pair.find(p=>p.id==='member-guest-9').angle) > .94);
});

test('introductions face the requesting sofa from both sides of the hall, including the choice and exit', () => {
  const guests = members.map(m => ({...m, companionId: null}));
  for (const self of guests) {
    const [x, z] = layout.seats[self.slot - 1].guest;
    const presentation = {
      id: 'invite', ownerId: self.memberId, startsAt: 1000, expiresAt: 80000,
      candidates: ['luna', 'iris', 'coco', 'beibei'],
      lines: [{companionId: 'iris', startsAt: 2000, endsAt: 5000}]
    };
    const at = time => frame({self, members: guests, presentation}, time, '俯瞰');
    const eye = frame({self, members: guests}, 0, '我的座位').eye;
    const choice = at(6400), speaking = at(3200);
    for (const shot of [at(1450), speaking, choice]) {
      assert.deepEqual(shot.eye, eye);
      assert.deepEqual(shot.presentationSeat, [x, z]);
      assert.ok(!shot.people.some(p => p.id === 'member-' + self.memberId));
    }
    const distance = p => Math.hypot(p.position[0] - x, p.position[2] - z);
    for (const id of ['hostess', ...presentation.candidates]) {
      const person = choice.people.find(p => p.id === id);
      const [px, , pz] = person.position;
      const towardGuest = -(x - px) * Math.sin(person.angle) + (z - pz) * Math.cos(person.angle);
      assert.ok(Math.abs(towardGuest - distance(person)) < 1e-6);
      assert.ok(Math.abs(px) < 2 && Math.abs(pz - z) < 2);
    }
    const selected = choice.people.find(p => p.id === 'iris');
    assert.deepEqual(speaking.people.find(p => p.id === 'iris').position, selected.position);
    const observer = guests.find(m => m.memberId !== self.memberId);
    const watching = frame({self: observer, members: guests, presentation}, 6400);
    assert.notDeepEqual(watching.eye, eye);
    assert.ok(watching.people.some(p => p.id === 'member-' + self.memberId));
    for (const id of presentation.candidates)
      assert.deepEqual(watching.people.find(p=>p.id===id), choice.people.find(p=>p.id===id));
    const chosen = {...self, companionId:'iris', chosenAt: 7000};
    const after = {...room, self:chosen, members:[chosen]};
    const exit = t => sceneFrame(after, t, presentation, undefined, layout);
    const start = exit(7000).people.find(p => p.id === 'iris').position;
    assert.ok(start.every((v, i) => Math.abs(v - selected.position[i]) < 1e-6));
    assert.deepEqual(exit(8100).eye, eye);
    assert.equal(exit(10100).presentationSeat, undefined);
    assert.ok(exit(10100).viewable);
  }
});

test('party camera follows the seat, renders only public gestures and releases after the result', () => {
  const round = {
    kind: 'fingers',
    roundId: 'test',
    players: ['guest-0', 'iris'],
    phase: 'play',
    since: 8000,
    deadline: 53000
  };
  const at = (time) => frame({ party: { round } }, time, '全厅');
  assert.equal(at(8100).partyProp.revealed, false);
  round.last = { at: 8200, caller: 'guest-0', moves: { iris: { value: 5 }, 'guest-0': { value: 10 } } };
  assert.equal(at(8300).partyProp.value, 5);
  assert.match(at(8300).cameraSegment, /party\/test\/iris/);
  round.kind = 'bull';
  assert.equal(at(8300).people.find((p) => p.id === 'iris').diceMotion, 'shake');
  assert.ok(at(8300).cup);
  assert.equal(at(8300).cup[1], at(8300).partyTable[1]);
  round.kind = 'king';
  assert.equal(at(8300).partyProp.type, 'crown');
  round.kind = 'truth';
  round.phase = 'spin';
  assert.notEqual(at(8300).partyProp.angle, at(8400).partyProp.angle);
  round.phase = 'result';
  round.deadline = null;
  assert.equal(at(13000).viewable, true);
  assert.equal(at(13000).partyProp, undefined);
  assert.equal(at(13000).partyTable, undefined);
});

test('真人对拳按成员 ID 展示已公开的叫拳者手势，包括零点双拳', () => {
  const round = {
    kind: 'fingers', roundId: 'pair', phase: 'play', since: 8000, deadline: 53000,
    players: ['guest-0', 'guest-1']
  };
  const prop = () => frame({party:{round}}, 8400, '全厅').partyProp;
  assert.equal(prop().revealed, false);
  round.last = {at: 8300, caller:'guest-0', moves:{'guest-0':{value:10}, 'guest-1':{value:0}}};
  assert.equal(prop().revealed, true);
  assert.equal(prop().value, 10);
  round.last.caller = 'guest-1';
  assert.equal(prop().revealed, true);
  assert.equal(prop().value, 0);
});

test('介绍准备只在场外加载安姐和本批佳丽，保留已入座者与当前机位', () => {
  const preparation = {id:'next',ownerId:members[1].memberId,candidates:['luna','beibei','coco']};
  const before = frame({}, 9000, '全厅');
  const pending = frame({preparation}, 9000, '全厅');
  assert.deepEqual(pending.people, before.people);
  assert.deepEqual(pending.backstage.map(p=>p.id), ['hostess','luna','beibei','coco']);
  assert.equal(pending.door, 0);
  assert.deepEqual(pending.eye, before.eye);
  assert.equal(pending.cameraSegment, before.cameraSegment);
  const live = frame({presentation:{...preparation, startsAt:9500, lines:[]}}, 9650, '全厅');
  assert.equal(live.backstage, undefined);
  assert.ok(pending.backstage.every(actor => live.people.some(p=>p.id===actor.id)));
});

test('场外只准备当前批次的佳丽，换批或重连不带入其他候选', () => {
  const self = {...members[0],companionId:null};
  const [first, next] = castGroups;
  const previous = {id:'first',ownerId:self.memberId,candidates:first,startsAt:0,expiresAt:9000};
  for (const [candidates, prior] of [[first,null],[next,previous],[next,null]]) {
    const preparation = {id:'pending',ownerId:self.memberId,candidates};
    const shot = sceneFrame({...room,self,members:[self],preparation},9100,prior,undefined,layout);
    assert.deepEqual(shot.backstage.map(p=>p.id),['hostess',...candidates]);
    assert.ok(!shot.people.some(p=>first.includes(p.id) || next.includes(p.id)));
  }
});

test('安姐先过门，全员沿同一路线排队，站定才同步行礼，个人介绍时只有一人原地说话', () => {
  const all = castGroups[0];
  for (const count of [1,2,3,4,5,6,7,8,9,10]) for (const slot of [1,2,9,10]) {
    const self = {...members[slot-1], companionId:null};
    const candidates = all.slice(0,count);
    const startsAt = 7000 + Math.floor((slot-1)/2)*2200;
    const presentation = { id:'line', ownerId:self.memberId, startsAt:0, candidates,
      greeting:{text:'老板好！', startsAt, endsAt:startsAt+1500},
      lines:[{companionId:'luna', startsAt:startsAt+1800, endsAt:startsAt+11900}] };
    const at = t => frame({self,members:[self],presentation},t);
    const ids = ['hostess',...candidates];
    const group = t => {
      const shot = at(t);
      return ids.map(id => shot.people.find(p => p.id === id));
    };
    const crossed = new Map();
    for (let t=0;t<startsAt;t+=100) {
      const row = at(t).people.filter(p=>ids.includes(p.id));
      assert.equal(row.length,ids.length);
      for (const [i, person] of row.entries()) {
        if (person.position[2] < layout.threshold[2] && !crossed.has(person.id)) crossed.set(person.id,t);
        for (const other of row.slice(i+1))
          assert.ok(Math.hypot(...person.position.map((v,j)=>v-other.position[j])) > .60);
        assert.ok(!person.active);
      }
    }
    assert.deepEqual([...crossed.keys()], ids);
    assert.ok(ids.slice(1).every((id,i)=>crossed.get(id)-crossed.get(ids[i])>=300));
    const before = group(startsAt-200), greeting = group(startsAt+650);
    assert.ok(before.every(p=>!p.walking));
    assert.deepEqual(greeting.map(p=>p.position),before.map(p=>p.position));
    const row = count > 4 ? greeting : greeting.slice(1);
    assert.equal(new Set(row.map(p=>p.position[0])).size,1);
    for (const [i,person] of row.entries()) {
      if (i) assert.ok(Math.abs(person.position[2]-row[i-1].position[2]-.8)<1e-6);
      if (count > 4 && i) assert.ok(Math.cos(person.angle-greeting[1].angle)>.99999);
    }
    assert.ok(!greeting[0].active);
    assert.ok(greeting.slice(1).every(p=>p.action==='talk' && p.bow>.2));
    assert.ok(group(startsAt+1500).every(p=>!p.active && !p.bow));
    const speaking = group(startsAt+2200);
    assert.deepEqual(speaking.filter(p=>p.active).map(p=>p.id), ['luna']);
    assert.deepEqual(speaking.map(p=>p.position), before.map(p=>p.position));
  }
});

test('十人问好、介绍及退步期间两端各留至少三个身位，提前邀请后立即停止介绍', () => {
  const candidates = castGroups[0];
  for (const slot of [1, 10]) {
    const self = {...members[slot-1], companionId:null};
    const presentation = {id:'ten', ownerId:self.memberId, candidates, startsAt:0, readyAt:100300,
      expiresAt:160300, greeting:{startsAt:7000,endsAt:8500},
      lines:[{companionId:'luna', startsAt:8800, endsAt:18900}]};
    for (const venue of [layout, defaultLayout]) {
      for (const aspect of [320/800,390/844,1440/820]) {
        const framing = choiceFraming(aspect);
        for (const t of [7650,8500,9000,100700,101300]) {
          const shot = sceneFrame({...room,self,members:[self],presentation},t,null,undefined,venue,'全厅',undefined,framing);
          const row = candidates.map(id => shot.people.find(p=>p.id===id));
          const width = Math.tan(presentationFov(aspect,shot.choiceView,1,shot.choiceFraming)/2)*aspect;
          const axis = venue.hall ? 2 : 0;
          const depth = Math.abs(shot.eye[2-axis] - shot.target[2-axis]);
          const gap = venue.hall ? .8 - .12 * shot.choiceView : .64;
          const margin = person => depth * width - Math.abs(person.position[axis]-shot.target[axis]) - gap / 2;
          if (!shot.choiceView) assert.ok(margin(shot.people.find(p=>p.id==='hostess')) >= 3 * gap);
          for (const [i,person] of row.entries()) {
            assert.equal(person.position[2-axis],row[0].position[2-axis]);
            const facing = venue.hall ? -Math.sign(shot.eye[0]) * Math.PI / 2 : 0;
            assert.ok(Math.cos(person.angle-facing) > .99999);
            assert.ok(margin(person) >= 3 * gap, '队列两侧各留至少三个完整站位');
            if (i) assert.ok(Math.abs(person.position[axis]-row[i-1].position[axis]-gap) < 1e-6);
          }
        }
      }
      const chosen = {...self,companionId:candidates.at(-1),chosenAt:9100};
      const after = sceneFrame({...room,self:chosen,members:[chosen]},9200,presentation,undefined,venue);
      assert.ok(after.people.filter(p=>candidates.includes(p.id)).every(p=>p.walking && !p.active));
    }
  }
});

test('十席轮流选人，其他九席从入场到退场始终在本人座位看向队列', () => {
  const guests = members.map(m=>({...m,companionId:null}));
  const eyes = guests.map(self => frame({self,members:guests},0,'我的座位').eye);
  for (const owner of guests) for (const count of [1,2,3,4,10]) {
    const candidates = castGroups[0].slice(0,count);
    const presentation = {id:'line',ownerId:owner.memberId,candidates,startsAt:0,readyAt:49300,
      expiresAt:109300,greeting:{startsAt:15800,endsAt:17300},lines:[]};
    const [x,z] = layout.seats[owner.slot-1].guest;
    for (const time of [200,13800,16400,32000,49700,54000,110000]) {
      const at = self => frame({self,members:guests,presentation},time,'俯瞰');
      const selecting = at(owner);
      for (const viewer of guests.filter(m=>m!==owner)) {
        const watching = at(viewer);
        assert.deepEqual(watching.eye,eyes[viewer.slot-1]);
        assert.deepEqual(watching.presentationSeat,layout.seats[viewer.slot-1].guest);
        assert.ok(!watching.people.some(p=>p.id==='member-'+viewer.memberId));
        assert.ok(watching.people.find(p=>p.id==='member-'+owner.memberId)?.seated);
        assert.ok(!watching.guideView && !watching.choiceView);
        const row = candidates.map(id=>watching.people.find(p=>p.id===id));
        for (const person of row) {
          assert.deepEqual(person,selecting.people.find(p=>p.id===person.id));
          if (time>=15800 && time<109300) {
            const [px,,pz] = person.position;
            const facing = count > 4 ? -Math.sign(x)*Math.PI/2 : Math.atan2(px-x,z-pz);
            assert.ok(Math.cos(person.angle - facing) > .999);
          }
        }
        if (time<109300) for (const axis of [0,2]) {
          const middle = (row[0].position[axis]+row.at(-1).position[axis])/2;
          assert.ok(Math.abs(watching.target[axis]-middle)<1e-6);
        }
      }
    }
  }
});

test('无人选人时通道留空，超时退场后恢复观景，发起人离席不转向旁观者', () => {
  const owner = members[1];
  const presentation = {id:'later',ownerId:owner.memberId,candidates:['luna','coco','beibei'],
    startsAt:10000, readyAt:50000, expiresAt:110000, lines:[]};
  const empty = members.map(m=>({...m,companionId:null}));
  assert.ok(frame({self:empty[0],members:empty},9000).people.every(p=>p.id.startsWith('member-')));
  const idle = frame({},113000,'月洞');
  assert.ok(idle.people.find(p=>p.id==='iris').seated);
  const after = (t,snap) => sceneFrame({...room,...snap},t,presentation,undefined,layout,'月洞');
  assert.ok(after(111000,{}).people.find(p=>p.id==='luna').walking);
  const remaining = members.filter(m=>m!==owner);
  for (const shot of [after(113000,{}), after(113000,{presentation}),
    after(60000,{members:remaining,presentation}), after(111000,{members:remaining})]) {
    assert.ok(shot.viewable);
    assert.deepEqual(shot.eye,idle.eye);
    assert.deepEqual(shot.people.filter(p=>p.female),idle.people.filter(p=>p.female));
  }
});

test('备用包厢的候选只朝向发起席，不随观看者改变', () => {
  const owner = members[1];
  const presentation = {id:'other',ownerId:owner.memberId,candidates:['luna','coco'],startsAt:0,lines:[]};
  const [x,z] = defaultLayout.seats[owner.slot-1].guest;
  for (const self of [owner,members[0]]) {
    const shot = sceneFrame({...room,self,presentation}, 5000);
    if (self!==owner) assert.deepEqual(shot.eye,sceneFrame({...room,self},5000).eye);
    for (const id of presentation.candidates) {
      const person = shot.people.find(p=>p.id===id);
      assert.equal(person.angle,Math.atan2(person.position[0]-x,z-person.position[2]));
    }
  }
});

test('选人全程保留十张茶几，旁观时额外避开视线穿过的桌面摆件', () => {
  const part = (x, y, z) => ({
    isVisible:true, getBoundingInfo: () => ({boundingBox:{centerWorld:{x,y,z}}})
  });
  const tables = layout.seats.map(({guest:[sx,sz]}) => {
    const x = Math.sign(sx)*3.22, z = sz-.46;
    return {
      body:[.17,.257,.435,.611,.714].map(y=>part(x,y,z)),
      bottle:part(x,1.23,z), floor:part(x,.016,z), sofa:part(sx,.54,sz)
    };
  });
  const update = presentationTables(tables.flatMap(t=>[...t.body,t.bottle,t.floor,t.sofa]));
  function verify(index, choiceView) {
    update({presentationSeat:layout.seats[index]?.guest, choiceView});
    for (const [i,t] of tables.entries()) {
      for (const part of t.body) assert.ok(part.isVisible);
      assert.equal(t.bottle.isVisible, i !== index);
      assert.ok(t.sofa.isVisible && t.floor.isVisible);
    }
  }
  verify(0,0);
  verify(0,.01);
  for (let i=0;i<tables.length;i++) verify(i,1);
  verify(9,0);
  verify(9,1);
  const self = members[1];
  const presentation = {id:'far',ownerId:members[9].memberId,candidates:['luna','coco','beibei'],
    startsAt:0,readyAt:40000,lines:[]};
  update(frame({self,presentation},46000));
  for (const [i,t] of tables.entries()) {
    assert.ok(t.body.every(part=>part.isVisible) && t.sofa.isVisible && t.floor.isVisible);
    assert.equal(t.bottle.isVisible, ![1,3,5].includes(i));
  }
  verify(1,0);
  verify(-1,undefined);
});

test('选人镜头平滑拉近，横竖屏保留整排全身及桌沿，重连及旁观同步', () => {
  const guests = members.map(m=>({...m,companionId:null}));
  for (const self of guests) {
    const candidates = ['luna','iris','coco','beibei'];
    const presentation = {id:'choose', ownerId:self.memberId, candidates, startsAt:0, readyAt:49300,
      expiresAt:109300, greeting:{startsAt:7000,endsAt:8500},
      lines:[{companionId:'beibei', startsAt:39900, endsAt:49300}]};
    const shot = (t,viewer=self,framing) => sceneFrame(
      {...room,self:viewer,members:guests,presentation},t,null,undefined,layout,'全厅',undefined,framing);
    const intro = shot(48000), start = shot(49300), midway = shot(49700), wide = shot(51000);
    assert.deepEqual(start.eye,intro.eye);
    assert.ok(start.choiceView === 0 && midway.choiceView > 0 && midway.choiceView < 1);
    assert.equal(wide.choiceView,1);
    assert.equal(intro.eye[1], midway.eye[1]);
    assert.ok(Math.abs(wide.eye[1]-1.56)<1e-6);
    assert.ok(Math.abs(intro.eye[0]) > Math.abs(midway.eye[0]) && Math.abs(midway.eye[0]) > Math.abs(wide.eye[0]));
    assert.equal(wide.eye[2],wide.target[2]);
    const customer = wide.people.find(p=>p.id==='member-'+self.memberId);
    assert.ok(customer.seated && Math.abs(customer.position[0]) > Math.abs(wide.eye[0]));
    const guide = frame => frame.people.find(p=>p.id==='hostess');
    assert.deepEqual(guide(start).position, guide(intro).position);
    for (let ms = 0; ms < 4200; ms += 100) {
      const [x,,z] = guide(shot(49300+ms)).position;
      assert.ok(Math.abs(x)<2.25 || Math.abs(x)>4.18 || z < customer.position[2]-1.99);
    }
    const seated = guide(shot(53500));
    assert.ok(seated.seated && seated.position[1] === customer.position[1]);
    assert.ok(Math.abs(seated.position[2]-customer.position[2]-.52)<1e-6);
    assert.ok(Math.abs(seated.position[0]-customer.position[0])<.2);
    const observer = shot(62000,guests.find(m=>m!==self));
    assert.deepEqual(guide(observer).position,seated.position);
    assert.ok(seated.active && !guide(observer).active);
    assert.notDeepEqual(observer.eye,wide.eye);
    assert.deepEqual(observer.eye,shot(48000,guests.find(m=>m!==self)).eye);
    const row = wide.people.filter(p=>candidates.includes(p.id));
    assert.equal(row.length,4);
    assert.equal(new Set(row.map(p=>p.position[0])).size,1);
    for (const person of row) {
      const at = frame => frame.people.find(p=>p.id===person.id);
      const [x,y,z] = at(intro).position;
      assert.deepEqual(at(start).position, [x,y,z]);
      assert.equal(at(midway).backStep,midway.choiceView);
      assert.ok(at(midway).walking && !person.walking);
      assert.deepEqual(person.position.slice(0,2),[x-Math.sign(x)*.96,y]);
      assert.ok(Math.abs(person.position[2]-wide.eye[2]-(z-wide.eye[2])*.85)<1e-6);
      assert.deepEqual(at(observer).position,person.position);
    }
    for (let i=1;i<row.length;i++)
      assert.ok(Math.abs(row[i].position[2]-row[i-1].position[2]-.68)<1e-6);
    for (const [width,height,visible] of [[320,800,296/320],[390,844,366/390],[375,667,351/375],
      [430,932,406/430],[820,820,.5],[1024,720,.62],[1440,820,.65],[844,390,1]]) {
      const aspect = width/height, portrait = width < height && width <= 760;
      const {eye,target,choiceFraming:framing} = shot(51000,self,choiceFraming(aspect,visible,portrait));
      const angle = presentationFov(aspect,wide.choiceView,visible,framing);
      const transition = presentationFov(aspect,midway.choiceView,visible,framing);
      const from = presentationFov(aspect,intro.choiceView,visible);
      assert.ok(Math.abs(transition-angle)<.4 && Math.abs(transition-from)<.4);
      const distance = Math.abs(eye[0]-row[0].position[0]);
      const pitch = Math.atan((eye[1]-target[1])/distance);
      assert.ok(pitch > 0 && pitch < (portrait ? 11 : 12) * Math.PI/180);
      const halfWidth = (portrait ? 1 : visible) * aspect * Math.tan(angle/2) * distance;
      assert.ok(row.every(p=>Math.abs(p.position[2]-eye[2])+.35<halfWidth));
      // Project shoe tips and the table's far edge into normalized screen height.
      const y = (height, depth) => .5 + Math.tan(Math.atan((eye[1]-height)/depth)-pitch)/(2*Math.tan(angle/2));
      const head = y(1.7,distance), feet = y(0,distance-.22);
      const edge = y(.794,Math.abs(eye[0])-(3.22-.755));
      assert.ok(head > .28 && feet < .82 && edge > feet+.1);
      assert.ok(edge > (portrait ? .93 : .74) && edge < 1, '竖屏底部只留桌沿');
      assert.ok(feet-head > (portrait ? .55*aspect : Math.min(.36*aspect*visible,.40)), '选人时人物应足够大');
    }
    const chosen = {...self, companionId:'iris', chosenAt:62000};
    const after = {...room,self:chosen,members:guests.map(m=>m===self ? chosen : m)};
    const leaving = t => sceneFrame(after,t,presentation,undefined,layout);
    const selected = leaving(62000);
    assert.deepEqual(selected.eye,wide.eye);
    assert.deepEqual(selected.people.find(p=>p.id==='iris').position,row[1].position);
    assert.equal(leaving(65000).choiceView,undefined);
    chosen.chosenAt = 49700;
    for (const id of candidates) {
      const position = frame => frame.people.find(p=>p.id===id).position;
      assert.deepEqual(position(leaving(49700)),position(midway));
    }
  }
});

test('安姐和佳丽依次在顾客身旁落座，双方按房间时钟碰杯、同饮、放下，模型未到时不显示酒杯', () => {
  const roster = members.slice(0, 4).map((m, i) => ({
    ...m, companionId: ['luna','iris','coco','beibei'][i]
  }));
  const turns = [...roster, ...roster].map((m, i) => ({
    memberId: m.memberId, speaker: i < 4 ? 'hostess' : m.companionId,
    startsAt: 10000 + i * 5000, endsAt: 15000 + i * 5000
  }));
  const snap = { ...room, members:roster, self:roster[0], toast:{ id:'round', turns, endsAt:50000 } };
  const at = (time, canFocus) => sceneFrame(snap, time, null, undefined, layout, '全厅', canFocus);
  for (const turn of turns) {
    const active = at(turn.startsAt + 2100);
    const raising = active.people.filter(p => p.toastLift != null);
    assert.deepEqual(raising.map(p => p.id).sort(), ['member-' + turn.memberId, turn.speaker].sort());
    for (const person of raising) {
      assert.equal(person.toastLift, 1);
      assert.equal(person.toastClink, 1);
      assert.equal(person.toastSip, 0);
      assert.ok(person.seated);
    }
    assert.equal(active.clinkId, 'round/' + turn.speaker + '/' + turn.memberId);
    assert.equal(at(turn.startsAt + 1900).clinkId, undefined);
    assert.equal(at(turn.startsAt + 2250).clinkId, undefined);
    const drinking = at(turn.startsAt + 3650);
    assert.equal(drinking.people.filter(p => p.toastSip === 1).length, 2);
    assert.equal(drinking.clinkId, undefined);
    const loading = at(turn.startsAt + 2100, id => id !== 'member-' + turn.memberId);
    assert.equal(loading.clinkId, undefined);
    assert.ok(!loading.people.some(p => p.toastLift != null));
    assert.equal(active.people.filter(p => p.id === turn.speaker).length, 1);
    assert.ok(!active.viewable && !active.cup && !active.dance);
    assert.ok([...active.eye, ...active.target].every(Number.isFinite));
    assert.equal(active.presentationSeat, layout.seats[roster.find(m => m.memberId === turn.memberId).slot - 1].guest);
    for (const t of [turn.startsAt, turn.endsAt - 1])
      assert.equal(at(t).people.find(p => p.id === turn.speaker).toastLift, 0);
    assert.ok(!at(turn.startsAt + 700, () => false).people.some(p => p.toastLift != null));
  }
  assert.ok(at(50000).viewable);
  assert.ok(!at(50000).people.some(p => p.toastLift != null));
});

test('佳丽先与顾客碰杯同饮，杯口离开后才开始问候，放下酒杯后保持面对顾客', () => {
  const self = {...members[0], companionId:'luna'};
  const turn = {memberId:self.memberId, speaker:'luna', startsAt:10000, greetingAt:14500, endsAt:18500};
  const snap = {...room, members:[self], self, toast:{id:'t',turns:[turn],endsAt:turn.endsAt}};
  const actor = time => sceneFrame(snap,time,null,undefined,layout).people.find(p=>p.id === 'luna');
  assert.equal(actor(12100).toastClink,1);
  assert.equal(actor(13650).toastSip,1);
  for (const time of [12100,13650,14499]) assert.equal(actor(time).active,false);
  assert.equal(actor(14500).toastSip,0);
  assert.equal(actor(14500).active,true);
  assert.equal(actor(15500).toastLift,0);
  assert.equal(actor(15500).active,true);
  assert.equal(actor(15500).angle,actor(12100).angle);
});

test('安姐推荐仅在发起人第一视角显示近景，回正后才迈步，换偏好先归队，点选从当前落脚处出发', () => {
  const candidates = ['luna','iris','coco','beibei'];
  for (const owner of members.slice(0,2)) {
    const self = {...owner,companionId:null};
    const observer = members[self.slot === 1 ? 1 : 2];
    const presentation = {id:'ask',ownerId:self.memberId,candidates,startsAt:0,readyAt:49300,
      expiresAt:109300,greeting:{startsAt:7000,endsAt:8500},lines:[]};
    const snapshot = {...room,self,members:[self,observer],presentation};
    const framing = choiceFraming(390/844);
    const shot = (time, advice, viewer=self) => sceneFrame({...snapshot,self:viewer}, time, null,
      undefined, layout, '全厅', undefined, framing, {advice});
    const at = (frame,id) => frame.people.find(p=>p.id===id);
    const question = beginAdvice(presentation,null,null,53500);
    const row = shot(53500,question);
    const guide = shot(54600,question);
    assert.equal(guide.guideView,1);
    const localId = 'member-' + self.memberId;
    const seated = at(row,localId);
    const [x,y,z] = seated.position;
    assert.deepEqual(guide.eye,[x-.27*Math.sin(seated.angle),y+1.33,z+.27*Math.cos(seated.angle)]);
    const [gx,,gz] = at(guide,'hostess').position;
    assert.ok(Math.hypot(guide.eye[0]-gx,guide.eye[2]-gz)<.65);
    assert.ok(Math.abs(guide.target[0]-gx)<.01 && Math.abs(guide.target[2]-gz)<.06);
    for (const time of [53600,54000,54600,60000,60600]) {
      const turn = shot(time,question);
      assert.equal(at(turn,localId),undefined);
      assert.ok(turn.backstage.some(p=>p.id===localId && p.offstage));
    }
    assert.ok(at(shot(54600,question,observer),localId)?.seated);
    assert.deepEqual(shot(61000,question).eye,row.eye);
    assert.ok(at(shot(61000,question),localId)?.seated);
    assert.ok(shot(54000,question).guideView > 0 && shot(54000,question).guideView < 1);
    assert.deepEqual(shot(54600,question,observer).target,shot(53500,null,observer).target);
    assert.deepEqual(shot(54600,{...question,batchId:'old'}).target,row.target);
    assert.deepEqual(shot(61000,question).target,row.target);
    for (const id of candidates) {
      const advice = beginAdvice(presentation,question,id,55000);
      advice.until = 58000;
      const turning = shot(58500,advice);
      assert.ok(turning.guideView > 0 && turning.guideView < 1);
      assert.equal(at(turning,localId),undefined);
      assert.deepEqual(at(turning,id).position,at(row,id).position);
      const moving = shot(59310,advice), done = shot(60000,advice);
      assert.deepEqual(moving.target,row.target);
      assert.equal(at(moving,id).walkPhase,.5);
      assert.ok(at(moving,id).walking && !at(done,id).walking);
      assert.ok(Math.abs(Math.abs(at(done,id).position[0])-.76)<1e-6);
      for (const candidate of candidates) {
        if (id !== candidate) assert.deepEqual(at(done,candidate).position,at(row,candidate).position);
        assert.deepEqual(at(shot(60000,advice,observer),candidate).position,at(row,candidate).position);
      }
      const retry = beginAdvice(presentation,advice,null,60000);
      assert.deepEqual(at(shot(60000,retry),id).position,at(done,id).position);
      assert.deepEqual(at(shot(60950,retry),id).position,at(row,id).position);
      const chosen = {...self,companionId:id,chosenAt:59310};
      const after = sceneFrame({...room,self:chosen,members:[chosen,observer]},59310,presentation,
        undefined,layout,'全厅',undefined,framing,{advice});
      assert.deepEqual(at(after,id).position,at(moving,id).position);
    }
  }
});

test('果盘先停步再缓降，收手后向首位客人欠身问好，转身后才离开', () => {
  const table={startsAt:0,placedAt:7200,endsAt:15500};
  const at=ms=>frame({table},ms);
  const waiter=ms=>at(ms).people.find(p=>p.id==='waiter');
  assert.ok(waiter(4600).walking);
  for(const ms of [5800,6400,7200,8000,8750,9800,10400]){
    assert.equal(waiter(ms).walking,false);
    assert.deepEqual(waiter(ms).position,waiter(7200).position);
  }
  assert.ok(at(6000).tray[1]>at(6700).tray[1]);
  assert.ok(at(6700).tray[1]>at(7100).tray[1]);
  assert.ok(at(7190).tray[1]-layout.tray[1]<.0001);
  assert.ok(waiter(7200).bow>.6 && waiter(7200).grip===1);
  assert.equal(waiter(8000).grip,0);
  assert.ok(waiter(8700).active && waiter(8700).bow>.15);
  const {position:[x,,z],angle}=waiter(8700);
  const [gx,gz]=layout.seats[0].guest;
  assert.ok(Math.abs(Math.atan2(x-gx,gz-z)-angle)<.001);
  assert.ok(!waiter(9900).active && waiter(10700).walking);
  assert.equal(waiter(15500),undefined);
  for(const t of [7200,8600,10500,15500,30000]) assert.deepEqual(at(t).tray,layout.tray);
});

test('十席酒箱落地，先翻外盖再翻内盖，取瓶开盖后摆上桌，重连保留且不抢镜', () => {
  const table={startsAt:0,placedAt:7200,endsAt:15500};
  const beerCases=members.map(({slot},i)=>{
    const startsAt=16150+i*44000;
    return {slot,startsAt,placedAt:startsAt+8000,openedAt:startsAt+11050,servedAt:startsAt+15250,endsAt:startsAt+23500};
  });
  const at=(time,self=room.self,view)=>frame({table,beerCases,self},time,view);
  const unique=new Set();
  for(const [i,job] of beerCases.entries()){
    const {startsAt,placedAt,openedAt,servedAt,endsAt}=job;
    const box=time=>at(time).beerCases[i];
    assert.equal(box(startsAt-1),undefined);
    const carrying=at(startsAt+3000,members[i]);
    assert.ok(carrying.deliveryView);
    assert.equal(carrying.people.filter(p=>p.id==='waiter' && p.carrying).length,1);
    assert.ok(!at(placedAt,members[(i+1)%10]).deliveryView);
    assert.deepEqual(at(placedAt,members[i],'月洞').eye,[0,2.05,23]);
    const dropped=box(placedAt);
    assert.equal(dropped.outer,0);
    assert.equal(dropped.inner,0);
    assert.equal(dropped.position[1],0);
    assert.ok(Math.abs(dropped.position[2]-layout.seats[i].guest[1])<.6);
    unique.add(dropped.position.join());
    assert.ok(box(placedAt+1700).outer>2.9 && box(placedAt+1700).inner===0);
    assert.ok(box(openedAt).inner>2.8);
    const packed=box(openedAt).bottle;
    assert.ok(packed.position[1]<.02 && packed.cap);
    const lifted=box(openedAt+2000).bottle;
    assert.ok(lifted.position[1]>.95 && lifted.cap);
    const opened=box(openedAt+3200).bottle;
    assert.ok(opened.position[1]>.95 && !opened.cap);
    assert.equal(box(openedAt+2500).opener.cap,false);
    const removed=box(openedAt+3100);
    assert.ok(removed.opener.cap && removed.opener.position[1]>removed.bottle.position[1]+.3);
    assert.equal(box(servedAt).opener,undefined);
    assert.ok(at(openedAt+3200,members[i]).deliveryView);
    const served=box(servedAt);
    assert.deepEqual(served.position,dropped.position);
    assert.deepEqual(served.bottle.position,[Math.sign(layout.seats[i].guest[0])*2.84,.799,layout.seats[i].guest[1]+.20]);
    assert.equal(served.bottle.cap,false);
    assert.deepEqual(box(endsAt).bottle,served.bottle);
    assert.equal(at(endsAt).people.some(p=>p.id==='waiter'),false);
    assert.deepEqual(box(endsAt),box(beerCases.at(-1).endsAt+1000));
  }
  assert.equal(unique.size,10);
});

test('备用包厢沿地毯摆箱，十个位置都只把开好的酒放在长桌上',()=>{
  const table={startsAt:0,placedAt:7200,endsAt:15500};
  const beerCases=members.map(({slot},i)=>{
    const startsAt=16150+i*44000;
    return {slot,startsAt,placedAt:startsAt+8000,openedAt:startsAt+11050,servedAt:startsAt+15250,endsAt:startsAt+23500};
  });
  const shot=sceneFrame({...room,table,beerCases},beerCases.at(-1).endsAt,null,undefined,defaultLayout);
  assert.equal(new Set(shot.beerCases.map(b=>b.position.join())).size,10);
  for(const box of shot.beerCases){
    assert.equal(box.position[1],.1005);
    assert.equal(box.bottle.position[1],.813);
    assert.equal(box.bottle.cap,false);
  }
});

test('在途撤回沿来路抱箱离开，原桌无箱、下一桌的箱盖保持闭合',()=>{
  const table={startsAt:0,placedAt:7200,endsAt:15500};
  const beerCases=[
    {slot:1, startsAt:16150,placedAt:24150,openedAt:27200,returnAt:19150,endsAt:23000},
    {slot:2, startsAt:23650,placedAt:31650,openedAt:34700,endsAt:42950}
  ];
  const at=t=>frame({table,beerCases},t);
  const bearer=t=>at(t).people.find(p=>p.id==='waiter');
  assert.deepEqual(bearer(18150).position,bearer(21000).position);
  for(const ms of [19150,19400,20000,21000,22999]){
    assert.equal(bearer(ms).carrying,true);
    assert.equal(at(ms).beerCases[0].outer,0);
  }
  assert.deepEqual(at(23000).beerCases,[]);
  assert.deepEqual(at(25000).beerCases.map(b=>[b.slot,b.outer]),[[2,0]]);
});

test('已有果盘的包厢也提前备好少爷，慢端不显示悬空托盘或飞行中的酒箱', () => {
  const table = {startsAt:0,placedAt:7200,endsAt:15500};
  const beerCases = [1,2].map((slot,i) => {
    const startsAt = 16150 + i*20000;
    return {slot,startsAt,placedAt:startsAt+8000,openedAt:startsAt+11050,endsAt:startsAt+19300};
  });
  const at = (ms, journey='seated', ready=false) => sceneFrame({
    ...room, table, beerCases, self:{...room.self,journey,journeyAt:0}
  },ms,null,undefined,layout,'全厅',id=>id!=='waiter'||ready);
  for (const shot of [at(1200,'driving'),at(2500,'arrival'),at(7100,'arrival'),at(4900),at(19100),at(35900),at(65000)]) {
    assert.equal(shot.backstage.filter(p=>p.id==='waiter' && p.offstage).length,1);
    assert.ok(!shot.people.some(p=>p.id==='waiter'));
  }
  assert.equal(at(4900).tray,null);
  assert.deepEqual(at(8200).tray,layout.tray);
  assert.deepEqual(at(38600).beerCases.map(b=>b.slot),[1]);
  assert.ok(!at(38600).deliveryView);
  assert.equal(at(25600).beerCases[0].outer,0);
  assert.ok(at(27500).beerCases[0].inner>2.8);
  // Older snapshots do not include servedAt. Late models hide in-flight props.
  assert.equal(at(28800).beerCases[0].bottle,null);
  assert.ok(at(28800,'seated',true).beerCases[0].bottle.position[1]>.3);
  assert.equal(at(38600).beerCases[0].bottle.position[1],.799);
  const live=at(38600,'seated',true);
  assert.deepEqual(live.beerCases.map(b=>b.slot),[1,2]);
  assert.equal(live.people.filter(p=>p.id==='waiter').length,1);
  assert.ok(!live.backstage.some(p=>p.id==='waiter'));
});

test('管家加送的酒箱与欢迎酒并列，桌上三瓶各有位置',()=>{
  const table={startsAt:0,placedAt:7200,endsAt:15500};
  const beerCases=members.flatMap(({slot})=>[0,1,2].map(extra=>{
    const startsAt=16150+((slot-1)*3+extra)*44000;
    return {slot,extra,startsAt,placedAt:startsAt+8000,openedAt:startsAt+11050,servedAt:startsAt+15250,endsAt:startsAt+23500};
  }));
  for(const venue of [layout,defaultLayout]) {
    const boxes=sceneFrame({...room,table,beerCases},beerCases.at(-1).endsAt,null,undefined,venue).beerCases;
    assert.equal(new Set(boxes.map(b=>b.key)).size,30);
    assert.equal(new Set(boxes.map(b=>b.position.join())).size,30);
    assert.equal(new Set(boxes.map(b=>b.bottle.position.join())).size,30);
  }
});

test('佳丽已经入座时，管家通话中的安姐站在桌对面，挂断无残留',()=>{
  const snapshot={...room,table:{endsAt:10000},sofa:{id:'r',startsAt:10000,slot:1}};
  const at=live=>sceneFrame(snapshot,40000,null,undefined,layout,'全厅',undefined,undefined,
    {hostessVisit:{start:34000},live});
  const scene=at({hostess:true,talking:true});
  const hostess=scene.people.find(p=>p.id==='hostess');
  assert.ok(hostess.active && !hostess.seated);
  const [x,,z] = hostess.position;
  const [gx,gz] = layout.seats[0].guest;
  assert.ok(-Math.sin(hostess.angle)*(gx-x)+Math.cos(hostess.angle)*(gz-z)>0);
  assert.ok(scene.people.find(p=>p.id==='iris').seated);
  assert.equal(scene.guideView,1);
  assert.equal(at(null).people.find(p=>p.id==='hostess'),undefined);
});
