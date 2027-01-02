// Opt-in only from v2-room-voice-smoke.mjs --bailian. Local, isolated rooms.
// Log counts, never headers, transcripts, upstream identifiers or audio.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {setTimeout as wait} from 'node:timers/promises';
import {bailianProvider,model} from '../server/bailian.js';
import {speech} from './room-voice-fixtures.mjs';

export function provider(calls) {
  const config=parseEnv(readFileSync(join(homedir(),'.config/ktv-demo/bailian.env'),'utf8'));
  // The opt-in live check has a five-connection budget. Never spend backups.
  const real=bailianProvider({...config,KTV_BAILIAN_FALLBACKS:'',DASHSCOPE_FALLBACK_KEYS:''});
  assert.ok(real,'Missing approved free-tier configuration');
  console.log('Live provider',model);
  return (dialogue,emit,fail)=>{
    if (calls.length>=5) throw Error('Unexpected upstream session');
    const row={role:dialogue.speaker,frames:0,audible:0,spoken:0,replies:0,bytes:0};
    calls.push(row);
    const stream=real(dialogue,(event,data)=>{
      if (event==='ready') row.ready=true;
      if (event==='speaking') row.spoken++;
      if (event==='reply') row.replies++;
      if (event==='audio') row.bytes+=Buffer.byteLength(data,'base64');
      if (event==='done') row.done=true;
      const result=emit(event,data);
      if (event==='tool' && data.name==='dance_solo') row.solo=result?.status ?? 'unavailable';
      return result;
    },reason=>{row.error=reason;fail(reason);});
    return {push(frame) {
      row.frames++;
      if (Buffer.from(frame,'base64').some(b=>b)) row.audible++;
      stream.push(frame);
    },close(){ row.closed=true;stream.close(); }};
  };
}
export function report(calls) {console.table(calls);}

const clips=new Map();
const cues=['草莓','香蕉','苹果','西瓜','葡萄','橘子','菠萝'];
export function prepare() {
  for(const name of ['安姐','可可']) clips.set(name,speech(name).toString('base64'));
  clips.set('negative',speech('不要叫安姐').toString('base64'));
  cues.forEach((fruit,i)=>clips.set(i,speech('请你只重复这个水果的名字，'+fruit+'。',164+5*i).toString('base64')));
}

// Installed before navigation. Leave the browser's actual local recognizer alone.
export function installMic() {
  window.rx={played:0,privateAudio:0,publicAudio:0,privateText:'',publicText:'',busy:0,starts:0,ends:0};
  window.WebSocket=class extends WebSocket {
    constructor(...args) {
      super(...args);
      if (!this.url.includes('/ws/rooms/')) return;
      this.addEventListener('message',({data})=>{
        const m=JSON.parse(data);
        const r=window.rx;
        if(m.type==='chat.listening') window.listenAt=performance.now();
        if(m.type==='chat.audio') r.privateAudio++;
        if(m.type==='chat.text') r.privateText+=m.data;
        if(m.type==='chat.end' && m.reason==='busy') r.busy++;
        if(m.type==='chat.stage') {
          if(m.event==='start') r.starts++;
          if(m.event==='end') r.ends++;
          if(m.event==='audio') r.publicAudio++;
          if(m.event==='text') r.publicText+=m.data;
        }
      });
    }
    send(data) {
      if(typeof data==='string' && data.includes('"chat.played"')) window.rx.played++;
      super.send(data);
    }
  };
  navigator.mediaDevices.getUserMedia=async()=>{
    const ctx=new AudioContext({sampleRate:16000});
    const dest=ctx.createMediaStreamDestination();
    const silence=ctx.createConstantSource();
    silence.offset.value=0;
    silence.connect(dest);silence.start();
    window.mic=dest.stream.getAudioTracks()[0];
    window.say=async data=>{
      await ctx.resume();
      const values=new Int16Array(Uint8Array.from(atob(data),ch=>ch.charCodeAt(0)).buffer);
      const buffer=ctx.createBuffer(1,values.length,16000);
      const channel=buffer.getChannelData(0);
      values.forEach((value,i)=>{channel[i]=value/32768;});
      const source=ctx.createBufferSource();
      source.buffer=buffer;
      window.endOfSpeech=performance.now()+(values.findLastIndex(v=>Math.abs(v)>328)+1)/16;
      source.connect(dest);
      await new Promise(done=>{source.onended=done;source.start();});
      source.disconnect();
    };
    return dest.stream;
  };
}

// Only compare fixed test words in the page. No raw content leaves the browser.
const speak=(page,key)=>page.evaluate(data=>window.say(data),clips.get(key));
const check=async(page,mine,shared)=>{
  const metrics=await page.evaluate(words=>{
    const {privateText,publicText,...counts}=window.rx;
    return {...counts,mine:words.flatMap((w,i)=>privateText.includes(w)?[i]:[]),
      shared:words.flatMap((w,i)=>publicText.includes(w)?[i]:[])};
  },cues);
  console.log('client counters',metrics);
  assert.deepEqual(metrics.mine,mine);
  assert.deepEqual(metrics.shared,shared);
  return metrics;
};
async function played(page,count) {
  await page.waitForFunction(n=>window.rx.played>=n,count,{timeout:21000});
}
async function probe(page) {
  return page.evaluate(async()=>{
    const audio=[...document.querySelectorAll('audio')].filter(el=>el.srcObject);
    if (!audio.length) throw Error('Missing remote tracks');
    const ctx=new AudioContext();
    await ctx.resume();
    const probes=audio.map(el=>{
      const node=ctx.createMediaStreamSource(el.srcObject);
      const target=ctx.createAnalyser();
      node.connect(target);
      return {node,target};
    });
    let peak=0;
    const buf=new Float32Array(2048);
    const timer=setInterval(()=>{
      for(const {target} of probes) {
        target.getFloatTimeDomainData(buf);
        peak=Math.max(peak,Math.max(...buf));
      }
    },20);
    window.finishProbe=()=>{clearInterval(timer);void ctx.close();return peak;};
    return probes.length;
  });
}
export async function run({a,b,c,calls,click,state}) {
  await click(a,'找人说话');
  const enable=a.getByRole('button',{name:'开启本机点名',exact:true});
  const supported=await enable.isVisible();
  let local=false;
  if (supported) {
    await enable.click();
    await click(a,'同意并开启点名');
    const info=a.locator('.rv-info').first();
    const pack=a.getByRole('button',{name:'暂不开启点名'});
    await info.filter({hasText:/暂不可用|单独喊/}).or(pack).waitFor();
    local=(await info.textContent()).includes('单独喊');
    if (await pack.isVisible()) await pack.click();
  }
  console.log('Recognition',local?'browser on-device':'manual selection');
  await speak(a,'negative');
  await wait(900);
  assert.equal(calls.length,0);
  if (local) await speak(a,'安姐');
  else {
    if (supported) await click(a,'找人说话');
    await click(a,'私聊安姐');
    if (!supported) await click(a,'同意并私聊');
  }
  await state(a,'私聊安姐');
  await speak(a,0);
  await played(a,1);
  await check(a,[0],[]);
  await wait(700);
  if (local) await speak(a,'可可');
  else {
    await click(a,'找人说话');
    await click(a,'私聊可可');
  }
  await state(a,'私聊可可');
  assert.ok(calls[0].closed);
  await click(b,'找人说话');
  await click(b,'私聊可可');
  await click(b,'同意并私聊');
  await state(b,'私聊可可');
  await c.waitForFunction(()=>[...document.querySelectorAll('audio')].filter(el=>el.srcObject).length===2);
  await wait(600);
  assert.equal(await probe(c),2);
  await Promise.all([speak(a,1),speak(b,2),speak(c,3)]);
  await Promise.all([played(a,2),played(b,1)]);
  const privatePeak=await c.evaluate(()=>window.finishProbe());
  console.log('Private sender peak at third seat',privatePeak);
  assert.ok(privatePeak<.01);
  await check(a,[0,1],[]);
  await check(b,[2],[]);
  await check(c,[],[]);
  console.log('PASS three simultaneous speakers, two private chats with Coco');
  await click(a,'找人说话');
  await click(a,'公开问可可');
  await click(a,'确认公开');
  await state(a,'公开问可可');
  await probe(c);
  await Promise.all([speak(a,4),speak(b,5),speak(c,3)]);
  await Promise.all([state(a,'包间开麦'),played(b,2)]);
  const publicPeak=await c.evaluate(()=>window.finishProbe());
  console.log('Public sender peak at third seat',publicPeak);
  assert.ok(publicPeak>.025);
  const x=await check(a,[0,1],[4]);
  const y=await check(b,[2,5],[4]);
  const z=await check(c,[],[4]);
  assert.ok(x.publicAudio>0 && x.publicAudio===z.publicAudio && !y.publicAudio);
  assert.equal(z.privateAudio,0);
  console.log('PASS public/private overlap, identical public fanout and caption-only private seat');
  await click(b,'找人说话');
  await click(b,'回包间开麦');
  await state(b,'包间开麦');
  await click(a,'找人说话');
  await Promise.all([click(a,'公开问安姐'),click(b,'公开问露娜')]);
  await Promise.all([a,b].map(p=>click(p,'确认公开')));
  const winner=await Promise.race([a,b].map(async p=>{await state(p,'公开问');return p;}));
  assert.equal(calls.length,5);
  const loser=winner===a ? b : a;
  await state(loser,'包间开麦');
  assert.equal(await loser.evaluate(()=>window.mic.readyState),'live');
  console.log('Rejected by server',await loser.evaluate(()=>window.rx.busy));
  await Promise.all([speak(winner,6),speak(loser,3)]);
  await state(winner,'包间开麦');
  await c.waitForFunction(()=>window.rx.ends===2);
  const last=await check(c,[],[4,6]);
  assert.equal(last.starts,2);
  await loser.waitForFunction(()=>window.rx.ends===2);
  assert.equal(await loser.evaluate(()=>window.rx.publicText.includes('菠萝')),true);
  assert.ok(calls.every(row=>row.done && row.bytes>0 && !row.error));
  report(calls);
  console.log('PASS competing public requests admitted a single real agent');
}
