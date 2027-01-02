import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setImmediate} from 'node:timers/promises';
import * as adapter from '../v2/livekit-voice.js';

function setup(t,loaded=true) {
  const sent=[],messages=[],rooms=[],nodes=[],ready=[];
  t.mock.timers.enable({apis:['setTimeout']});
  const doc=globalThis.document=new EventEmitter();
  doc.addEventListener=doc.on;
  doc.removeEventListener=doc.off;
  doc.head={append:node=>nodes.push(node)};
  doc.createElement=tag=>({tag,relList:{supports:()=>true},remove(){}});
  class Room extends EventEmitter {
    remoteParticipants=new Map();
    constructor(){super();rooms.push(this);}
    connect(){return new Promise((resolve,reject)=>Object.assign(this,{resolve,reject}));}
    async disconnect(){this.closed=true;}
    localParticipant={publishTrack:async()=>{this.published=true;}};
  }
  const install=()=>{globalThis.LivekitClient={Room,RoomEvent:new Proxy({},{get:(_,k)=>k}),Track:{Source:{Microphone:'microphone'}}};};
  if(loaded) install();
  const media={peers:new Map(),report(){},retainMembers(){},setMonitoring(){}};
  const voice=adapter.createVoiceTransport(media,{memberId:'a',notify:text=>messages.push(text),
    listening:session=>ready.push(session),resetInput(){}});
  voice.onConnection(msg=>sent.push(msg));
  const joins=()=>sent.filter(m=>m.type==='voice.sfu.join');
  const grant=(toSession=joins().at(-1).session)=>voice.onSignal({type:'voice.sfu.ready',toSession});
  const tick=async n=>{t.mock.timers.tick(n);await setImmediate();};
  t.after(()=>{voice.dispose();delete globalThis.document;delete globalThis.LivekitClient;});
  return {voice,joins,grant,tick,ready,messages,rooms,sent,nodes,install,media,doc};
}

test('只听入场共享预热。下载 27 秒不占用授权或连接时间，连点只加入一次',async t=>{
  const {voice,joins,grant,tick,nodes,install,rooms,ready}=setup(t,false);
  adapter.prepareVoice();
  adapter.prepareVoice();
  voice.listen();voice.listen();
  assert.equal(nodes.length,1);
  await tick(27000);
  assert.equal(joins().length,0);
  nodes[0].onload();install();nodes[1].onload();
  await tick(0);
  assert.equal(joins().length,1);
  grant();grant();
  await tick(20000);
  assert.equal(rooms.length,1);
  rooms[0].resolve();await tick(0);
  assert.deepEqual(ready,[joins()[0].session]);
});

test('SDK 超时后只重试一次，不签发凭据，失败后可手动重试',async t=>{
  const {voice,joins,tick,nodes,install,messages}=setup(t,false);
  voice.listen();
  const late=nodes[0].onload;
  await tick(30000);late();
  await tick(1000);
  assert.equal(nodes.length,2);
  assert.match(nodes[1].href,/retry=/);
  nodes[1].onerror();await tick(0);await tick(60000);
  assert.equal(nodes.length,2);
  assert.equal(joins().length,0);
  assert.match(messages.at(-1),/重新收听/);
  voice.listen();nodes[2].onload();install();nodes[3].onload();await tick(0);
  assert.equal(joins().length,1);
});

test('信令失败时合并重复点击，以 previous 换取新授权且旧回执无效',async t=>{
  const {voice,joins,grant,tick,rooms,ready}=setup(t);
  voice.listen();grant();
  rooms[0].reject(Error('offline'));await tick(0);
  voice.listen();await tick(1000);
  assert.equal(joins().length,2);
  assert.equal(joins()[1].previous,joins()[0].session);
  assert.notEqual(joins()[1].session,joins()[0].session);
  grant(joins()[0].session);grant();
  assert.equal(rooms.length,2);
  rooms[1].resolve();await tick(0);
  assert.deepEqual(ready,[joins()[1].session]);
});

test('25 秒授权超时重试一次，耗尽后离开，显式拒绝不重试',async t=>{
  const {voice,joins,tick,sent}=setup(t);
  voice.listen();await tick(25000);await tick(1000);
  assert.equal(joins().length,2);
  await tick(25000);await tick(10000);
  assert.equal(sent.at(-1).type,'voice.leave');
  voice.listen();
  voice.onSignal({type:'voice.sfu.closed',toSession:joins().at(-1).session});
  await tick(60000);
  assert.equal(joins().length,3);
});

for(const action of ['隐藏','接管','断线','离房']) test(action+'取消重试，迟到回执不能接通',async t=>{
  const {voice,joins,grant,tick,doc,rooms,ready}=setup(t);
  voice.listen();grant();await tick(25000);
  if(action==='隐藏'){doc.hidden=true;doc.emit('visibilitychange');doc.hidden=false;}
  if(action==='接管')voice.onSignal({type:'voice.replaced',toSession:joins()[0].session});
  if(action==='断线')voice.onConnection(null);
  if(action==='离房')voice.dispose();
  rooms[0].resolve();await tick(10000);
  assert.equal(joins().length,1);
  assert.equal(ready.length,0);
});

test('重试期间切换为开麦，旧只听不能覆盖，关麦后不再发布',async t=>{
  const {voice,joins,grant,tick,media,rooms}=setup(t);
  voice.listen();grant();rooms[0].reject(Error());await tick(0);
  const track={readyState:'live'};
  media.stream={getAudioTracks:()=>[track]};
  await voice.setTrack(track);await tick(2000);
  assert.deepEqual(joins().map(m=>m.mode),['listen','mic']);
  assert.equal(joins()[1].previous,joins()[0].session);
  grant();await voice.setTrack(null);rooms[1].resolve();await tick(0);
  assert.equal(rooms[1].published,undefined);
  assert.equal(joins().at(-1).mode,'listen');
});

test('已开麦切后台只降级一次，不重开麦或自动重试',async t=>{
  const {voice,joins,grant,tick,media,rooms,doc}=setup(t);
  const track={readyState:'live'};
  media.stream={getAudioTracks:()=>[track]};
  await voice.setTrack(track);grant();rooms[0].resolve();await tick(0);
  assert.ok(rooms[0].published);
  doc.hidden=true;doc.emit('visibilitychange');
  await voice.setTrack(null);
  assert.deepEqual(joins().map(m=>m.mode),['mic','listen']);
  assert.equal(joins()[1].previous,joins()[0].session);
  doc.hidden=false;grant();rooms[1].reject(Error());await tick(0);await tick(2000);
  assert.equal(joins().length,2);
});

for (const status of [401,403]) test('LiveKit 拒绝 '+status+'，只为失效凭据换发一次',async t=>{
  const {voice,joins,grant,tick,rooms}=setup(t);
  voice.listen();grant();
  rooms[0].emit('Disconnected');
  rooms[0].reject(Object.assign(Error(),{reasonName:'NotAllowed',status}));
  await tick(0);await tick(1000);
  assert.equal(joins().length,status===401?2:1);
  if(status===401) assert.equal(joins()[1].previous,joins()[0].session);
});

test('离开后 SDK 预热完成不得发起语音授权',async t=>{
  const {voice,nodes,install,joins,tick}=setup(t,false);
  adapter.prepareVoice();voice.listen();voice.dispose();
  nodes[0].onload();install();nodes[1].onload();await tick(0);
  assert.equal(joins().length,0);
});

test('媒体连接失败只输出阶段和重试信息，不暴露异常详情',async t=>{
  const {voice,grant,tick,rooms}=setup(t);
  const log=t.mock.method(console,'warn',()=>{});
  voice.listen();grant();
  rooms[0].emit('SignalConnected');
  rooms[0].reject(Error('private detail'));
  await tick(0);
  assert.deepEqual(log.mock.calls.map(c=>c.arguments),[['LiveKit','media','initial']]);
});
