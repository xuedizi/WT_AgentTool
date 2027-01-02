import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountVoice } from '../v2/voice.js';

test('ICE recovery rotates sessions with bounded backoff, manual retry, and cleanup', async t => {
  const nodes = [];
  const connections = [];
  const createElement = () => {
    const node = { append() {}, remove() {}, setAttribute() {} };
    nodes.push(node);
    return node;
  };
  class Peer {
    constructor() { connections.push(this); }
    close() { this.connectionState = 'closed'; }
  }
  const globals = { document:{createElement}, isSecureContext:true, RTCPeerConnection:Peer };
  for (const [key,value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>old ? Object.defineProperty(globalThis,key,old) : delete globalThis[key]);
  }
  const metrics=[];
  t.mock.method(globalThis,'fetch',async(path,opts)=>{
    if (path.endsWith('/voice-metrics')) metrics.push(JSON.parse(opts.body));
    return {ok:true,status:200,json:async()=>({iceServers:[]})};
  });
  t.mock.timers.enable({apis:['setTimeout']});
  const ui = mountVoice(createElement(),'room','z');
  const sessions = [];
  ui.onConnection(msg=>{ if (msg.type==='voice.join') sessions.push(msg.session); });
  const listen = nodes.find(n=>n.textContent==='收听');
  const settle = ()=>new Promise(resolve=>setImmediate(resolve));
  listen.onclick();
  await settle();
  function failPeer(){
    ui.onSignal({type:'voice.peer',from:'a',fromSession:'a'.repeat(32),toSession:sessions.at(-1)});
    const pc = connections.at(-1);
    pc.connectionState = 'connected';
    pc.getStats = async()=>new Map([
      ['t',{type:'transport',selectedCandidatePairId:'p'}],
      ['p',{localCandidateId:'l',remoteCandidateId:'r'}],
      ['l',{candidateType:'relay',address:'private network address'}],
      ['r',{candidateType:'host'}]
    ]);
    pc.onconnectionstatechange();
    pc.connectionState = 'failed';
    pc.onconnectionstatechange();
    pc.oniceconnectionstatechange();
    return pc;
  }
  for(const [index,delay] of [1000,2000,4000].entries()){
    const pc = failPeer();
    t.mock.timers.tick(delay-1);
    assert.equal(sessions.length,index+1);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(sessions.length,index+2);
    assert.equal(pc.connectionState,'closed');
  }
  failPeer();
  t.mock.timers.tick(60000);
  await settle();
  assert.equal(sessions.length,4);
  assert.ok(nodes.some(n=>n.textContent?.includes('可点击')));
  listen.onclick();
  await settle();
  assert.equal(new Set(sessions).size,5);
  failPeer();
  ui.dispose();
  t.mock.timers.tick(60000);
  await settle();
  assert.equal(sessions.length,5);
  assert.ok(metrics.some(m=>m.status==='connected' && m.route==='relay'));
  const first = metrics.find(m=>m.status==='started');
  assert.ok(metrics.some(m=>m.attemptId===first.attemptId && m.status==='failed'));
  for (const metric of metrics) {
    assert.equal(metric.peerId,'a');
    assert.deepEqual(Object.keys(metric).sort(),['attemptId','peerId','route','status']);
  }
});

test('开麦后设备中断可再开，退房后才返回的授权立即释放', async t => {
  const nodes = [];
  const createElement = () => {
    const node = { append() {}, remove() {}, setAttribute() {} };
    nodes.push(node);
    return node;
  };
  const track = {stop() { this.stopped = true; }};
  const live = {getAudioTracks: () => [track], getTracks: () => [track]};
  let resolve, requests = 0;
  const globals = {
    document:{createElement}, isSecureContext:true, RTCPeerConnection:class {},
    navigator:{mediaDevices:{getUserMedia: async () => ++requests === 1 ? live : new Promise(r => { resolve = r; })}}
  };
  for (const [key,value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>old ? Object.defineProperty(globalThis,key,old) : delete globalThis[key]);
  }
  const ui = mountVoice(createElement(),'room','me');
  const mic = nodes.find(n => n.textContent === '开麦');
  await mic.onclick();
  assert.equal(mic.textContent, '静音');
  assert.equal(ui.reserveForChat(true),false);
  assert.ok(nodes.find(n => n.textContent === '测试扬声器').disabled);
  track.onended();
  assert.ok(track.stopped);
  assert.equal(mic.textContent, '开麦');
  assert.ok(nodes.some(n => n.textContent?.includes('麦克风已断开')));
  const late = {stop() { this.stopped = true; }};
  assert.ok(ui.reserveForChat(true));
  assert.equal(mic.disabled,true);
  assert.equal(nodes.find(n=>n.textContent==='测试麦克风').disabled,true);
  assert.ok(ui.reserveForChat(false));
  assert.equal(mic.disabled,false);
  const opening = mic.onclick();
  assert.equal(ui.reserveForChat(true),false);
  ui.dispose();
  resolve({getTracks: () => [late]});
  await opening;
  assert.ok(late.stopped);
});

test('开麦无法读取设备时保留只听提示和重试入口，重新开麦可恢复', async t => {
  const nodes = [];
  const createElement = () => {
    const node = {append(){},remove(){},setAttribute(){}};
    nodes.push(node);
    return node;
  };
  const track = {stop() { this.stopped=true; }};
  let attempts=0;
  const globals = {
    document:{createElement},isSecureContext:true,RTCPeerConnection:class {},
    navigator:{mediaDevices:{getUserMedia:async () => {
      if (++attempts===1) throw new DOMException('busy','NotReadableError');
      return {getAudioTracks:()=>[track],getTracks:()=>[track]};
    }}}
  };
  for (const [key,value] of Object.entries(globals)) {
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>old ? Object.defineProperty(globalThis,key,old) : delete globalThis[key]);
  }
  const ui=mountVoice(createElement(),'room','me');
  const mic=nodes.find(n=>n.textContent==='开麦');
  await mic.onclick();
  assert.ok(nodes.some(n=>n.textContent?.includes('设备占用') && n.textContent.includes('仅收听')));
  assert.equal(mic.disabled,false);
  await mic.onclick();
  assert.equal(mic.textContent,'静音');
  assert.ok(!nodes.some(n=>n.textContent?.includes('设备占用')));
  ui.dispose();
  assert.ok(track.stopped);
});
