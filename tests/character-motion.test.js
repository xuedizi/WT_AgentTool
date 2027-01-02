import test from 'node:test';
import assert from 'node:assert/strict';
import { motionFrame, walkingLeg, danceCycle } from '../src/character-motion.js';

const walk = (x,angle=0) => ({id:'luna',position:[x,0,0],walking:true,action:'walk',angle});
test('步频跟随路程，暂停不踏步，帧率不改变同一路段的步相',()=>{
  function sample(hz) {
    const state = {};
    let pose;
    for(let i=0;i<=hz;i++) pose=motionFrame(state,walk(i*.9/hz),10+i/hz);
    const still=motionFrame(state,walk(.9),11.05);
    assert.equal(still.motion.cycle,pose.motion.cycle);
    return pose.motion.cycle;
  }
  assert.ok(Math.abs(sample(30)-sample(60))<1e-8);
  assert.ok(sample(60)>.5);
});

test('支撑脚相对地板静止，摆动脚抬起，弯膝后脚掌保持平稳',()=>{
  const z=[];
  for(let i=0;i<=60;i++){
    const cycle=i/120;
    const leg=walkingLeg(cycle,.8);
    const shin=leg.hip+leg.knee;
    const height=.8-leg.drop-.4*(Math.cos(leg.hip)+Math.cos(shin));
    assert.ok(Math.abs(height)<1e-6);
    assert.ok(Math.abs(shin+leg.ankle)<1e-6);
    z.push(1.12*cycle-.4*(Math.sin(leg.hip)+Math.sin(shin)));
  }
  assert.ok(Math.max(...z)-Math.min(...z)<1e-6);
  assert.ok(walkingLeg(.75,.8).knee>walkingLeg(.25,.8).knee);
});

test('转身取短弧，后台恢复立即对齐新快照，指定步相与原始快照不被改写',()=>{
  const state={};
  motionFrame(state,walk(0,3.1),0);
  const p={...walk(.03,-3),walkPhase:.7};
  const next=motionFrame(state,p,.016);
  assert.ok(Math.abs(next.angle-3.1)<.14);
  assert.equal(next.walkPhase,.7);
  assert.equal(p.angle,-3);
  assert.equal(motionFrame(state,walk(6,-1),10).angle,-1);
});

test('多人同席呼吸与眨眼错开，舞蹈循环锁定同一乐拍',()=>{
  const a=motionFrame({},walk(0),1), b=motionFrame({},{...walk(0),id:'guest-1'},1);
  assert.notEqual(a.motion.offset,b.motion.offset);
  for(const beats of [4,16]){
    assert.equal(danceCycle(Math.PI*beats,beats),.5);
    assert.equal(danceCycle(Math.PI*2*beats,beats),0);
  }
});

test('双人舞两人均从坐垫前沿起身，在前沿停步后才屈膝回座',async()=>{
  const {sceneFrame}=await import('../v2/scene-frame.js');
  const {changleLayout}=await import('../src/scene-layout.js');
  for(const slot of [5,6]){
    const self={memberId:'g',slot,journey:'seated',companionId:'coco',chosenAt:0,avatarId:'suit'};
    const segment={companionId:'coco',bpm:112,startsAt:10000,kioskAt:20000,walkAt:21000,
      danceAt:23000,returnAt:44000,endsAt:53000};
    const snapshot={self,members:[self],sofa:{id:'s',slot,startsAt:2000},
      show:{id:'show',partnerId:'g',segments:[segment]}};
    for(const id of ['coco','member-g']){
      const actor=ms=>sceneFrame(snapshot,ms,null,undefined,changleLayout).people.find(p=>p.id===id);
      const x=ms=>Math.abs(actor(ms).position[0]);
      assert.ok(x(10000)-x(10460)>.4);
      assert.ok(x(52480)<x(52740) && x(52740)<x(53000));
      assert.ok(Math.abs(actor(52740).sitAmount-.5)<1e-5);
      assert.ok(Math.abs(x(52999)-x(53000))<.001);
      assert.equal(actor(53000).seated,true);
    }
  }
});

test('双人舞在进出标记间靠近再分开，重进直接恢复拍点，窄屏保持相同站位',async()=>{
  const {sceneFrame}=await import('../v2/scene-frame.js');
  const {changleLayout,choiceFraming}=await import('../src/scene-layout.js');
  const members=['a','c'].map((memberId,i)=>({memberId,slot:i+1,journey:'seated',chosenAt:0,
    companionId:i?'iris':'coco',avatarId:'suit'}));
  const segment={companionId:'coco',bpm:112,startsAt:10000,kioskAt:20000,walkAt:21000,
    danceAt:23000,returnAt:37000,endsAt:46000};
  const show={id:'show',partnerId:'c',segments:[segment]};
  const frame=(ms,index=0)=>sceneFrame({self:members[index],members,show,sofa:{id:'s',slot:1,startsAt:1000}},
    ms,null,undefined,changleLayout,'全厅',undefined,choiceFraming(index?390/820:16/9));
  const actors=f=>f.people.filter(p=>p.choreo?.duet);
  const gap=f=>{
    const [a,b]=actors(f);
    return Math.hypot(...a.position.map((n,i)=>n-b.position[i]));
  };
  const start=frame(23000), close=frame(30125), end=frame(36999), phone=frame(30125,1);
  assert.ok(gap(start)>1.7 && gap(end)>1.7);
  assert.ok(gap(close)>.29 && gap(close)<.42);
  assert.equal(actors(close)[0].choreo.duet.hold,1);
  assert.deepEqual(actors(close),actors(phone));
  assert.ok(phone.eye[2]>close.eye[2] && close.eye[2]<start.eye[2]);
  assert.equal(actors(frame(37000)).length,0);
  segment.waitingForPlayback=true;
  assert.equal(actors(frame(30125)).length,0);
});

test('双人舞随曲目拍速同步，第二个十六拍换人先抬手，间奏后接回近身舞步',async()=>{
  const {duetPose}=await import('../v2/duet-motion.js');
  const at=(count,bpm=120)=>duetPose([0,0,1.96],
    {danceAt:0,returnAt:32000,danceElapsedMs:count*60000/bpm,bpm},2);
  const first=at(8), next=at(24);
  assert.equal(first.companion.choreo.groove.lift,1);
  assert.equal(first.guest.choreo.groove.lift,0);
  assert.equal(next.guest.choreo.groove.lift,1);
  assert.equal(next.companion.choreo.groove.lift,0);
  assert.deepEqual(at(10,100).guest.choreo,at(10).guest.choreo);
  assert.ok(at(10).open>.99);
  assert.equal(at(15).guest.choreo.duet.embrace,1);
  for(const count of [16,32]){
    const before=at(count-.001),after=at(count+.001);
    assert.ok(Math.abs(before.guest.angle-after.guest.angle)<.01);
    assert.ok(Math.abs(before.guest.choreo.groove.bounce-after.guest.choreo.groove.bounce)<.01);
  }
});
