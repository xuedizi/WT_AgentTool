// Local integration. --short and --dance use two pages and synthetic Mandarin on macOS.
// Real Mesh WebRTC and AudioWorklet,
// synthetic microphone, simulated on-device recognizer and model by default.
// --bailian uses the real provider and local name detector. Never run it in CI.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {createRoomService} from '../server/api.js';
import {createSofaService} from '../server/sofa-service.js';
import {attachRealtime} from '../server/realtime.js';
import {livekitConfig,startLivekit} from '../server/livekit.js';
import {handleRequest} from './server-handler.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
let offset=0,browser,path,holdReady=false;
const errors=[],calls=[];
const handsfree=process.argv.includes('--handsfree');
const clips=new Map();
if (handsfree) {
  const {speech}=await import('./room-voice-fixtures.mjs');
  for(const text of ['不要叫贝贝','可可刚才唱得真好','露娜','安姐和贝贝','贝贝','可可','安姐','干啥呢','今天想唱什么歌我们一起看看'])
    clips.set(text,speech(text).toString('base64'));
}
const short=process.argv.includes('--short');
const dance=process.argv.includes('--dance');
const live=process.argv.includes('--bailian') ? await import('./room-voice-live.mjs') : null;
const sofaService=createSofaService(live ? live.provider(calls) : (dialogue,emit)=>{
  const stream={dialogue,frames:0,
    reconnecting:()=>emit('reconnecting'),
    reconnected:()=>emit('reconnected'),
    push(frame) {
      if (Buffer.from(frame,'base64').some(b=>b)) this.frames++;
    },
    answer(text,tool) {
      emit('speaking'); emit('thinking'); emit('reply');
      const result=tool && emit('tool',tool);
      if (tool) emit('reply');
      emit('text',text);
      for (let n=0;n<6;n++) emit('audio',Buffer.alloc(8000,3).toString('base64'));
      emit('done');
      return result;
    },
    close(){this.closed=true;}
  };
  if (short && calls.length===2) stream.prompt=opening=>{
    assert.ok(opening && dialogue.speaker==='beibei');
    assert.match(dialogue.prompt(true),/主动撩/);
    emit('reply');
    emit('text','贝贝的主动开场');
    emit('audio',Buffer.alloc(8000,3).toString('base64'));
    emit('done');
  };
  calls.push(stream);
  stream.ready=()=>emit('ready');
  if (!holdReady) queueMicrotask(stream.ready);
  return stream;
});
const pilot=process.argv.includes('--livekit') ? await (await import('../experiments/livekit/server.mjs')).startPilot() : null;
const sfu=pilot && await startLivekit(livekitConfig(pilot.appEnvironment()),{});
const rooms=createRoomService({livekit:!!sfu,sofaAvailable:()=>true,secureCookies:false,now:()=>Date.now()+offset,
  onRoomChanged:id=>realtime.publish(id)});
const server=createServer((req,res)=>req.url.startsWith('/api/')?rooms.handle(req,res):handleRequest(req,res,sfu?.files));
const realtime=attachRealtime(server,rooms,{sofaService,voiceService:sfu?.service});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const baseURL='http://127.0.0.1:'+server.address().port;
const click=(p,name)=>p.getByRole('button',{name,exact:true}).click();
const state=(page,text)=>page.locator('.rv-mic[aria-description*="'+text+'"]').waitFor();
async function micIcon(page,active) {
  const mic=page.locator('.rv-mic');
  assert.equal(await mic.getAttribute('aria-pressed'),String(active));
  assert.equal(await mic.getAttribute('aria-label'),active?'关麦':'包间开麦');
  assert.equal(await mic.innerText(),'');
  return mic.locator('svg').evaluate(svg=>({
    path:svg.querySelector('path').getAttribute('d'),color:getComputedStyle(svg).color
  }));
}
const view=async page=>(await page.request.get(path)).json();
async function command(page,type,payload={}) {
  const res=await page.request.post(path+'/command',{data:{id:randomUUID(),type,payload}});
  const snap=await res.json();
  assert.ok(res.ok(),type+' '+snap.code);
  return snap;
}
// Keep the model pending while the guest changes their mind or denies access.
async function checkEntryCancellation() {
  for (const mode of ['只听进入','仅文字进入','拒绝','取消']) {
    const page=await browser.newPage({baseURL});
    await page.goto('/');
    await page.getByLabel('贵姓').fill('陈');
    await page.getByLabel('邮箱地址').fill(randomUUID()+'@example.org');
    await page.evaluate(deny=>{
      window.probe={started:0,closed:0,mic:0};
      const OriginalWorker=window.Worker;
      window.Worker=class {
        constructor(url,options) {
          if (new URL(url,location.href).pathname!=='/v2/name-worker.js') return new OriginalWorker(url,options);
          window.probe.started++;
          return {terminate(){window.probe.closed++;}};
        }
      };
      const media=navigator.mediaDevices;
      const get=media.getUserMedia.bind(media);
      media.getUserMedia=opts=>{
        window.probe.mic++;
        if (deny) throw new DOMException('Denied','NotAllowedError');
        return get(opts);
      };
    },mode==='拒绝');
    const opt=page.locator('input[name=names]');
    await opt.check();
    await opt.uncheck();
    assert.deepEqual(await page.evaluate(()=>window.probe),{started:1,closed:1,mic:0});
    await opt.check();
    const mic=mode==='拒绝' || mode==='取消';
    await click(page,mic?'进入包间并开麦':mode);
    await page.getByRole('button',{name:'开始体验'}).waitFor();
    if (mode==='取消') {
      assert.equal(await page.evaluate(()=>window.probe.closed),1);
      await click(page,'麦克风已静音 · 取消自动开麦');
    }
    assert.deepEqual(await page.evaluate(()=>window.probe),{started:2,closed:2,mic:Number(mic)},mode);
    await page.close();
  }
  console.log('Preload cancelled on uncheck, listen, text, denial and mic cancellation');
}
async function enter(url,surname,mode,width=1160) {
  const page=await browser.newPage({baseURL,viewport:{width,height:844}});
  page.setDefaultTimeout(14000);
  page.on('pageerror',err=>{errors.push(err.message); console.error(err.message);});
  const simulatedRoom=!(handsfree || short || dance || live);
  if (simulatedRoom || (dance && !live)) await page.addInitScript(()=>{
    const AudioElement=window.Audio;
    window.Audio=function(...args) {
      const audio=new AudioElement(...args);
      audio.addEventListener('playing',()=>{
        if (audio.src.includes('/assets/music/')) window.music=audio;
      });
      return audio;
    };
  });
  if (!simulatedRoom) await page.addInitScript((await import('./room-voice-live.mjs')).installMic);
  else await page.addInitScript(()=>{
    window.requests=0;
    window.pcs=[];
    window.RTCPeerConnection=class extends RTCPeerConnection {
      constructor(...args){ super(...args); window.pcs.push(this); }
    };
    window.chunks=0;
    const buffer=AudioContext.prototype.createBuffer;
    AudioContext.prototype.createBuffer=function(...args) {
      if (args[2]===24000 && args[1]===4000) window.chunks++;
      return buffer.apply(this,args);
    };
    navigator.mediaDevices.getUserMedia=async()=>{
      window.requests++;
      const ctx=new AudioContext();
      const source=ctx.createOscillator();
      const dest=ctx.createMediaStreamDestination();
      source.frequency.value=640;
      source.connect(dest);source.start();
      window.mic=dest.stream.getAudioTracks()[0];
      window.tone=source;
      return dest.stream;
    };
    window.SpeechRecognition=class {
      static async available(opts){return opts.processLocally?(window.packReady?'available':'downloadable'):'unavailable';}
      static async install(){ window.packReady=true; return true; }
      get processLocally(){return this.local;}
      set processLocally(value){this.local=value;}
      start(track) {
        if (!this.local || track!==window.mic) throw Error('unexpected recognition source');
        window.callName=text=>this.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});
      }
      abort(){window.callName=undefined;}
    };
  });
  if (!live && !handsfree && !short && !dance) {
    // Deliberately fail the local model load to exercise the browser-only fallback.
    await page.route('**/v2/name-worker.js',route=>route.abort());
  }
  if (handsfree) await page.addInitScript(()=>{
    window.SpeechRecognition=class {constructor(){throw Error('browser ASR must not start');}};
    window.nameProbe={workers:0,jobs:0,ready:0};
    window.Worker=class extends Worker {
      constructor(url,opts) {
        super(url,opts);
        if (new URL(url,location.href).pathname!=='/v2/name-worker.js') return;
        window.nameProbe.workers++;
        this.addEventListener('message',({data})=>{
          if (data.ready) window.nameProbe.ready=performance.now();
        });
        const send=this.postMessage.bind(this);
        this.postMessage=(...args)=>{window.nameProbe.jobs++;send(...args);};
      }
    };
  });
  if (short || simulatedRoom) await page.addInitScript(()=>{
    const input=AudioContext.prototype.createMediaStreamSource;
    AudioContext.prototype.createMediaStreamSource=function(stream) {
      if(stream.getAudioTracks()[0]===window.mic) window.capture=this;
      return input.call(this,stream);
    };
  });
  if (short) await page.addInitScript(()=>{
    // Simulate a browser without on-device speech recognition.
    window.SpeechRecognition=class {};
  });
  await page.goto(url);
  await page.getByLabel('贵姓').fill(surname);
  await page.getByLabel('邮箱地址').fill('local-voice@example.org');
  if (handsfree && mode==='进入包间并开麦') {
    assert.equal(await page.locator('input[name=names]').isChecked(),false);
    assert.equal(await page.evaluate(()=>window.nameProbe.workers),0);
    await page.locator('input[name=names]').check();
    assert.equal(await page.evaluate(()=>window.nameProbe.workers),1);
    assert.equal(await page.evaluate(()=>!!window.mic),false);
  }
  await click(page,mode);
  await click(page,'开始体验');
  await page.locator('.lounge-viewport').waitFor();
  if (!path) path='/api/rooms/'+(await (await page.request.get('/api/me')).json()).roomId;
  await page.getByRole('button',{name:'跳过行车',includeHidden:true}).waitFor({state:'attached'});
  assert.notEqual(await page.evaluate(()=>window.mic?.enabled),true);
  if (handsfree) {
    const probe=await page.evaluate(()=>window.nameProbe);
    assert.equal(probe.jobs,0,'no recognition during entry');
    assert.equal(probe.workers,mode==='进入包间并开麦'?1:0);
    if (probe.workers) console.log('Worker ready before skipping drive:',!!probe.ready);
  }
  await command(page,'journey.skip',{from:'driving'});
  await command(page,'journey.skip',{from:'driving',to:'seated'});
  await state(page,mode==='只听进入'?'只听':'包间开麦');
  return page;
}
async function frames(c) {
  const until=Date.now()+4000;
  while (c.frames<3 && Date.now()<until) await new Promise(resolve=>setTimeout(resolve,50));
  assert.ok(c.frames>=3,'non-silent microphone must reach the selected provider');
}
async function heard(page,expected) {
  await page.waitForFunction(expected=>{
    const audio=[...document.querySelectorAll('audio')].find(el=>el.srcObject);
    if (!audio) return false;
    if (!window.analyser || window.probe.mediaStream!==audio.srcObject) {
      const context=new AudioContext();
      const node=context.createMediaStreamSource(audio.srcObject);
      window.analyser=context.createAnalyser();
      node.connect(window.analyser);
      window.probe=node;
    }
    const values=new Float32Array(2048);
    window.analyser.getFloatTimeDomainData(values);
    return (Math.max(...values)>.025)===expected;
  },expected);
}
async function seat(a,b,own='luna') {
  const snap=await view(a);
  offset+=Math.max(0,snap.table.endsAt-snap.serverTime);
  for (const [page,companionId] of [[b,'coco'],[a,own]]) {
    const {presentation,serverTime}=await command(page,'presentation.start');
    offset+=presentation.readyAt-serverTime;
    await command(page,'companion.choose',{presentationId:presentation.id,companionId});
  }
}
try {
  if (live && !short && !dance) live.prepare();
  browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
  console.log('Chrome',browser.version(),pilot?'LiveKit':'Mesh');
  if (handsfree) await checkEntryCancellation();
  const a=await enter('/','林','进入包间并开麦');
  const invite=async()=> (await (await a.request.post(path+'/invite')).json()).url;
  const b=await enter(await invite(),'周','只听进入',390);
  if (handsfree) {
    assert.ok(!live);
    await a.getByLabel('角色音量',{exact:true}).evaluate(e=>{e.value=0;e.dispatchEvent(new Event('input'));});
    await seat(a,b,'beibei');
    await callByVoice(a,b);
  } else if (dance) {
    await seat(a,b,'beibei');
    await privateDance(a,b);
  } else if (short) {
    await a.getByLabel('角色音量',{exact:true}).evaluate(e=>{e.value=0;e.dispatchEvent(new Event('input'));});
    await seat(a,b,'beibei');
    await shortQuestion(a,b);
  } else if (live) {
    const c=await enter(await invite(),'欧阳','进入包间并开麦');
    await seat(a,b);
    await live.run({a,b,c,calls,click,state});
    assert.equal(errors.length,0);
  } else await simulated(a,b,invite);
} catch(err) {
  if(live) {
    live.report(calls);
    throw Error('Live room check failed at '+(err.stack?.split('\n').find(line=>/room-voice-(live|smoke).mjs:/.test(line))?.trim() || err.name));
  }
  for (const ctx of browser?.contexts() || []) for(const p of ctx.pages())
    console.error(await p.evaluate(async()=>({
      state:document.querySelector('.room-voice')?.innerText,
      controls:document.querySelector('.voice-controls')?.textContent,
      tone:window.tone?.context.state,
      probe:window.probe?.context.state,
      capture:window.capture?.state,
      peers:await Promise.all((window.pcs || []).map(async pc=>[pc.connectionState,...[...(await pc.getStats()).values()]
        .filter(row=>['inbound-rtp','outbound-rtp','media-source'].includes(row.type))
        .map(({type,totalAudioEnergy,packetsReceived,packetsSent})=>[type,totalAudioEnergy,packetsReceived,packetsSent])]))
    })));
  throw err;
} finally {
  await browser?.close();
  realtime.close();server.close();rooms.close();
  await sfu?.service.drain();
  await pilot?.close();
}

async function privateDance(a,b) {
  const {speech}=await import('./room-voice-fixtures.mjs');
  const request=speech('你去跳舞。').toString('base64');
  await click(a,'找人说话');
  await click(a,'私聊贝贝');
  await click(a,'同意并私聊');
  await state(a,'私聊贝贝');
  const during=await view(a);
  assert.ok(during.toast && !during.sofa);
  async function ask(turn,status) {
    await a.evaluate(data=>window.say(data),request);
    if (!live) {
      await frames(calls[0]);
      assert.equal(calls[0].answer('模拟回复',{name:'dance_solo',arguments:'{}'})?.status,status);
    }
    await a.waitForFunction(n=>window.rx.played===n,turn,{timeout:18000});
    assert.equal(calls.length,1);
    if (live) {
      assert.equal(calls[0].solo,status);
      if (turn===1) assert.ok(await a.evaluate(()=>/敬酒|碰杯|干杯/.test(window.rx.privateText)));
    }
    assert.ok(await b.evaluate(()=>!window.rx.privateAudio && !window.rx.privateText));
  }
  await ask(1,'toast_busy');
  assert.ok(!(await view(a)).show);
  const now=await view(a);
  offset+=during.toast.endsAt+9000-now.serverTime;
  rooms.refreshRoom(path.split('/').at(-1));
  assert.ok((await view(a)).sofa && !(await view(a)).show);
  await ask(2,'reserved');
  const {show}=await view(a);
  assert.ok(show?.solo);
  assert.deepEqual(show.segments.map(s=>s.companionId),['beibei']);
  assert.equal((await view(b)).show?.id,show.id);
  const deadline=Date.now()+20000;
  let snap=await view(a);
  while (snap.show?.id===show.id && snap.serverTime<snap.show.segments[0].danceAt && Date.now()<deadline) {
    await a.waitForTimeout(250);
    snap=await view(a);
  }
  assert.equal(snap.show?.id,show.id);
  const segment=snap.show.segments[0];
  assert.ok(segment.walkAt && !segment.skipped && snap.serverTime>=segment.danceAt,'solo reached dance phase');
  if (!live) {
    await a.waitForFunction(path=>window.music?.src.endsWith(path) && !music.paused && !music.muted &&
      Math.abs(music.volume-.55*.25)<.001,segment.audioAsset);
    await state(a,'私聊贝贝');
    calls[0].frames=0;
    await a.evaluate(data=>window.say(data),request);
    await frames(calls[0]);
    assert.equal(calls.length,1);
    assert.ok(await b.evaluate(()=>!window.rx.privateAudio && !window.rx.privateText));
  }
  assert.deepEqual(errors,[]);
  console.log('PASS private dance across toast, one call, one Beibei solo, other seat sees show only');
  if (live) live.report(calls);
}

async function shortQuestion(a,b) {
  const {speech}=await import('./room-voice-fixtures.mjs');
  const question=speech('干啥呢？').toString('base64');
  const info=a.locator('.rv-info').first();
  const quick=a.getByRole('button',{name:'和贝贝私聊',exact:true});
  await quick.waitFor({timeout:6000});
  for (const width of [320,390,1160]) {
    await a.setViewportSize({width,height:844});
    await quick.click({trial:true});
  }
  await a.evaluate(data=>window.say(data),speech('贝贝').toString('base64'));
  await state(a,'包间开麦');
  assert.equal(calls.length,0,'opening the room microphone alone never starts a call');
  await click(a,'找人说话');
  assert.equal(await a.getByRole('button',{name:/示范/}).count(),0);
  await click(a,'收起');
  await quick.click();
  await click(a,'取消');
  await state(a,'包间开麦');
  assert.equal(calls.length,0);
  for(const [i,name] of ['贝贝','安姐','贝贝'].entries()) {
    if (!i) {
      holdReady=!live;
      await quick.click();
      await click(a,'同意并私聊');
      if (!live) {
        await a.locator('.rv-state').filter({hasText:'正在接通贝贝'}).waitFor();
        await a.evaluate(()=>window.capture.suspend());
        holdReady=false;
        calls[0].ready();
      }
    } else {
      await click(a,'找人说话');
      await click(a,'私聊'+name);
    }
    await state(a,'私聊'+name);
    if(!i) await a.getByLabel('角色音量',{exact:true}).evaluate(e=>{e.value=.8;e.dispatchEvent(new Event('input'));});
    const call=calls[i];
    assert.equal(live?call.role:call.dialogue.speaker,name==='贝贝'?'beibei':'hostess');
    await a.waitForFunction(()=>window.capture.state==='running',null,{timeout:2500});
    if(!live && i===1) await info.filter({hasText:'未检测到声音'}).waitFor({timeout:5000});
    if (!live && i===2) {
      await a.waitForFunction(()=>window.rx.privateText.includes('贝贝的主动开场') && window.rx.played===3);
      assert.equal(call.frames,0);
      assert.ok(await b.evaluate(()=>!window.rx.privateAudio && !window.rx.privateText));
    }
    const played=await a.evaluate(()=>window.rx.played);
    const before=await a.evaluate(()=>[window.rx.privateAudio,window.rx.privateText.length]);
    await a.evaluate(data=>window.say(data),question);
    if(!live) {
      await frames(call);
      if(!i) await info.filter({hasText:'未识别'}).waitFor({timeout:5000});
      call.answer(name+'的回答');
    }
    await a.waitForFunction(n=>window.rx.played===n,played+1,{timeout:15000});
    assert.ok(await a.evaluate(([audio,text])=>window.rx.privateAudio>audio && window.rx.privateText.length>text,before));
    assert.ok(await b.evaluate(()=>!window.rx.privateAudio && !window.rx.privateText));
    console.log('PASS short private question',name,i+1);
  }
  assert.equal(calls.length,3);
  assert.deepEqual(errors,[]);
  if(live) live.report(calls);
}

async function simulated(a,b,invite) {
  await heard(b,true);
  assert.equal(await b.evaluate(()=>window.requests),0);
  assert.equal(calls.length,0);
  console.log('seated: mic audible to listener, no AI traffic');
  await command(b,'background.pause');
  await a.waitForFunction(()=>document.querySelector('[data-pause]').dataset.resume==='true');
  await command(b,'background.select',{trackId:'warmachine'});
  await command(b,'background.resume');
  const musicPlaying=track=>a.waitForFunction(id=>window.music?.src.endsWith('/'+id+'.mp3') &&
    !music.paused && !music.muted && music.currentTime>0 && Math.abs(music.volume-.045)<.001,track);
  await musicPlaying('warmachine');
  await a.evaluate(()=>window.capture.suspend());
  await a.waitForFunction(()=>window.capture.state==='running',null,{timeout:2500});
  await state(a,'包间开麦');
  await heard(b,true);
  assert.equal(await a.evaluate(()=>window.requests),1);
  console.log('PASS background music resumed under the same audible mic');
  for (const page of [a,b]) {
    assert.ok(await page.locator('.rv-bar').evaluate(bar=>{
      const header=document.querySelector('header').getBoundingClientRect();
      const size=innerWidth<=760?44:38;
      return bar.getBoundingClientRect().bottom<=header.bottom &&
        [...bar.querySelectorAll('button')].every(button=>{
          const r=button.getBoundingClientRect();
          return r.width>=size && r.height>=size && button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
    }), 'mic and role picker are tappable inside header');
    const picker=page.locator('.rv-bar button[aria-controls="rv-choices"]');
    assert.equal(await picker.innerText(),'');
    assert.equal(await picker.locator('svg').count(),1);
    assert.equal(await picker.getAttribute('title'),'找人说话');
    const bounds=await picker.boundingBox();
    assert.equal(bounds.width,bounds.height);
    if (page===b) await click(page,'房间操作');
    await click(page,'找人说话');
    await page.getByRole('button',{name:'私聊安姐'}).waitFor();
    assert.equal(await picker.innerText(),'');
    assert.equal(await picker.getAttribute('aria-expanded'),'true');
    assert.deepEqual(await picker.boundingBox(),bounds);
    await click(page,'收起');
    assert.equal(await picker.getAttribute('aria-expanded'),'false');
    assert.ok(await page.locator('.rv-detail').isHidden());
    await click(page,'找人说话');
    if (page===b) {
      assert.ok(await page.locator('.room-left').isHidden());
      await click(page,'音乐与声音');
      assert.ok(await page.locator('.room-right').isVisible());
      await click(page,'音乐与声音');
    } else await page.keyboard.press('Escape');
    assert.ok(await page.locator('.rv-detail').isHidden());
  }
  await state(a,'包间开麦');
  await state(b,'只听');
  const on=await micIcon(a,true),off=await micIcon(b,false);
  assert.notEqual(on.path,off.path);
  assert.notEqual(on.color,off.color);
  assert.equal(await b.evaluate(()=>window.requests),0);
  assert.equal(calls.length,0);
  await click(a,'找人说话');
  await click(a,'私聊安姐');
  await click(a,'同意并私聊');
  await state(a,'私聊安姐');
  assert.equal(await a.locator('.rv-mic').innerText(),'私聊安姐');
  await musicPlaying('warmachine');
  await command(b,'background.select',{trackId:'destroyer'});
  await musicPlaying('destroyer');
  calls[0].frames=0;
  await frames(calls[0]);
  await heard(b,false);
  assert.equal(await a.evaluate(()=>window.requests),1);
  console.log('PASS song change during private speech, listener still isolated');
  calls[0].answer('只给本人');
  await a.getByText('只给本人',{exact:true}).waitFor();
  assert.equal(await b.getByText('只给本人',{exact:true}).count(),0);
  assert.equal(calls[0].reconnecting(),true);
  await a.getByText('正在重新接通，暂不发送语音').waitFor();
  await a.getByText('只给本人',{exact:true}).waitFor({state:'hidden'});
  calls[0].frames=0;
  await a.waitForTimeout(300);
  assert.equal(calls[0].frames,0);
  await heard(b,false);
  calls[0].reconnected();
  await a.getByText('已重新接通，请再说一遍').waitFor();
  await frames(calls[0]);
  assert.equal(await b.getByText('已重新接通，请再说一遍').count(),0);
  assert.equal(calls.length,1);
  console.log('PASS private reconnect, input paused and restored without room audio');
  const c=await enter(await invite(),'欧阳','只听进入');
  await click(a,'找人说话');
  await click(a,'开启本机点名');
  await click(a,'同意并开启点名');
  await a.getByRole('button',{name:'安装中文语音包并开启点名'}).waitFor();
  assert.equal(await a.evaluate(()=>!!window.packReady),false);
  assert.equal(await a.getByRole('button',{name:/示范/}).count(),0);
  await state(a,'私聊安姐');
  await click(a,'安装中文语音包并开启点名');
  await a.waitForFunction(()=>!!window.callName);
  await a.evaluate(()=>window.callName('可可'));
  await state(a,'私聊安姐');
  assert.equal(calls.length,1);
  await seat(a,b);
  await click(b,'找人说话');
  await click(b,'私聊可可');
  await click(b,'同意并私聊');
  await state(b,'私聊可可');
  await frames(calls[1]);
  await a.waitForFunction(()=>document.querySelector('[aria-label="私聊露娜"]'));
  await a.evaluate(()=>window.callName('不要叫可可'));
  await state(a,'私聊安姐');
  await a.evaluate(()=>window.callName('露娜和可可'));
  await a.getByRole('button',{name:'私聊露娜'}).waitFor();
  await state(a,'私聊安姐');
  assert.equal(calls.length,2);
  await click(a,'收起');
  await a.evaluate(()=>window.callName('切到可可'));
  await state(a,'私聊可可');
  await frames(calls[2]);
  assert.ok(calls[0].closed && !calls[1].closed);
  assert.equal(calls[2].dialogue.tools.length,0);
  console.log('private: two callers, one character, isolated streams, local name switch');
  // C ignores the shared hand-off. The room scheduler must advance without a click.
  const waiting=await view(c);
  assert.ok(waiting.self.castOffer?.expiresAt);
  offset+=waiting.self.castOffer.expiresAt-waiting.serverTime+10;
  await c.waitForFunction(()=>document.querySelector('.cast-offer')?.hidden);
  const first=await view(c);
  assert.equal(first.toast.turns.length,4);
  assert.equal(first.background.pausedAt,undefined);
  offset+=first.toast.endsAt-first.serverTime+10000;
  const late=await command(c,'presentation.start');
  offset+=late.presentation.readyAt-late.serverTime;
  const supplement=await command(c,'companion.choose',{presentationId:late.presentation.id,companionId:'iris'});
  assert.deepEqual(supplement.toast.turns.map(t=>t.memberId),[late.self.memberId,late.self.memberId]);
  for (const page of [a,b]) await state(page,'私聊可可');
  offset+=supplement.toast.endsAt-supplement.serverTime+12000;
  const done=await command(c,'background.select',{trackId:first.background.trackId});
  assert.equal(done.toast,null);
  for (const page of [a,b]) await state(page,'私聊可可');
  assert.equal(calls.length,3);
  assert.ok(!calls[1].closed && !calls[2].closed);
  console.log('PASS timeout, late welcome, both original private calls preserved');
  await click(a,'找人说话');
  await click(a,'公开问可可');
  await state(a,'私聊可可');
  await heard(b,false);
  // Both ask dialogs can be open before either peer hears about a room-wide turn.
  await click(b,'找人说话');
  await click(b,'公开问安姐');
  await click(a,'确认公开');
  await state(a,'公开问可可');
  assert.equal(await a.locator('.rv-mic').innerText(),'公开问可可');
  await frames(calls[3]);
  await b.locator('.rv-lines').filter({hasText:'公开问可可'}).waitFor();
  await click(b,'确认公开');
  await state(b,'私聊可可');
  assert.equal(calls.length,4);
  assert.equal(calls[1].closed,undefined);
  await heard(b,true);
  const before=await Promise.all([a,b,c].map(p=>p.evaluate(()=>window.chunks)));
  calls[3].answer('公开回答');
  await Promise.all([a,b,c].map(p=>p.locator('.rv-lines').filter({hasText:'公开回答'}).waitFor()));
  await state(a,'包间开麦');
  const after=await Promise.all([a,b,c].map(p=>p.evaluate(()=>window.chunks)));
  assert.deepEqual(after.map((n,i)=>n-before[i]),[6,0,6]);
  assert.equal(await a.evaluate(()=>window.requests),1);
  await a.evaluate(()=>window.callName('安姐'));
  await state(a,'私聊安姐');
  await frames(calls[4]);
  await heard(b,false);
  await a.evaluate(()=>window.callName('回包间开麦'));
  await a.getByRole('button',{name:'确认开麦',exact:true}).waitFor();
  await state(a,'私聊安姐');
  await a.evaluate(()=>window.callName('取消'));
  await a.evaluate(()=>window.callName('确认开麦'));
  await state(a,'私聊安姐');
  await a.evaluate(()=>window.callName('回包间开麦'));
  await a.evaluate(()=>window.callName('确认开麦'));
  await state(a,'包间开麦');
  await heard(b,true);
  assert.ok(calls[4].closed);
  console.log('voice return: cancelled and unsolicited confirmations stay private, confirmed return is audible');
  // Reserve the public slot while the model is connecting, before stage.start
  // can disable a competing request. A was already speaking to the room.
  holdReady=true;
  await Promise.all([a,b].map(p=>click(p,'找人说话')));
  await Promise.all([click(a,'公开问安姐'),click(b,'公开问露娜')]);
  await click(b,'确认公开');
  await b.locator('.rv-state').filter({hasText:'正在接通露娜'}).waitFor();
  await click(a,'确认公开');
  await a.locator('.rv-info').filter({hasText:/已有公开问答/}).waitFor();
  assert.deepEqual(await micIcon(a,true),on);
  assert.equal(await a.evaluate(()=>window.mic.readyState),'live');
  assert.equal(calls.length,6);
  await heard(b,true);
  // The same rejection after switching from private must never open a mic.
  holdReady=false;
  await click(a,'找人说话');
  await click(a,'私聊可可');
  await state(a,'私聊可可');
  await frames(calls[6]);
  await heard(b,false);
  await click(a,'找人说话');
  await click(a,'公开问安姐');
  await click(a,'确认公开');
  await a.locator('.rv-info').filter({hasText:/已有公开问答/}).waitFor();
  await state(a,'只听');
  assert.equal(await a.evaluate(()=>window.mic.readyState),'ended');
  assert.ok(calls[6].closed);
  assert.equal(calls.length,7);
  calls[5].ready();
  await state(b,'公开问露娜');
  await frames(calls[5]);
  calls[5].answer('第二轮回答');
  await state(b,'包间开麦');
  console.log('PASS busy preserves an open room microphone but never makes a private microphone public');
  await click(a,'包间开麦');
  await state(a,'包间开麦');
  await click(a,'关麦');
  await state(a,'只听');
  assert.deepEqual(await micIcon(a,false),off);
  assert.equal(await a.evaluate(()=>window.mic.readyState),'ended');
  await b.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await state(b,'只听');
  assert.equal(await b.evaluate(()=>window.mic.readyState),'ended');
  assert.ok(calls[1].closed);
  await a.reload();
  await state(a,'未开麦');
  assert.deepEqual(await micIcon(a,false),off);
  assert.equal(await a.evaluate(()=>window.requests),0);
  assert.deepEqual(errors,[]);
  console.log('public: one reply, private listener caption only, mute and reload stayed silent');
}


// Real Worker, WASM, two independent PCM branches and simulated role service.
async function callByVoice(a,b) {
  const say=text=>a.evaluate(data=>window.say(data),clips.get(text));
  await a.locator('.rv-info').filter({hasText:/可单独喊「贝贝」/}).waitFor();
  assert.equal(await a.evaluate(()=>window.nameProbe.workers),1,'reuse the entry worker');
  for (const words of ['不要叫贝贝','可可刚才唱得真好','露娜','安姐和贝贝']) {
    await say(words);
    await a.waitForTimeout(550);
    await state(a,'包间开麦');
    assert.equal(calls.length,0,words);
  }
  if (process.argv.includes('--overlap')) {
    await click(b,'包间开麦');
    await state(b,'包间开麦');
    const talk=b.evaluate(data=>window.say(data),clips.get('今天想唱什么歌我们一起看看'));
    await a.waitForTimeout(750);
    await say('贝贝');
    await a.locator('.rv-info').filter({hasText:'想找贝贝'}).waitFor({timeout:2500});
    await state(a,'包间开麦');
    assert.equal(calls.length,0);
    console.log('PASS overlapping Mesh speech requires a repeat without switching');
    await talk;
  }
  for(const [i,name] of ['贝贝','可可','安姐'].entries()) {
    await say(name);
    await state(a,'私聊'+name);
    const delay=await a.evaluate(()=>Math.round(window.listenAt-window.endOfSpeech));
    assert.ok(delay>0);
    if (!i) await a.getByLabel('角色音量',{exact:true}).evaluate(e=>{e.value=.8;e.dispatchEvent(new Event('input'));});
    assert.equal(calls.length,i+1);
    assert.equal(calls[i].dialogue.speaker,['beibei','coco','hostess'][i]);
    if (i) assert.ok(calls[i-1].closed);
    await say('干啥呢');
    await frames(calls[i]);
    calls[i].answer(name+'的回答');
    await a.waitForFunction(n=>window.rx.played===n,i+1);
    assert.ok(await b.evaluate(()=>!window.rx.privateAudio && !window.rx.privateText));
    await a.waitForTimeout(600);
    console.log('PASS hands-free private call and reply',name,'synthetic end to chat.listening ms',delay);
  }
  await click(a,'关麦');
  await state(a,'只听');
  assert.equal(await a.evaluate(()=>window.mic.readyState),'ended');
  assert.deepEqual(errors,[]);
}
