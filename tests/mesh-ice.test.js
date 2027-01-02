import test from 'node:test';
import assert from 'node:assert/strict';
import { negotiateIce } from '../v2/mesh-ice.js';

function fixture(offerer,incremental=true) {
  const messages=[], applied=[], notices=[];
  let active=true, gathered=0;
  const offer={type:'offer',sdp:'a=ice-ufrag:abc\r\n'};
  const answer={type:'answer',sdp:'a=ice-ufrag:xyz\r\n'};
  const candidate={candidate:'candidate:1',sdpMid:'0'};
  const pc={
    signalingState:'stable',
    async createOffer(options) { if (options?.iceRestart) applied.push('restart'); return offer; },
    async createAnswer() { return answer; },
    async setLocalDescription(value) {
      this.localDescription={...value,toJSON:()=>({...value,sdp:'full'})};
      this.signalingState=value.type==='offer'?'have-local-offer':'stable';
      this.onicecandidate?.({candidate:{candidate:candidate.candidate,toJSON:()=>candidate}});
    },
    async setRemoteDescription(value) {
      this.signalingState=value.type==='offer'?'have-remote-offer':'stable';
      applied.push(value.type);
    },
    getTransceivers:()=>[{receiver:{track:{kind:'audio'}},sender:{replaceTrack:async()=>{}}}],
    async addIceCandidate(value) { applied.push(value.candidate); }
  };
  const ice=negotiateIce({peer:{pc},offerer,incremental,media:{gather:async()=>{gathered++;}},
    live:()=>active,send:m=>messages.push(m),notify:m=>notices.push(m)});
  return {pc,ice,offer,answer,candidate,messages,applied,notices,close:()=>{active=false;},count:()=>gathered};
}

test('SDP before candidates, duplicate offers and candidates are ignored, previous rounds cannot update a restart',async()=>{
  const f=fixture(false);
  const sdp={type:'voice.signal',round:0,sdp:f.offer};
  const ice={type:'voice.ice',round:0,candidate:f.candidate};
  await Promise.all([sdp,ice,ice,sdp].map(f.ice.receive));
  assert.deepEqual(f.applied,['offer','candidate:1']);
  assert.deepEqual(f.messages.map(m=>m.type),['voice.signal','voice.ice']);
  assert.equal(f.count(),0);
  await f.ice.restart();
  assert.deepEqual(f.messages.at(-1),{type:'voice.restart',round:0});
  const delayed=f.ice.restart;
  await f.ice.receive({...sdp,round:1});
  await delayed();
  assert.equal(f.messages.filter(m=>m.type==='voice.restart').length,1);
  await f.ice.receive(ice);
  await f.ice.receive({...sdp,round:3});
  await f.ice.receive({...ice,round:1});
  assert.deepEqual(f.applied,['offer','candidate:1','offer','candidate:1']);
  assert.deepEqual(f.notices,[]);
});

test('only the offerer initiates one restart per generation, early or stale answers cannot enter the next round',async()=>{
  const f=fixture(true);
  const answer={type:'voice.signal',round:0,sdp:f.answer};
  await f.ice.receive(answer);
  await Promise.all([f.ice.restart(),f.ice.receive({type:'voice.restart',round:0})]);
  await f.ice.receive(answer);
  await f.ice.receive({...answer,round:2});
  await f.ice.receive({...answer,round:1});
  assert.deepEqual(f.applied,['answer','restart','answer']);
  assert.deepEqual(f.messages.map(m=>m.round),[0,0,1,1]);
  f.pc.onicecandidate({candidate:{candidate:'old',toJSON:()=>({usernameFragment:'previous'})}});
  assert.equal(f.messages.length,4);
});

test('close during async description prevents answer, queued ICE and late sends',async()=>{
  const f=fixture(false);
  f.pc.setRemoteDescription=async()=>{ f.close(); };
  await Promise.all([f.ice.receive({type:'voice.signal',round:0,sdp:f.offer}),
    f.ice.receive({type:'voice.ice',round:0,candidate:f.candidate})]);
  assert.deepEqual(f.applied,[]);
  assert.deepEqual(f.messages,[]);
});

test('legacy partner waits for complete SDP and does not send incremental signals',async()=>{
  const f=fixture(false,false);
  await f.ice.receive({type:'voice.signal',sdp:f.offer});
  assert.equal(f.count(),1);
  assert.deepEqual(f.messages,[{type:'voice.signal',sdp:{type:'answer',sdp:'full'}}]);
  assert.equal(f.ice.restart,null);
});

test('短断连恢复取消计时，持续断连只重启单个对端，超时才轮换整个会话', async t=>{
  const {createVoiceTransport}=await import('../v2/mesh-voice.js');
  const {VoiceSession}=await import('../src/voice.js');
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  const messages=[];
  class Peer {
    signalingState='stable';
    connectionState='connected';
    iceConnectionState='connected';
    addTransceiver() { return {sender:{}}; }
    async createOffer(options={}) {
      if (options.iceRestart) this.restarts=(this.restarts??0)+1;
      return {type:'offer',sdp:'sdp'};
    }
    async setLocalDescription() { this.signalingState='have-local-offer'; }
    async setRemoteDescription() { this.signalingState='stable'; }
    addIceCandidate() {}
    close() { this.connectionState='closed'; }
    state(value) {
      this.connectionState=this.iceConnectionState=value;
      this.onconnectionstatechange();
      this.oniceconnectionstatechange();
    }
  }
  const old=Object.getOwnPropertyDescriptor(globalThis,'isSecureContext');
  Object.defineProperty(globalThis,'isSecureContext',{configurable:true,value:true});
  t.after(()=>old?Object.defineProperty(globalThis,'isSecureContext',old):delete globalThis.isSecureContext);
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({iceServers:[]})}));
  t.mock.timers.enable({apis:['setTimeout']});
  const media=new VoiceSession({onStatus(){}});
  media.PeerConnection=Peer;
  const transport=createVoiceTransport(media,{memberId:'a',roomId:'room',listening(){},notify(){},resetInput(){}});
  t.after(()=>transport.dispose());
  transport.onConnection(m=>messages.push(m));
  transport.listen();
  await settle();
  const joined=()=>messages.filter(m=>m.type==='voice.join');
  assert.equal(joined()[0].ice,1);
  const toSession=joined()[0].session;
  for (const from of ['b','c']) {
    const route={from,fromSession:from.repeat(32),toSession};
    transport.onSignal({...route,type:'voice.peer',ice:1});
    transport.onSignal({...route,type:'voice.signal',round:0,sdp:{type:'answer'}});
  }
  await settle();
  const b=media.peers.get('b').pc, c=media.peers.get('c').pc;
  b.state('disconnected');
  t.mock.timers.tick(1400);
  b.state('connected');
  t.mock.timers.tick(8000);
  await settle();
  assert.equal(b.restarts,undefined);
  b.state('disconnected');
  t.mock.timers.tick(1500);
  await settle();
  assert.equal(b.restarts,1);
  assert.equal(c.restarts,undefined);
  assert.equal(c.connectionState,'connected');
  transport.onSignal({type:'voice.signal',from:'b',fromSession:'b'.repeat(32),toSession,round:1,sdp:{type:'answer'}});
  await settle();
  b.state('connected');
  t.mock.timers.tick(6000);
  assert.equal(joined().length,1);
  b.state('failed');
  t.mock.timers.tick(250);
  await settle();
  assert.equal(b.restarts,2);
  t.mock.timers.tick(6000);
  await settle();
  assert.equal(joined().length,2);
  assert.equal(b.connectionState,'closed');
  assert.equal(c.connectionState,'closed');
  assert.equal(b.onicecandidate,null);
  // Persistent failure through successive generations must still stop at
  // three automatic session rotations. Explicit rejoin resets the budget.
  for (let attempt=1; attempt<=3; attempt++) {
    const route={from:'b',fromSession:'b'.repeat(32),toSession:joined().at(-1).session};
    transport.onSignal({...route,type:'voice.peer',ice:1});
    transport.onSignal({...route,type:'voice.signal',round:0,sdp:{type:'answer'}});
    await settle();
    const pc=media.peers.get('b').pc;
    pc.state('failed');
    t.mock.timers.tick(250);
    await settle();
    assert.equal(pc.restarts,attempt<3 ? 1 : undefined);
    t.mock.timers.tick(6000);
    await settle();
    assert.equal(joined().length,Math.min(4,attempt+2));
  }
  transport.listen();
  await settle();
  assert.equal(joined().length,5);
});
