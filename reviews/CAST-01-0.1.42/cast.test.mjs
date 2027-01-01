import { test } from 'node:test';
import assert from 'node:assert/strict';
import { castGroups } from '../src/lounge-program.js';
import { choiceFraming, changleLayout as layout, defaultLayout } from '../src/scene-layout.js';
import { presentationFov } from '../src/babylon-renderer.js';
import { sceneFrame } from '../v2/scene-frame.js';

const members = Array.from({length: 10}, (_, i) => ({
  memberId: 'guest-' + i, avatarId: 'suit', slot: i + 1, journey: 'seated',
  companionId: i === 0 ? 'iris' : undefined, chosenAt: 0
}));
const room = {roomId: 'hall', self: members[0], members};
const frame = (props, time, view) => sceneFrame({...room, ...props}, time, null, undefined, layout, view);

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
