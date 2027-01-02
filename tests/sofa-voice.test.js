import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSofaVoice } from '../v2/sofa-voice.js';
import { createVoiceEntry } from '../v2/voice-entry.js';

function setup(t, permission) {
  const frames = [], reservations = [], nodes = [];
  const track = {readyState:'live', enabled:true, stop() { this.readyState = 'ended'; }};
  const stream = {getAudioTracks:()=>[track],getTracks:()=>[track]};
  const context = {
    state:'running', currentTime:0, resume:async()=>{}, audioWorklet:{addModule:async()=>{}},
    createGain:()=>({gain:{},connect(){}}), createMediaStreamSource:()=>({connect(){},disconnect(){}}),
    createBuffer:()=>({getChannelData:()=>new Float32Array(1), duration:0.1}),
    createBufferSource() {
      const source = {connect(){}, disconnect(){}, start(){}, stop(){ this.stopped = true; }};
      nodes.push(source);
      return source;
    },
    async close() { this.closed = true; }
  };
  const mic = {port:{close(){}}, disconnect(){}};
  const globals = {
    window:Object.assign(new EventTarget(),{AudioWorkletNode:true}), document:Object.assign(new EventTarget(),{hidden:false}),
    navigator:{mediaDevices:{getUserMedia:async () => { if (permission) await permission; return stream; }}},
    AudioContext:class { constructor() { return context; } },
    AudioWorkletNode:class { constructor() { return mic; } }
  };
  for (const [key,value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>old ? Object.defineProperty(globalThis,key,old) : delete globalThis[key]);
  }
  const local = {};
  const speech = {stop(){},play:async()=>{}};
  const chat = createSofaVoice({local, now:Date.now, paint(){}, volume:()=>.8, title:()=> '欧阳总',
    speech,voice:{reserveForChat(v){reservations.push(v);return true;}}});
  t.after(()=>chat.stop());
  chat.connection(msg => { frames.push(msg); return true; });
  chat.onChat({type:'chat.available'});
  return {local,chat,frames,reservations,track,context,mic,nodes,speech};
}

test('用户退出后才授予麦克风，立即释放设备且不开始云端会话', async t => {
  const permission = Promise.withResolvers();
  const {chat,track,frames,reservations,context} = setup(t,permission.promise);
  const start = chat.start('round');
  await new Promise(resolve=>setImmediate(resolve));
  chat.check(null);
  permission.resolve();
  await start;
  assert.equal(track.readyState,'ended');
  assert.ok(context.closed);
  assert.deepEqual(reservations,[true,false]);
  assert.deepEqual(frames,[]);
});

test('只在会话开始提交称呼，插话停止回放，掉线不重开，空闲时收到停用通知不再申请输入', async t => {
  const {chat,local,track,frames,mic,nodes} = setup(t);
  await chat.start('round');
  const event = (type,data) => chat.onChat({type:'chat.'+type,session:1,data});
  event('ready');
  event('reply');
  event('audio','AAA=');
  assert.deepEqual(frames,[{type:'chat.start',round:'round',session:1,resumeActions:true,social:true,callHostess:true,title:'欧阳总'}]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(track.enabled,true);
  assert.equal(nodes.length,1);
  event('speaking');
  assert.ok(nodes[0].stopped);
  chat.connection(null);
  assert.equal(track.readyState,'ended');
  assert.equal(local.live.status,'network');
  chat.connection(m=>frames.push(m));
  chat.onChat({type:'chat.available',blocked:'quota'});
  await chat.start('round');
  assert.equal(frames.length,1);
  assert.equal(local.available,false);
  assert.equal(local.live.status,'quota');
});

test('用户拒绝麦克风时不发送开始请求，真人通话可用', async t => {
  const denied = Promise.withResolvers();
  const {chat,local,frames,reservations} = setup(t,denied.promise);
  const start = chat.start('round');
  denied.reject(new DOMException('denied','NotAllowedError'));
  await start;
  assert.equal(local.live.status,'mic');
  assert.deepEqual(reservations,[true,false]);
  assert.deepEqual(frames,[]);
});

test('直接播云端称呼和正文，音频恢复后等所有分片播完才确认，打断不误报', async t => {
  const {chat,local,frames,nodes,context,speech} = setup(t);
  speech.play = async () => { throw new Error('offline voice unavailable'); };
  await chat.start('round');
  const event = (type,data) => chat.onChat({type:'chat.'+type,session:1,data});
  event('ready');
  context.state = 'interrupted';
  context.onstatechange();
  assert.equal(local.live.sound,'blocked');
  context.resume = async () => { context.state='running'; context.onstatechange(); };
  chat.resume();
  assert.equal(local.live.sound,undefined);
  event('reply',1);
  event('audio','/38=');
  event('audio','/38=');
  event('done');
  await new Promise(resolve=>setImmediate(resolve));
  nodes[0].onended();
  assert.equal(frames.length,1);
  nodes[1].onended();
  assert.deepEqual(frames.at(-1),{type:'chat.played',session:1,turn:1});
  event('reply',2);
  event('audio','/38=');
  event('done');
  await new Promise(resolve=>setImmediate(resolve));
  event('speaking');
  nodes[2].onended();
  assert.equal(frames.length,2);
  assert.equal(local.live.status,'speaking');
});

test('只有字幕或静音分片时提示无声，不切换到系统音色', async t => {
  const {chat,local,speech,nodes,track,frames} = setup(t);
  const text = [];
  speech.play = async (_,duration,line) => text.push(line);
  await chat.start('round');
  const event = (type,data) => chat.onChat({type:'chat.'+type,session:1,data});
  event('ready');
  event('reply',1);
  event('text','听听老歌');
  event('audio','AAA=');
  event('done');
  await new Promise(resolve=>setImmediate(resolve));
  nodes[0].onended();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(text,[]);
  assert.equal(local.live.status,'silent');
  event('reply',2);
  event('text','没音色');
  event('done');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(local.live.status,'silent');
  assert.ok(track.enabled);
  assert.equal(JSON.stringify(frames.slice(1)).includes('欧阳总'),false);
});

test('同时录放期间使用同一音频会话，不再调用本机朗读，仍可直接插话，退出还原', async t => {
  const {chat,context,frames,speech,mic,track,local} = setup(t);
  const session = navigator.audioSession = Object.assign(new EventTarget(),{type:'auto',state:'active'});
  const gains = [];
  context.createGain = () => {
    const node = {gain:{value:1}, connect(){}, disconnect(){}};
    gains.push(node);
    return node;
  };
  await chat.start('round');
  assert.equal(session.type,'play-and-record');
  const event = (type,data) => chat.onChat({type:'chat.'+type,session:1,data});
  event('ready');
  session.state = 'interrupted';
  session.dispatchEvent(new Event('statechange'));
  assert.equal(local.live.sound,'blocked');
  session.state = 'active';
  session.dispatchEvent(new Event('statechange'));
  assert.equal(local.live.sound,undefined);
  let read = 0;
  speech.play = async () => { read++; };
  event('reply',1);
  event('audio','/38=');
  assert.equal(track.enabled,true);
  assert.equal(gains.length,1);
  mic.port.onmessage({data:new ArrayBuffer(1280)});
  assert.equal(frames.at(-1).type,'chat.audio');
  assert.equal(read,0);
  chat.stop();
  assert.equal(session.type,'auto');
  assert.equal(track.readyState,'ended');
});

test('登录只授权一次，预连接期间不传话音，问候及连接两者均完成才解静音', async t => {
  for (const readyFirst of [true,false]) {
    const {chat,frames,track,mic,local,context} = setup(t);
    const entry = createVoiceEntry();
    assert.ok(await entry.prepare());
    assert.equal(track.enabled,false);
    assert.equal(frames.length,0);
    navigator.mediaDevices.getUserMedia = () => assert.fail('再次申请麦克风');
    await chat.start('r',entry);
    assert.equal(entry.take(),null);
    const ready = () => chat.onChat({type:'chat.ready',session:1});
    const greet = () => chat.listen('r');
    if (readyFirst) ready(); else greet();
    chat.listen('other');
    mic.port.onmessage({data:new ArrayBuffer(1280)});
    assert.deepEqual(frames,[{type:'chat.start',session:1,round:'r',resumeActions:true,social:true,callHostess:true,title:'欧阳总',afterGreeting:true,voicedToast:true}]);
    assert.equal(track.enabled,false);
    if (readyFirst) greet(); else ready();
    greet();
    assert.equal(track.enabled,true);
    assert.equal(local.live.status,'ready');
    mic.port.onmessage({data:new ArrayBuffer(1280)});
    assert.deepEqual(frames.map(m=>m.type),['chat.start','chat.listen','chat.audio']);
    chat.connection(null);
    assert.equal(track.readyState,'ended');
    assert.ok(context.closed);
    assert.equal(entry.ready,false);
  }
});

test('登录授权拒绝、后台、超时和主动取消都释放预留输入，迟到权限不能再激活', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  for (const reason of ['denied','hidden','cancel','late','expire']) {
    const pending = Promise.withResolvers();
    const {track,context,frames} = setup(t,pending.promise);
    const entry = createVoiceEntry();
    const preparing = entry.prepare();
    if (reason === 'denied') pending.reject(new DOMException('denied','NotAllowedError'));
    else if (reason === 'late') t.mock.timers.tick(20000);
    else pending.resolve();
    assert.equal(await preparing,!['denied','late'].includes(reason));
    if (reason === 'hidden') {
      document.hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    }
    if (reason === 'cancel') entry.cancel();
    if (reason === 'expire') t.mock.timers.tick(600000);
    if (reason === 'late') {
      pending.resolve();
      await new Promise(resolve=>setImmediate(resolve));
    }
    assert.ok(context.closed);
    if (reason !== 'denied') assert.equal(track.readyState,'ended');
    assert.equal(entry.take(),null);
    assert.equal(frames.length,0);
  }
});

test('敬酒语音先缓存，问候时按顺序播放，最后一个分片结束才开麦，后续不用系统朗读', async t => {
  const {chat,frames,track,mic,nodes,speech} = setup(t);
  const entry = createVoiceEntry();
  await entry.prepare();
  await chat.start('r',entry);
  const event = (type,data) => chat.onChat({type:'chat.'+type,session:1,data});
  const seat = {id:'r',greetingAt:4500,listenAt:8500};
  let reads = 0;
  speech.play = async () => { reads++; };
  event('greeting','/38=');
  event('greeting','/38=');
  event('ready',{greeting:true});
  chat.advanceGreeting(seat,4499);
  assert.equal(nodes.length,0);
  chat.advanceGreeting(seat,4500);
  chat.advanceGreeting(seat,4700);
  assert.equal(nodes.length,2);
  nodes[0].onended();
  chat.advanceGreeting(seat,8600);
  mic.port.onmessage({data:new ArrayBuffer(1280)});
  assert.equal(track.enabled,false);
  assert.equal(frames.length,1);
  nodes[1].onended();
  assert.equal(track.enabled,true);
  assert.equal(frames.at(-1).type,'chat.listen');
  assert.equal(frames.at(-1).greetingPlayed,true);
  event('reply',1);
  event('text','欧阳总，您好。');
  event('audio','/38=');
  assert.equal(nodes.length,3);
  assert.equal(reads,0);
});

test('称呼不符或网络迟到不播缓存，也不切到本机朗读，问候窗口结束并就绪后只开麦一次', async t => {
  for (const late of [false,true]) {
    const {chat,frames,track,nodes,speech} = setup(t);
    const entry = createVoiceEntry();
    await entry.prepare();
    await chat.start('r',entry);
    speech.play = () => assert.fail('不能改用本机音色');
    const seat = {id:'r',greetingAt:4500,listenAt:8500};
    chat.onChat({type:'chat.greeting',session:1,data:'/38='});
    const ready = () => chat.onChat({type:'chat.ready',session:1,data:{greeting:late}});
    if (!late) ready();
    chat.advanceGreeting(seat,4500);
    assert.equal(track.enabled,false);
    chat.advanceGreeting(seat,8500);
    if (late) {
      assert.equal(track.enabled,false);
      ready();
    }
    chat.advanceGreeting(seat,8700);
    assert.equal(track.enabled,true);
    assert.equal(nodes.length,0);
    assert.deepEqual(frames.map(m=>m.type),['chat.start','chat.listen']);
    chat.stop();
  }
});

test('问候中途被暂停仅尝试一次恢复，持续受阻则到期清掉缓存再开麦', async t => {
  const {chat,context,track,nodes,frames} = setup(t);
  const entry = createVoiceEntry();
  await entry.prepare();
  await chat.start('r',entry);
  const seat = {id:'r',greetingAt:4500,listenAt:8500};
  chat.onChat({type:'chat.greeting',session:1,data:'/38='});
  chat.onChat({type:'chat.ready',session:1,data:{greeting:true}});
  chat.advanceGreeting(seat,4500);
  let attempts = 0;
  context.resume = async () => { attempts++; };
  context.state = 'suspended';
  context.onstatechange();
  context.onstatechange();
  assert.equal(attempts,1);
  assert.equal(track.enabled,false);
  chat.advanceGreeting(seat,8500);
  assert.ok(nodes[0].stopped);
  nodes[0].onended();
  assert.equal(track.enabled,true);
  assert.deepEqual(frames.map(m=>m.type),['chat.start','chat.listen']);
});

test('本席独舞期间静音且不上传，回座只握手一次，原音轨等服务端确认才恢复', async t=>{
  const {chat,frames,track,mic,local,reservations}=setup(t);
  await chat.start('r');
  assert.equal(frames[0].resumeActions,true);
  const event = (type,data)=>chat.onChat({type:'chat.'+type,session:1,data});
  event('ready');
  const snap = {self:{journey:'seated',companionId:'luna',voiceActionId:'solo'},sofa:{id:'r'},
    show:{id:'solo',solo:true,segments:[{companionId:'luna'}]}};
  chat.check(null,snap);
  assert.equal(track.enabled,false);
  assert.equal(track.readyState,'live');
  assert.equal(local.live.status,'performing');
  event('reply',5);
  event('text','迟到的内容');
  mic.port.onmessage({data:new ArrayBuffer(1280)});
  assert.equal(frames.length,1);
  event('resumed','solo');
  assert.equal(track.enabled,false);
  const step={phase:'voice',id:'r'};
  const back={...snap,show:null,self:{...snap.self,soloReturn:{endedAt:55000,skipped:false}}};
  chat.check(step,back);
  chat.check(step,back);
  assert.deepEqual(frames.slice(1),[{type:'chat.resume',session:1,actionId:'solo'}]);
  event('resumed','wrong');
  assert.equal(track.enabled,false);
  event('resumed','solo');
  assert.equal(track.enabled,true);
  assert.equal(local.live.status,'ready');
  mic.port.onmessage({data:new ArrayBuffer(1280)});
  assert.equal(frames.at(-1).type,'chat.audio');
  assert.deepEqual(reservations,[true]);
});

test('独舞时主动停止、后台或掉线，回座和迟到回执均不得重开输入',async t=>{
  for(const reason of ['stop','hidden','disconnect','other'])await t.test(reason,async t=>{
    const {chat,track,frames}=setup(t);
    await chat.start('r');
    chat.onChat({type:'chat.ready',session:1});
    const snap = {self:{journey:'seated',companionId:'luna',voiceActionId:reason==='other'?null:'solo'},sofa:{id:'r'},
      show:{id:'solo',solo:true,segments:[{companionId:reason==='other'?'iris':'luna'}]}};
    chat.check(null,snap);
    if(reason==='stop')chat.stop();
    if(reason==='hidden'){document.hidden=true;chat.check(null,snap);document.hidden=false;}
    if(reason==='disconnect')chat.connection(null);
    chat.check({phase:'voice',id:'r'},{...snap,show:null});
    chat.onChat({type:'chat.resumed',session:1,data:'solo'});
    assert.equal(track.readyState,'ended');
    assert.ok(!frames.some(f=>f.type==='chat.resume'));
  });
});

test('输入电平仅补偿较轻语音，保留静音和高峰，音频包长与发送节拍不变',async()=>{
  const {runInNewContext}=await import('node:vm');
  const {readFile}=await import('node:fs/promises');
  const source=await readFile(new URL('../v2/sofa-mic.js',import.meta.url),'utf8');
  const packets=[];
  let mic;
  runInNewContext(source,{
    sampleRate:48000,AudioWorkletProcessor:class {port={postMessage:data=>packets.push(new Int16Array(data))}},
    registerProcessor:(_,ctor)=>{mic=new ctor();}
  });
  for(const value of [0,.001,.012,.95,-1,0]) {
    const input=new Float32Array(128).fill(value);
    for(let i=0;i<15;i++) mic.process([[input]]);
  }
  assert.equal(packets.length,6);
  assert.ok(packets.every(p=>p.length===640));
  assert.ok(packets[0].every(n=>n===0));
  assert.ok(packets[1].every(n=>n===32));
  assert.ok(packets[2].at(-1)>1000 && packets[2].at(-1)<=1965);
  assert.ok(packets[3].every(n=>n===31129));
  assert.ok(packets[4].every(n=>n===-32768));
  assert.ok(packets[5].every(n=>n===0));
});

test('安姐说完且百炼就绪才听一句，答完静音，原麦克风可接续敬酒', async t => {
  for (const choice of ['now','later']) {
    const {chat,frames,track,context,mic,reservations} = setup(t);
    const entry = createVoiceEntry();
    t.after(entry.cancel);
    await entry.prepare();
    const question = Promise.withResolvers();
    const answers = [];
    await chat.offer.start(entry,12000,question.promise,result => answers.push(result));
    assert.deepEqual(frames,[{type:'chat.start',session:1,offerAt:12000}]);
    const ready = () => chat.onChat({type:'chat.ready',session:1});
    if (choice === 'now') ready();
    assert.equal(track.enabled,false);
    question.resolve();
    await new Promise(resolve => setImmediate(resolve));
    if (choice === 'later') {
      assert.equal(track.enabled,false);
      ready();
    }
    assert.equal(track.enabled,true);
    assert.equal(frames[1].type,'chat.listen');
    mic.port.onmessage({data:new ArrayBuffer(1280)});
    assert.equal(frames.at(-1).type,'chat.audio');
    chat.onChat({type:'chat.thinking',session:1});
    assert.equal(track.enabled,false);
    const result = {type:'chat.offer',session:1,data:choice};
    chat.onChat(result);
    chat.onChat(result);
    assert.deepEqual(answers,[choice]);
    assert.deepEqual(reservations,[true,false]);
    assert.ok(entry.ready && !context.closed);
    await chat.start('toast',entry);
    assert.equal(frames.at(-1).session,2);
    assert.equal(frames.at(-1).afterGreeting,true);
    assert.equal(track.enabled,false);
  }
});

test('听答最多八秒，断线、撤回、按钮抢先或超时均不处理迟到语音', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  for (const reason of ['timeout','disconnect','cancel','button','unclear']) {
    const {chat,track,frames} = setup(t);
    const entry = createVoiceEntry();
    t.after(entry.cancel);
    await entry.prepare();
    await chat.offer.start(entry,1000,Promise.resolve(),()=>assert.fail('旧答复'));
    chat.onChat({type:'chat.ready',session:1});
    assert.ok(track.enabled);
    if (reason === 'timeout') t.mock.timers.tick(8000);
    if (reason === 'disconnect') chat.connection(null);
    if (reason === 'cancel') entry.cancel();
    if (reason === 'button') chat.offer.stop();
    if (reason === 'unclear') chat.onChat({type:'chat.end',session:1,reason});
    assert.equal(track.enabled,false);
    chat.onChat({type:'chat.offer',session:1,data:'now'});
    assert.equal(frames.filter(m=>m.type==='chat.listen').length,1);
    entry.cancel();
  }
});

test('安姐还没说完就切后台或取消，之后收到就绪也不收音', async t => {
  for (const reason of ['hidden','cancel','interrupted']) {
    const {chat,track,frames,context,mic} = setup(t);
    const entry = createVoiceEntry();
    t.after(entry.cancel);
    await entry.prepare();
    const speech = Promise.withResolvers();
    await chat.offer.start(entry,7000,speech.promise,()=>assert.fail('过期结果'));
    if (reason === 'hidden') {
      document.hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      document.hidden = false;
    } else if (reason === 'cancel') entry.cancel();
    else context.state = 'interrupted';
    speech.resolve();
    await new Promise(resolve => setImmediate(resolve));
    chat.onChat({type:'chat.ready',session:1});
    mic.port.onmessage({data:new ArrayBuffer(1280)});
    assert.equal(track.enabled,false);
    assert.deepEqual(frames.map(m=>m.type),['chat.start','chat.stop']);
    if (reason !== 'interrupted') assert.equal(track.readyState,'ended');
    entry.cancel();
  }
});

test('管家开场结束后才上传，主动挂断即静音并归还入口授权',async t=>{
  const {chat,track,frames,nodes,local,mic}=setup(t);
  const entry=createVoiceEntry();
  t.after(entry.cancel);
  await entry.prepare();
  await chat.hostess(entry);
  assert.deepEqual(frames,[{type:'chat.start',session:1,role:'hostess',consent:true}]);
  const event=(type,data)=>chat.onChat({type:'chat.'+type,session:1,data});
  event('greeting','AQI=');
  event('ready',{greeting:true,caption:'您好，我是安姐。'});
  assert.equal(track.enabled,false);
  assert.equal(local.live.text,'您好，我是安姐。');
  mic.port.onmessage({data:new ArrayBuffer(1280)});
  assert.equal(frames.length,1);
  nodes[0].onended();
  assert.equal(track.enabled,true);
  assert.equal(frames.at(-1).type,'chat.listen');
  assert.equal(local.live.hostess,true);
  event('speaking');
  event('reply',1);
  event('text','我来安排。');
  event('done');
  assert.equal(frames.at(-1).type,'chat.played');
  chat.stop();
  assert.ok(entry.ready);
  assert.equal(track.enabled,false);
  assert.equal(frames.at(-1).type,'chat.stop');
  assert.equal(local.live,null);
});

test('安姐到席多轮需要单独选择，授权撤回后旧问候无法接通或重开',async t=>{
  const {chat,frames,track}=setup(t);
  const entry=createVoiceEntry();
  t.after(entry.cancel);
  await entry.prepare();
  await chat.hostess(entry,7000);
  await chat.hostess(undefined,7000);
  assert.deepEqual(frames,[]);
  entry.hostess=true;
  await chat.hostess(entry,7000);
  assert.deepEqual(frames,[{type:'chat.start',session:1,role:'hostess',offerAt:7000,consent:true}]);
  assert.equal(track.enabled,false);
  entry.cancel();
  chat.onChat({type:'chat.ready',session:1,data:{greeting:true,caption:'晚上好'}});
  await chat.hostess(entry,7000);
  assert.deepEqual(frames.map(f=>f.type),['chat.start','chat.stop']);
  assert.equal(track.readyState,'ended');
});

test('转接复用本席麦克风，走到跟前并问完才听，不重放旧会话', async t => {
  t.mock.timers.enable({apis:['setTimeout','Date'],now:5000});
  const {chat,frames,track,nodes,local,mic}=setup(t);
  await chat.start('r');
  navigator.mediaDevices.getUserMedia=()=>assert.fail('不应重新申请');
  chat.onChat({type:'chat.ready',session:1});
  const oldInput=mic.port.onmessage;
  chat.onChat({type:'chat.hostess',session:1});
  chat.onChat({type:'chat.hostess',session:1});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(track.enabled,false);
  assert.equal(local.live.hostess,true);
  assert.deepEqual(frames[1],{type:'chat.start',role:'hostess',session:2,consent:true});
  chat.onChat({type:'chat.end',session:1});
  chat.onChat({type:'chat.greeting',session:2,data:'/38='});
  chat.onChat({type:'chat.ready',session:2,data:{greeting:true,caption:'我在，需要什么？'}});
  assert.equal(nodes.length,0);
  t.mock.timers.tick(1700);
  assert.equal(nodes.length,1);
  mic.port.onmessage({data:new ArrayBuffer(1280)});
  assert.equal(frames.length,2);
  nodes[0].onended();
  assert.equal(track.enabled,true);
  assert.equal(frames[2].type,'chat.listen');
  oldInput({data:new ArrayBuffer(1280)});
  assert.equal(frames.length,3);
  chat.stop();
  assert.equal(track.readyState,'ended');
  assert.equal(local.paused,true);
});

// Synthetic pulses exercise the local matcher without retaining customer audio.
function pulse(push,reverse=false,volume=5000) {
  const events=[];
  for (let i=0; i<26; i++) {
    const pcm=Int16Array.from({length:640},(_,j)=>{
      const t=(i*640+j)/16000;
      return t>=.6 ? 0 : volume*Math.sin(2*Math.PI*((reverse?2500:330)*t+(reverse?-1:1)*2170*t*t/1.2));
    });
    const event=push(pcm.buffer);
    if (event) events.push(event);
  }
  return events;
}

test('本机匹配需要两次一致的样本，拒绝长声、静音和反向音，清除后不能唤醒', async ()=>{
  const {createWakeWord}=await import('../v2/wake-word.js');
  const d=createWakeWord();
  for (let i=0;i<100;i++) assert.equal(d.push(new Int16Array(640).fill(500).buffer),undefined);
  assert.deepEqual(pulse(d.push,false,0),[]);
  assert.deepEqual(pulse(d.push),['again']);
  assert.deepEqual(pulse(d.push,true),['retry']);
  assert.deepEqual(pulse(d.push),['again']);
  assert.deepEqual(pulse(d.push,false,2000),['armed']);
  assert.deepEqual(pulse(d.push,true),[]);
  assert.deepEqual(pulse(d.push),['wake']);
  d.clear();
  assert.deepEqual(pulse(d.push),['again']);
});

test('独立勾选才待命，命中时销毁本机输入，问候结束前零上传，挂断不重启',async t=>{
  const {createHostessWake}=await import('../v2/hostess-wake.js');
  const {frames,chat,track,mic,nodes}=setup(t);
  const states=[];
  const wake=createHostessWake({voice:{reserveForChat:()=>true},eligible:()=>true,change:s=>states.push(s),
    call:device=>chat.hostess(device)});
  t.after(()=>wake.stop());
  await wake.start(false);
  assert.equal(wake.active,false);
  assert.deepEqual(states,[]);
  await wake.start(true);
  const localInput=mic.port.onmessage;
  for (let i=0;i<2;i++) pulse(data=>localInput({data}));
  assert.equal(states.at(-1),'armed');
  assert.equal(track.enabled,true);
  assert.deepEqual(frames,[]);
  pulse(data=>localInput({data}));
  assert.equal(track.enabled,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(frames,[{type:'chat.start',role:'hostess',session:1,consent:true}]);
  chat.onChat({type:'chat.greeting',session:1,data:'/38='});
  chat.onChat({type:'chat.ready',session:1,data:{greeting:true,caption:'我在呢'}});
  assert.equal(track.enabled,false);
  assert.equal(frames.length,1);
  nodes[0].onended();
  pulse(data=>localInput({data}));
  assert.deepEqual(frames.map(m=>m.type),['chat.start','chat.listen']);
  chat.stop();
  wake.ended();
  assert.equal(wake.active,false);
  assert.equal(track.readyState,'ended');
});

test('待命被中断立即停麦，迟到权限和旧输入不能重启',async t=>{
  const {createHostessWake}=await import('../v2/hostess-wake.js');
  for (const reason of ['hidden','pagehide','cancel','seat','permission','timeout','busy']) await t.test(reason,async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const permission=Promise.withResolvers();
    const {track,mic,frames}=setup(t,reason==='permission'?permission.promise:undefined);
    let eligible=true;
    const wake=createHostessWake({eligible:()=>eligible,change(){},voice:{reserveForChat:()=>reason!=='busy'},
      call:()=>assert.fail('不能唤醒')});
    const preparing=wake.start(true);
    if (reason==='permission') { wake.stop(); permission.resolve(); }
    await preparing;
    if (reason==='busy') return assert.equal(wake.active,false);
    if (reason==='hidden') { document.hidden=true; document.dispatchEvent(new Event('visibilitychange')); }
    if (reason==='pagehide') window.dispatchEvent(new Event('pagehide'));
    if (reason==='cancel') wake.stop();
    if (reason==='seat') eligible=false;
    if (reason==='timeout') t.mock.timers.tick(20000);
    if (mic.port.onmessage) for (let i=0;i<3;i++) pulse(data=>mic.port.onmessage({data}));
    assert.equal(wake.active,false);
    assert.equal(track.readyState,'ended');
    assert.deepEqual(frames,[]);
  });
});
