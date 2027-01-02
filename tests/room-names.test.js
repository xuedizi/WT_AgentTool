import test from 'node:test';
import assert from 'node:assert/strict';
import {localNames,nameCommand} from '../v2/role-names.js';
import {roomInput,privateInputStatus} from '../v2/room-audio.js';
import {roleName} from '../src/room-roles.js';

const roles=['hostess','luna','coco','iris','beibei'].map(id=>({id}));
test('私聊区分采集中断、静音与短句未识别，不把单次杂音当成发言',()=>{
  const status=privateInputStatus(0);
  assert.match(status.hint(1600),/中断/);
  const quiet=new Int16Array(640);
  const sound=new Int16Array(640).fill(650);
  for(let t=1640;t<=5000;t+=40) status.packet(t===2400?sound:quiet,t);
  assert.match(status.hint(5000),/未检测到声音/);
  for(let t=5040;t<=5440;t+=40) status.packet(sound,t);
  assert.match(status.hint(5440),/检测到声音/);
  for(let t=5480;t<=8200;t+=40) status.packet(quiet,t);
  assert.match(status.hint(8200),/未识别/);
  assert.match(status.hint(10000),/中断/);
  assert.doesNotMatch(privateInputStatus(10000).hint(10000),/未识别/);
  const followUp=privateInputStatus(10000,false);
  for(let t=10040;t<=14000;t+=40) followUp.packet(quiet,t);
  assert.equal(followUp.hint(14000),'');
  for(let t=14040;t<=19000;t+=40) followUp.packet(sound,t);
  assert.match(followUp.hint(19000),/未识别/);
});
test('只匹配当前在座角色的明确呼叫，区分服务、转述、否定、多名与公开确认',()=>{
  for (const {id} of roles) {
    assert.deepEqual(nameCommand(roleName(id)+'！',roles),{id});
    assert.deepEqual(nameCommand('切到'+roleName(id),roles),{id});
    assert.deepEqual(nameCommand('请'+roleName(id)+'公开回答',roles),{id,public:true});
  }
  for (const line of ['不要叫安姐','可可刚才说什么','让露娜来敬酒','露娜，帮我换首歌','安洁'])
    assert.equal(nameCommand(line,roles),undefined);
  assert.equal(nameCommand('露娜',roles.slice(2)),undefined);
  assert.deepEqual(nameCommand('安姐和露娜',roles),{ambiguous:true});
  assert.deepEqual(nameCommand('回包间开麦',roles),{room:true});
  assert.deepEqual(nameCommand('确认开麦',roles),{confirmRoom:true});
});

function mockRecognition(t,states) {
  const prior=globalThis.window;
  t.after(()=>{ if (prior) globalThis.window=prior; else delete globalThis.window; });
  const log={tracks:[],downloads:0,created:0};
  globalThis.window={SpeechRecognition:class {
    get processLocally(){return this.local;}
    set processLocally(value){this.local=value;}
    static async available(opts) {
      assert.deepEqual(opts,{langs:['zh-CN'],processLocally:true});
      return states.shift();
    }
    static async install({langs}) {
      assert.deepEqual(langs,['zh-CN']);
      log.downloads++;
      return true;
    }
    constructor(){log.created++; log.rec=this;}
    start(track){assert.equal(this.local,true); log.tracks.push(track);}
    abort(){log.stopped=true;}
  }};
  return log;
}

test('首次只检查中文包，手动安装并复查通过后，全名单无需录音即可点名',async t=>{
  const log=mockRecognition(t,['downloadable','available']);
  const track={}, hits=[];
  const listener=localNames(track,text=>hits.push(nameCommand(text,roles)),()=>{});
  await listener.start();
  assert.equal(listener.mode,'downloadable');
  assert.equal(log.created+log.downloads,0);
  await Promise.all([listener.install(),listener.install()]);
  assert.equal(log.downloads,1);
  assert.equal(listener.mode,'local');
  assert.deepEqual(log.tracks,[track]);
  const result=log.rec.onresult;
  const say=(text,isFinal=true)=>result({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal})]});
  say('贝贝',false);
  for (const {id} of roles) say(roleName(id));
  listener.close();
  say('安姐');
  assert.equal(log.stopped,true);
  assert.deepEqual(hits,roles);
});

test('中文包下载失败、安装后仍不可用、关麦后才完成都不启动识别',async t=>{
  for(const outcome of ['failed','unavailable','closed']) {
    const log=mockRecognition(t,['downloadable',outcome==='closed'?'available':'unavailable']);
    if (outcome==='failed') window.SpeechRecognition.install=async()=>{throw Error('denied');};
    const listener=localNames({},()=>assert.fail(),()=>{});
    await listener.start();
    const pending=listener.install();
    if (outcome==='closed') listener.close();
    await pending;
    assert.equal(log.created,0);
    assert.notEqual(listener.mode,'local');
  }
});

test('离线不可用或浏览器拒绝本机模式时不启动在线听写',async t=>{
  const log=mockRecognition(t,['unavailable','available']);
  await localNames({},()=>{},()=>{}).start();
  assert.equal(log.created,0);
  Object.defineProperty(window.SpeechRecognition.prototype,'processLocally',{get:()=>false,set(){}});
  await localNames({},()=>{},()=>{}).start();
  assert.deepEqual(log.tracks,[]);
});

test('检测到说话但一直没有文字时提示点选，迟到的完整识别仍能正常使用',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const log=mockRecognition(t,['available']);
  const hits=[];
  const listener=localNames({},text=>hits.push(text),()=>{});
  await listener.start();
  log.rec.onspeechstart();
  t.mock.timers.tick(6000);
  assert.equal(listener.waiting,true);
  assert.deepEqual(hits,[]);
  log.rec.onresult({resultIndex:0,results:[Object.assign([{transcript:'露娜'}],{isFinal:true})]});
  assert.equal(listener.waiting,false);
  assert.deepEqual(hits,['露娜']);
  listener.close();
});

test('离线识别中断后不接受迟到结果，也不另开识别器',async t=>{
  const log=mockRecognition(t,['available']);
  const listener=localNames({},()=>assert.fail('stale recognition'),()=>{});
  await listener.start();
  assert.equal(listener.mode,'local');
  const result=log.rec.onresult;
  log.rec.onerror();
  result({resultIndex:0,results:[Object.assign([{transcript:'安姐'}],{isFinal:true})]});
  assert.equal(listener.mode,'unavailable');
  assert.equal(log.created,1);
  assert.equal(log.stopped,true);
  assert.equal(log.downloads,0);
});

test('单次采集只发布独立输出轨，切私聊先停轨再断开，释放后不可重开',()=>{
  const raw={readyState:'live',enabled:false,stop(){this.stopped=true;}};
  const output={enabled:true,stop(){this.stopped=true;}};
  const stream={getAudioTracks:()=>[raw],getTracks:()=>[raw]};
  const dest={stream:{getAudioTracks:()=>[output]}};
  const edges=new Set();
  const source={connect:node=>edges.add(node),disconnect:node=>{
    assert.equal(output.enabled,false);
    if (node) edges.delete(node); else edges.clear();
  }};
  const context={createMediaStreamSource:()=>source,createMediaStreamDestination:()=>dest};
  const input=roomInput({stream,context},()=>{});
  assert.notEqual(input.stream,stream);
  assert.equal(output.enabled,false);
  input.gate(true);
  assert.ok(edges.has(dest) && output.enabled);
  input.gate(false);
  assert.ok(raw.enabled && !output.enabled && !edges.size);
  input.dispose();
  input.gate(true);
  assert.ok(raw.stopped && output.stopped && !edges.size && !output.enabled);
});

test('接通确认前不采集角色分片，转接彻底清除旧处理器，本机检测独立工作',async t=>{
  const original=globalThis.AudioWorkletNode;
  t.after(()=>{
    if (original) globalThis.AudioWorkletNode=original;
    else delete globalThis.AudioWorkletNode;
  });
  const nodes=[];
  globalThis.AudioWorkletNode=class {
    constructor(){nodes.push(this);this.port={close(){this.closed=true;}};}
  };
  const edges=new Set();
  const source={connect:node=>edges.add(node),disconnect:node=>node?edges.delete(node):edges.clear()};
  const context={audioWorklet:{addModule:async()=>{}},createMediaStreamSource:()=>source,
    createMediaStreamDestination:()=>({stream:{getAudioTracks:()=>[{stop(){}}]}})};
  const stream={getAudioTracks:()=>[{readyState:'live'}],getTracks:()=>[]};
  const input=roomInput({stream,context},()=>{});
  const local=await input.packets(true,()=>{});
  const first=await input.packets(false,()=>{});
  assert.deepEqual([...edges],[nodes[0]]);
  first.start();
  assert.equal(edges.size,2);
  first();
  const second=await input.packets(false,()=>{});
  assert.deepEqual([...edges],[nodes[0]]);
  assert.ok(nodes[1].port.closed && !nodes[1].port.onmessage);
  second.start();
  assert.deepEqual([...edges],[nodes[0],nodes[2]]);
  second(); local(); input.dispose();
  assert.equal(edges.size,0);
});

test('开麦时保留播放与采集，临时中断只恢复原上下文，后台或关麦后不重开',async t=>{
  const session=Object.assign(new EventTarget(),{type:'auto',state:'active'});
  const page={hidden:false};
  for (const [key,value] of Object.entries({navigator:{audioSession:session},document:page})) {
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>previous?Object.defineProperty(globalThis,key,previous):delete globalThis[key]);
  }
  let resumes=0;
  const raw={readyState:'live',stop(){this.readyState='ended';}};
  const output={stop(){}};
  const stream={getAudioTracks:()=>[raw],getTracks:()=>[raw]};
  const context=Object.assign(new EventTarget(),{
    state:'running',
    async resume(){resumes++;this.state='running';},
    createMediaStreamSource:()=>({connect(){},disconnect(){}}),
    createMediaStreamDestination:()=>({stream:{getAudioTracks:()=>[output]}})
  });
  const input=roomInput({context,stream},()=>assert.fail('unexpected track loss'));
  assert.equal(session.type,'play-and-record');
  input.gate(true);
  context.state='suspended';
  context.dispatchEvent(new Event('statechange'));
  assert.equal(resumes,1);
  assert.ok(input.open && output.enabled);
  input.gate(false);
  session.state=context.state='interrupted';
  context.dispatchEvent(new Event('statechange'));
  assert.equal(resumes,1);
  session.state='active';
  session.dispatchEvent(new Event('statechange'));
  assert.equal(resumes,2);
  assert.ok(raw.enabled && !output.enabled && !input.open);
  page.hidden=true;
  context.state='suspended';
  context.dispatchEvent(new Event('statechange'));
  assert.equal(resumes,2);
  input.dispose();
  assert.equal(session.type,'auto');
  page.hidden=false;
  session.dispatchEvent(new Event('statechange'));
  context.dispatchEvent(new Event('statechange'));
  assert.equal(resumes,2);
});
