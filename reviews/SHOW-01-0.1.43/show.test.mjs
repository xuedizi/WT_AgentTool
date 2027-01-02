import test from 'node:test';
import assert from 'node:assert/strict';
import { energeticTracks } from '../src/background-catalog.js';
import { startShow, confirmShowAudio } from '../server/show.js';
import { sceneFrame } from '../v2/scene-frame.js';
import { v2Files } from '../scripts/public-assets.mjs';

const members = ['luna', 'iris', 'coco'].map((companionId, i) => ({
  memberId: 'guest-' + i,
  journey: 'seated',
  slot: i + 1,
  companionId,
  chosenAt: 1000,
  avatarId: ['suit', 'casual', 'street'][i]
}));
const room = { roomId: 'room-a', members, self: { memberId: 'guest-0', journey: 'seated' } };

test('贝贝独舞加时覆盖全部曲目，双人舞保持原长，重复就绪不再延长',()=>{
  for (const partner of [undefined,'guest-1']) {
    const show=startShow(100,new Set(['beibei']),partner);
    const seg=show.segments[0];
    assert.equal(seg.durationMs,partner ? 24000 : 31000);
    for(const song of energeticTracks)
      assert.ok(song.durationMs-song.danceOffsetMs>=seg.durationMs,song.id);
    const audio={showId:show.id,trackId:seg.trackId};
    assert.ok(confirmShowAudio(show,audio,seg.kioskAt));
    assert.equal(confirmShowAudio(show,audio,seg.kioskAt+50),false);
    assert.equal(show.endsAt,seg.danceAt+seg.durationMs+(partner ? 9000 : 1200));
  }
});

test('轮舞仅延长贝贝的舞段，发布清单包含两份舞台模块', () => {
  const cast = new Set(['luna', 'iris', 'coco', 'beibei']);
  const show = startShow(100, cast);
  assert.deepEqual(show.segments.map(s => s.companionId), [...cast]);
  for (const seg of show.segments) {
    const duet = startShow(100, new Set([seg.companionId]), 'guest-1');
    assert.equal(seg.durationMs, seg.companionId === 'beibei' ? 31000 : duet.segments[0].durationMs);
  }
  for (const file of ['beibei-dance.js', 'dress-toss.js']) assert.ok(v2Files.includes(file));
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
