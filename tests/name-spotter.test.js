import test from 'node:test';
import assert from 'node:assert/strict';
import {nameSegments,matchPhones} from '../v2/name-spotter.js';
import {listenNames} from '../v2/role-names.js';
import {features,fallingTail} from '../v2/name-features.js';
import {verifyNameAssets} from '../scripts/verify-name-assets.mjs';
import {handleRequest} from '../scripts/server-handler.mjs';

test('本机模型、字表、运行库及许可通过摘要核验，仅公开白名单',async()=>{
  assert.ok(await verifyNameAssets()>0);
  for (const [path,status,mime] of [
    ['/v2/name-worker.js',200,'text/javascript'],['/vendor/kws-encoder.onnx',200,'application/octet-stream'],
    ['/vendor/ort-wasm-simd-threaded.wasm',200,'application/wasm'],['/vendor/ort.wasm.min.mjs',200,'text/javascript'],
    ['/vendor/ort.wasm.min.mjs.map',404],['/vendor/other.onnx',404],['/vendor/test.wav',404]
  ]) {
    let result;
    await handleRequest({method:'HEAD',url:path},{writeHead(code,headers){result={code,headers};},end(){}});
    assert.equal(result.code,status,path);
    if (mime) assert.equal(result.headers['Content-Type'].split(';')[0],mime);
  }
});

test('拼音只接受完整呼叫与明确指令，保留声调与公开确认边界',()=>{
  for (const [phrase,name] of [
    ['ān j iě','安姐'],['ān j iě h é l ù n à','安姐和露娜'],['l ù n à','露娜'],['ài l ì','艾莉'],['k ě k ě','可可'],['b èi b èi','贝贝'],
    ['q iē d ào k ě k ě','可可'],['q ǐng k ě k ě g ōng k āi h uí d á','公开问可可'],
    ['h uí b āo j iān k āi m ài','回包间开麦'],['q uè r èn k āi m ài','确认开麦']
  ]) assert.equal(matchPhones(phrase.split(' ')),name);
  for (const phrase of ['ān j ié','k ě k ǒu','b ēi b ēi','b ù y ào j iào ān j iě','l ù n à n ǐ h ǎo','r àng k ě k ě l ù n à'])
    assert.equal(matchPhones(phrase.split(' ')),undefined);
  const silence=features(new Float32Array(640),45);
  assert.ok(silence.length===3600 && silence.every(x=>Number.isFinite(x) && x<0));
});

const sound=new Int16Array(640).fill(2000).buffer;
const quiet=new Int16Array(640).buffer;
function feed(push,frames=12) {
  const result=[];
  for(let i=0;i<frames+10;i++) {
    const output=push(i<frames?sound:quiet);
    if (output) result.push(output);
  }
  return result;
}
test('静默后才输出一次，噪声、长句尾部及重置前的半句不参与推理',()=>{
  const segment=nameSegments();
  assert.deepEqual(feed(segment.push,2),[]);
  assert.deepEqual(feed(segment.push,100),[]);
  assert.equal(feed(segment.push).length,1);
  for(let i=0;i<10;i++) segment.push(sound);
  segment.reset();
  assert.deepEqual(feed(segment.push,0),[]);
  assert.equal(feed(segment.push).length,1);
});
test('启动时已有连续底噪，仍能在第一句呼叫后断句',()=>{
  const segment=nameSegments(),noise=new Int16Array(640).fill(480).buffer;
  for (let i=0;i<50;i++) assert.equal(segment.push(noise),undefined);
  for (let i=0;i<12;i++) assert.equal(segment.push(sound),undefined);
  for (let i=0;i<7;i++) assert.equal(segment.push(noise),undefined);
  assert.ok(segment.push(noise) instanceof Float32Array);
});
function setup(t) {
  const old=globalThis.window,worker=globalThis.Worker;
  t.after(()=>{
    if(old) globalThis.window=old;else delete globalThis.window;
    if(worker) globalThis.Worker=worker;else delete globalThis.Worker;
  });
  const state={jobs:[],calls:[]};
  globalThis.Worker=class {
    constructor(){state.worker=this;}
    postMessage(job){state.jobs.push(job);}
    terminate(){state.stopped=true;}
  };
  globalThis.window={Worker,WebAssembly,AudioWorkletNode:class{}};
  const source={async packets(local,push){
    assert.equal(local,true);
    state.push=push;
    return ()=>{state.detached=true;};
  }};
  state.listener=listenNames(source,x=>state.calls.push(x),()=>{},()=>state.echo,()=>state.peer);
  state.listener.start();
  return state;
}
test('播放回声、解绑、换通话和关麦后拒绝迟到或重复的推理结果',async t=>{
  const s=setup(t);
  assert.equal(s.listener.mode,'checking');
  assert.equal(s.push,undefined);
  await s.worker.onmessage({data:{ready:true}});
  assert.equal(s.listener.mode,'local');
  s.echo=true;
  feed(s.push);
  assert.equal(s.jobs.length,0);
  s.echo=false;
  const result=()=>s.worker.onmessage({data:{id:s.jobs.at(-1).id,command:'贝贝'}});
  feed(s.push);
  s.listener.reset();
  await result();
  assert.deepEqual(s.calls,[]);
  feed(s.push);
  await result();await result();
  assert.deepEqual(s.calls,['贝贝']);
  feed(s.push);
  s.listener.close();
  await result();
  assert.deepEqual(s.calls,['贝贝']);
  assert.ok(s.detached && s.stopped);
});
test('启动点名时关麦，即使稍后麦克风处理器就绪也立即释放',async t=>{
  const s=setup(t);
  const ready=s.worker.onmessage({data:{ready:true}});
  s.listener.close();
  await ready;
  assert.ok(s.detached && s.stopped);
  assert.equal(s.listener.mode,'closed');
});

test('起始已有起伏的背景声，识别近讲后仍可听下一声，静音后恢复低声检测',()=>{
  const segment=nameSegments();
  const push=level=>segment.push(new Int16Array(640).fill(level).buffer);
  const bed=i=>[380,720,620,480,330,790][i%6];
  for (let i=0;i<52;i++) assert.equal(push(bed(i)),undefined);
  for (let n=0;n<2;n++) {
    for (let i=0;i<11;i++) assert.equal(push(3200),undefined);
    for (let i=0;i<7;i++) assert.equal(push(bed(i)),undefined);
    assert.ok(push(520) instanceof Float32Array);
    assert.equal(segment.noisy,true);
  }
  for (let i=0;i<10;i++) push(0);
  for (let i=0;i<10;i++) push(450);
  for (let i=0;i<7;i++) push(0);
  assert.ok(push(0) instanceof Float32Array);
  assert.equal(segment.noisy,false);
});

test('尾音存疑只提示一次，换名、无匹配、换绑及回声使前一次点名失效',async t=>{
  const s=setup(t);
  t.after(()=>s.listener.close());
  await s.worker.onmessage({data:{ready:true}});
  const say=async command=>{
    feed(s.push);
    await s.worker.onmessage({data:{id:s.jobs.at(-1).id,command,uncertain:true}});
  };
  await say('露娜');
  assert.equal(s.listener.retry,'露娜');
  await say('贝贝');
  assert.equal(s.listener.retry,'贝贝');
  await say();
  assert.equal(s.listener.retry,undefined);
  await say('贝贝');
  s.listener.reset();
  await say('贝贝');
  s.echo=true;
  s.push(quiet);
  s.echo=false;
  await say('贝贝');
  assert.deepEqual(s.calls,[]);
  await say('贝贝');
  assert.deepEqual(s.calls,['贝贝']);
  assert.equal(s.listener.retry,undefined);
});

test('他人说话覆盖唤醒词时先重喊，明确切换不受影响，超时和关闭清空提示',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const s=setup(t);
  await s.worker.onmessage({data:{ready:true}});
  const say=async explicit=>{
    s.peer=true;
    s.push(sound);
    s.peer=false;
    feed(s.push);
    await s.worker.onmessage({data:{id:s.jobs.at(-1).id,command:'艾莉',explicit}});
  };
  await say(false);
  assert.equal(s.listener.retry,'艾莉');
  t.mock.timers.tick(4000);
  assert.equal(s.listener.retry,undefined);
  await say(false);
  assert.deepEqual(s.calls,[]);
  await say(false);
  await say(true);
  assert.deepEqual(s.calls,['艾莉','艾莉']);
  await say(false);
  s.listener.close();
  assert.equal(s.listener.retry,undefined);
});

test('台词后不保留远端重叠提示，离线中文回退也区分裸名和明确指令',async t=>{
  const previous=globalThis.window;
  t.after(()=>{ if (previous) globalThis.window=previous;else delete globalThis.window; });
  let engine,echo=false;
  globalThis.window={SpeechRecognition:class {
    static async available(){return 'available';}
    get processLocally(){return true;}
    set processLocally(value){assert.equal(value,true);}
    start(){engine=this;}
    abort(){}
  }};
  const calls=[];
  const listener=listenNames({track:{}},text=>calls.push(text),()=>{},()=>echo,()=>true,
    text=>text==='贝贝');
  await listener.start();
  const speak=transcript=>engine.onresult({resultIndex:0,results:[Object.assign([{transcript}],{isFinal:true})]});
  speak('贝贝！');
  assert.equal(listener.retry,'贝贝');
  echo=true;
  speak('贝贝');
  echo=false;
  assert.equal(listener.retry,undefined);
  speak('贝贝');
  assert.deepEqual(calls,[]);
  speak('切到可可');
  assert.deepEqual(calls,['切到可可']);
  listener.close();
});

test('本机压低背景音乐信号需要连续发声，清空或静默即恢复',()=>{
  const segment=nameSegments();
  segment.push(sound);
  segment.push(sound);
  assert.equal(segment.speaking,false);
  segment.push(sound);
  assert.equal(segment.speaking,true);
  for(let i=0;i<8;i++) segment.push(quiet);
  assert.equal(segment.speaking,false);
  for(let i=0;i<5;i++) segment.push(sound);
  segment.reset();
  assert.equal(segment.speaking,false);
});

test('尾音辅助只认持续降调，平调、升调、静音和过短片段均不提供证据',()=>{
  function glide(from,to) {
    let phase=0;
    return Float32Array.from({length:3200},(_,i)=>{
      phase+=2*Math.PI*(from+(to-from)*i/3200)/16000;
      return .1*Math.sin(phase);
    });
  }
  assert.ok(fallingTail(glide(220,136)));
  for (const input of [glide(130,220),glide(180,180),new Float32Array(3200),glide(220,136).slice(50)])
    assert.equal(fallingTail(input),false);
});
