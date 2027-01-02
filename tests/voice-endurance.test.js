import test from 'node:test';
import assert from 'node:assert/strict';
import { playback,stage,inspect } from '../experiments/livekit/diagnostics.js';
import { mobileMetrics } from '../experiments/livekit/performance.js';
import { channel } from '../experiments/livekit/relay.mjs';

const ready = {ws:true, capture:'live', connected:1, sending:true, receiving:9,
  attached:9, unique:9, playing:9, errors:0};

test('定位首个失败环节，采集失败即使回落只听也不能计为开麦成功', async () => {
  assert.equal(stage(ready,9),'ready');
  for (const [bad,reason] of [
    [{ws:false},'signalling'],[{capture:'NotReadableError',sending:false},'capture'],
    [{connected:0},'connection'],[{sending:false},'publication'],[{receiving:5},'reception'],
    [{attached:8},'attachment'],[{unique:8},'attachment'],[{playing:7},'playback'],[{errors:1},'playback']
  ]) assert.equal(stage({...ready,...bad},9),reason);
  const group = {pages:Array.from({length:10},()=>({evaluate:async()=>ready}))};
  const next = {pages:[...group.pages]};
  next.pages[6]={evaluate:async()=>({...ready,capture:'NotReadableError',sending:false})};
  const [failure]=await inspect([group,next]);
  assert.equal(failure.room,2);
  assert.equal(failure.seat,7);
  assert.equal(failure.reason,'capture');
});

test('已关闭的连接、重复挂载和无播放数据的元素不算完整音频', t => {
  const live = () => ({kind:'audio',readyState:'live',muted:false});
  const a=live(), b=live();
  const pc = {connectionState:'connected',getReceivers:()=>[{track:a},{track:b}],
    getSenders:()=>[{track:live()}]};
  const audio = track => ({readyState:4,srcObject:{getAudioTracks:()=>[track]}});
  const elements=[audio(a),audio(a)];
  for (const [name,value] of Object.entries({
    window:{connections:[pc,{connectionState:'closed'}],roomSocket:{readyState:1},micResult:'live'},
    document:{querySelectorAll:()=>elements}
  })) {
    const original=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value});
    t.after(()=>original ? Object.defineProperty(globalThis,name,original) : delete globalThis[name]);
  }
  assert.equal(stage(playback(),2),'attachment');
  elements[1]={...audio(b),readyState:1};
  assert.equal(stage(playback(),2),'playback');
  elements[1].readyState=4;
  assert.equal(stage(playback(),2),'ready');
  b.muted=true;
  assert.equal(stage(playback(),2),'reception');
});

test('切网阻断双向数据报并独立计数，恢复后不继承阻断', () => {
  const outage = channel('offline',1);
  for (const up of [true,false,false]) assert.equal(outage.schedule(up,256,0),null);
  assert.deepEqual(outage.counts,{blockedUp:1,blockedDown:2});
  assert.equal(channel('clean',1).schedule(false,256,0),0);
});

test('单独计算渲染页面的负载，拒绝计数回退和场景停帧', () => {
  const a={time:100,frame:22,sent:1000,received:2000,task:.5};
  const b={time:2100,frame:72,sent:11000,received:82000,task:1};
  assert.deepEqual(mobileMetrics(a,b),{fps:25,upKbps:40,downKbps:320,taskMsPerSec:250});
  for (const bad of [{time:0},{frame:22},{sent:0},{received:0},{task:0}])
    assert.throws(()=>mobileMetrics(a,{...b,...bad}),/mobile counters/);
});
