import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { sessions } from '../server/voice-sessions.js';
import { compare } from '../experiments/livekit/stats.js';
import { handleRequest } from '../scripts/server-handler.mjs';

function fixture(overrides = {}) {
  const grants = [], removed = [], stops = [];
  const pilot = sessions({
    issue:async (room,id,mode) => {
      grants.push({room,id,mode});
      return 'test-'+id;
    },
    revoke:async (room,id) => removed.push({room,id}),
    stop:() => stops.push(true),
    ...overrides
  });
  function page(memberId,roomId='room') {
    const client = {memberId,roomId};
    const messages = [];
    const send = payload => pilot.signal(client,payload,m => messages.push(m),() => !client.closed);
    const join = (session=randomUUID(), previous=null, mode='listen') => {
      send({session,mode,previous,type:'voice.sfu.join'});
      return session;
    };
    return {client,send,join,messages};
  }
  return {pilot,grants,removed,stops,page};
}

test('试点按房间隔离，只给请求连接发授权，重复请求与无效模式不再签发', async () => {
  const {pilot,page,grants} = fixture();
  const a = page('a'), b = page('b'), c = page('c','second');
  const first = a.join();
  a.join(first);
  b.join(undefined,null,'mic');
  c.join();
  c.join(undefined,null,'camera');
  await pilot.drain();
  assert.equal(grants.length,3);
  const ready = a.messages.filter(m => m.type === 'voice.sfu.ready');
  assert.equal(ready.length,1);
  assert.equal(a.messages.at(-1).roster.length,2);
  assert.deepEqual(c.messages.at(-1).roster.map(p=>p.memberId),['c']);
  assert.equal(new Set(grants.map(g=>g.room)).size,2);
  assert.equal(new Set(grants.map(g=>g.id)).size,3);
  assert.ok(!JSON.stringify([...b.messages,...c.messages]).includes(ready[0].token));
  assert.ok(a.messages.filter(m=>m.roster).every(m=>!JSON.stringify(m).includes('test-')));
  c.send({type:'voice.join',session:randomUUID()});
  assert.equal(c.messages.at(-1).type,'voice.sfu.closed');
});

test('接管与权限切换逐次撤销，旧代的离开和重复加入不能清退新页', async () => {
  const {pilot,page,grants,removed} = fixture();
  const a = page('same'), b = page('same');
  const first = a.join();
  const second = a.join(undefined,first,'mic');
  const third = b.join();
  a.join(first);
  a.join(undefined,second);
  a.send({type:'voice.leave',fromSession:second});
  pilot.leave(a.client);
  await pilot.drain();
  assert.deepEqual(grants.map(g=>g.mode),['listen','mic','listen']);
  assert.deepEqual(removed.map(r=>r.id),grants.slice(0,2).map(g=>g.id));
  assert.ok(a.messages.some(m=>m.type==='voice.replaced' && m.toSession===second));
  assert.equal(b.messages.at(-1).toSession,third);
  pilot.leave(b.client);
  await pilot.drain();
  assert.equal(removed[2].id,grants[2].id);
});

test('签发等待期间失去席位，迟到的授权只撤销不下发', async () => {
  const gate = Promise.withResolvers();
  const {pilot,page,removed} = fixture({issue:()=>gate.promise});
  const a = page('a');
  a.join();
  await setImmediate();
  a.client.closed = true;
  pilot.leave(a.client);
  gate.resolve('late');
  await pilot.drain();
  assert.equal(a.messages.length,0);
  assert.equal(removed.length,1);
});

test('清退失败立即停止隔离服务，排队和后续请求均不能取得新授权', async () => {
  const {pilot,page,grants,stops} = fixture({revoke:async()=>{throw Error('failed');}});
  const a = page('a'), b = page('b');
  const first = a.join();
  b.join();
  a.join(undefined,first,'mic');
  a.join();
  await assert.rejects(pilot.drain(),/isolated/);
  b.join();
  assert.deepEqual(stops,[true]);
  assert.equal(grants.length,2);
  assert.equal(b.messages.at(-1).type,'voice.sfu.closed');
});

test('比较按每端音频增量校验，只听端不发送，重复、冻结或换连接不能凑齐方向', () => {
  const row = (n, talk) => ({
    time:n*1000,pcs:1,task:n*.01,rtt:[1],sent:n*2000,received:n*3000,
    outbound:talk ? {mic:n*50} : {},
    inbound:talk ? {} : {fromA:{packets:n*5,bytes:n*100,lost:n,jitter:2}}
  });
  const start=[row(1,true),row(1,false)], end=[row(2,true),row(2,false)];
  const r=compare(start,end,1,true);
  assert.ok(r.complete);
  assert.equal(r.publisherKbps,16);
  assert.equal(r.totalDownKbps,48);
  assert.equal(r.lost,1);
  assert.equal(r.taskMsPerSec,10);
  end[1].inbound.duplicate=end[1].inbound.fromA;
  start[1].inbound.duplicate=start[1].inbound.fromA;
  assert.ok(!compare(start,end,1,true).complete);
  delete start[1].inbound.duplicate;
  end[1].inbound.fromA.packets=5;
  assert.ok(!compare(start,end,1,true).complete);
  end[0].sent=0;
  assert.throws(()=>compare(start,end,1,true),/Unstable/);
});

test('常规站点不可读取试点客户端、服务端、配置或 SDK', async () => {
  for (const url of ['/lab-sdk.js','/experiments/livekit/server.mjs','/experiments/livekit/package-lock.json',
    '/experiments/livekit/relay.mjs','/experiments/livekit/stress.mjs','/experiments/livekit/performance.js',
    '/experiments/livekit/visitors.mjs','/docs/acceptance/2026-12-17-voice-stress.json',
    '/experiments/livekit/diagnostics.js','/experiments/livekit/handoff.mjs',
    '/experiments/livekit/capture-probe.mjs','/docs/acceptance/2026-12-17-voice-endurance.json',
    '/v2/lab-sfu.js','/v2/lab-mesh.js','/experiments/livekit/switch.mjs',
    '/experiments/livekit/switch-voice.js','/experiments/livekit/switchboard.js',
    '/docs/acceptance/2026-12-17-voice-transition.json',
    '/experiments/livekit/livekit-voice.js','/server/voice-sessions.js','/server/livekit.js','/server/livekit-handshake.js','/experiments/livekit/sessions.js']) {
    let status;
    await handleRequest({url,method:'GET'},{writeHead(code){status=code;},end(){}});
    assert.equal(status,404,url);
  }
});

test('切换媒体时保留本地偏好，最终离房时清除偏好', async () => {
  const { createVoiceTransport } = await import('../v2/livekit-voice.js');
  const retained = [];
  const media = { peers:new Map(), setMonitoring(){}, retainMembers(ids){retained.push([...ids]);} };
  const first = createVoiceTransport(media,{});
  first.update({members:[{memberId:'a'}]});
  await first.dispose({keepPreferences:true});
  assert.deepEqual(retained,[['a']]);
  const second = createVoiceTransport(media,{});
  await second.dispose();
  assert.deepEqual(retained,[['a'],[]]);
});

test('订阅需要房间与媒体双重映射，换轨后忽略旧事件，重连后恢复并清理', async t => {
  const { EventEmitter } = await import('node:events');
  const { createVoiceTransport } = await import('../v2/livekit-voice.js');
  const rooms = [], sent = [], played = [];
  class Room extends EventEmitter {
    remoteParticipants = new Map();
    constructor() { super(); rooms.push(this); }
    async connect(url,token,options) { this.options = options; }
    async disconnect() { this.closed = true; }
  }
  globalThis.LivekitClient = {Room,RoomEvent:new Proxy({}, {get:(_,name)=>name})};
  t.after(()=>delete globalThis.LivekitClient);
  const media = {
    peers:new Map(), report(){}, setMonitoring(){}, retainMembers(){},
    closePeer(id){this.peers.delete(id);},
    attachTrack(peer,track){played.push(track);}
  };
  const voice = createVoiceTransport(media, {memberId:'self',listening(){},notify(){},resetInput(){}});
  t.after(()=>voice.dispose());
  voice.onConnection(msg=>sent.push(msg));
  voice.listen();
  const toSession = sent[0].session;
  voice.onSignal({type:'voice.sfu.ready',toSession:'old'});
  assert.equal(rooms.length,0);
  voice.onSignal({type:'voice.sfu.ready',toSession});
  await setImmediate();
  const [room] = rooms;
  assert.equal(room.options.autoSubscribe,false);
  const make = source => ({source,track:{mediaStreamTrack:{readyState:'live'}},
    isSubscribed:true,setSubscribed(value){this.isDesired=value;}});
  const mic = make('microphone'), other = make('screen_share_audio');
  room.remoteParticipants.set('peer',{identity:'peer',audioTrackPublications:new Map([[1,mic],[2,other]])});
  room.emit('TrackPublished');
  await setImmediate();
  assert.equal(mic.isDesired,false);
  voice.onSignal({type:'voice.sfu.roster',toSession,roster:[{identity:'peer',memberId:'a'}]});
  assert.equal(played.length,0);
  voice.update({members:[{memberId:'a'}]});
  assert.ok(mic.isDesired);
  assert.equal(other.isDesired,false);
  assert.equal(played.length,1);
  mic.track = make('microphone').track;
  room.emit('TrackSubscribed');
  room.emit('TrackUnsubscribed');
  await setImmediate();
  assert.equal(played.length,2);
  assert.equal(media.peers.get('a').remote,mic.track);
  room.emit('Reconnecting');
  assert.equal(media.peers.size,0);
  room.emit('Reconnected');
  assert.equal(played.length,3);
  voice.onConnection(null);
  assert.equal(media.peers.size,0);
  assert.ok(room.closed);
  room.emit('Reconnected');
  assert.equal(played.length,3);
});
