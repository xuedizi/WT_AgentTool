// Replay synthesised speech through the release worker. No mic, external services
// or saved audio. The two-page --handsfree test covers real-time routing.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {handleRequest} from './server-handler.mjs';
import {roomScenes,mixRoom,backgroundOnly} from './kws-room-fixtures.mjs';
import {speech} from './room-voice-fixtures.mjs';
import {roleName} from '../src/room-roles.js';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const server=createServer((req,res)=>{
  if (req.url==='/') return res.end('KWS');
  return handleRequest(req,res);
});
const browser=await chromium.launch({channel:'chrome'});
const names=['hostess','luna','iris','coco','beibei'].map(roleName);
const negative=['不要叫安姐','可可刚才唱得真好','让露娜来敬酒','安姐和露娜','可以','看看','好的',
  '再见','谢谢','贝贝你好','可口','我来','大家晚上好','安洁','宝贝','杯杯','可乐','这里','可可过来',
  '露娜跳舞','别叫可可','别叫贝贝','艾莉来','干啥呢','喝一杯','我爱你','背背','嘿嘿','安静','可以吗',
  '那你呢','贝贝吗','贝贝在吗','艾莉你好','我找露娜','可可呀','贝贝我要唱歌'];
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const page=await browser.newPage();
  await page.goto(url);
  await page.evaluate(async()=>{
    const {nameSegments}=await import('/v2/name-spotter.js');
    const {nameCommand}=await import('/v2/role-names.js');
    const roles=['hostess','luna','iris','coco','beibei'].map(id=>({id}));
    const worker=new Worker('/v2/name-worker.js',{type:'module'});
    function receive(samples,noisy) {
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('worker timeout')),10000);
        worker.onmessage=({data})=>{
          clearTimeout(timer);
          if (data.error) reject(Error('model inference failed'));
          else resolve(data);
        };
        worker.onerror=()=>reject(Error('worker load failed'));
        if (samples) worker.postMessage({samples,id:1,noisy},[samples.buffer]);
      });
    }
    const ready=await receive();
    if (!ready.ready) throw Error('no model');
    window.detect=async ({data,level})=>{
      const raw=new Int16Array(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer);
      const lead=level?55:2;
      const all=new Int16Array((Math.ceil(raw.length/640)+lead+13)*640);
      all.set(raw,lead*640);
      if (level) {
        let seed=17;
        for (let i=0;i<all.length;i++) {
          seed=(1664525*seed+1013904223)>>>0;
          all[i]+=level*(seed/2147483648-1);
        }
      }
      const split=nameSegments(),commands=[],retry=[];
      const start=performance.now();
      for(let i=0;i<all.length;i+=640) {
        const samples=split.push(all.slice(i,i+640).buffer);
        if (samples) {
          const {command,uncertain}=await receive(samples,split.noisy);
          if (command && !nameCommand(command,roles)?.ambiguous) (uncertain?retry:commands).push(command);
        }
      }
      return {commands,retry,ms:Math.round(performance.now()-start)};
    };
  });
  // Every inference, including controls, must work offline.
  await page.context().setOffline(true);
  const times=[];
  const clips=new Map();
  function clip(text,voice='Tingting',rate=178) {
    const key=[text,rate,voice].join('/');
    if (!clips.has(key)) clips.set(key,speech(text,rate,voice));
    return clips.get(key);
  }
  async function replay(bytes,level=0) {
    const result=await page.evaluate(args=>window.detect(args),{data:bytes.toString('base64'),level});
    times.push(result.ms);
    return result;
  }
  async function detect(text,rate=178,voice,level=0) {
    return (await replay(clip(text,voice,rate),level)).commands;
  }
  const rates=[158,178,197];
  for (const rate of rates) for (const name of names)
    assert.deepEqual(await detect(name,rate),[name],name+' '+rate);
  for (const line of negative) assert.deepEqual(await detect(line),[],line);
  const known=[];
  for (const line of ['艾丽','露哪']) {
    const {commands,retry}=await replay(clip(line));
    if (line==='露哪') assert.deepEqual(commands,[],line);
    known.push({line,commands,retry});
  }
  times.sort((a,b)=>a-b);
  console.log('PASS Chrome',browser.version(),'names',rates.length*names.length,'controls',negative.length,
    'offline processing p50/p95 ms',times[Math.floor(times.length*.5)],times[Math.floor(times.length*.95)]);
  console.log('Homophone and near-sound probes (separate from controls)',known);
  if (process.argv.includes('--room')) {
    const voices=['Tingting','Meijia','Eddy (中文（中国大陆）)','Flo (中文（中国大陆）)'];
    const controls=['安洁','露哪','杯杯','可口','不要叫安姐','可可刚才唱得真好'];
    const probes=[...names,...controls,'艾丽'];
    for (const [scene,bed,db,attenuate] of [['quiet'],...roomScenes(clip)]) {
      const stats={direct:0,prompt:0,miss:0,hostess:0,falseSwitch:0,controlPrompt:0,homophone:0};
      const byVoice=[];
      for (const [v,voice] of voices.entries()) {
        let direct=0,prompt=0;
        for (const [i,line] of probes.entries()) {
          const raw=clip(line,voice);
          const {commands,retry}=await replay(bed?mixRoom(raw,bed,db,v*probes.length+i,attenuate):raw);
          if (names.includes(line)) {
            for (const hit of [...commands,...retry]) assert.equal(hit,line,scene+' '+voice+' '+line);
            if (commands.length) {
              assert.equal(commands.length,1);
              direct++;
              stats.direct++;
              if (line==='安姐') stats.hostess++;
            } else if (retry.length) { prompt++;stats.prompt++; }
            else stats.miss++;
          } else if (line==='艾丽') {
            stats.homophone+=commands.length;
          } else {
            if (commands.length) console.log('false switch',scene,voice,line,commands);
            stats.falseSwitch+=commands.length;
            stats.controlPrompt+=retry.length;
          }
        }
        byVoice.push([voice.split(' ')[0],direct,prompt]);
      }
      if (bed) {
        const background=await replay(backgroundOnly(bed));
        assert.deepEqual(background.commands,[],scene);
      }
      console.log(scene,bed?db+' dB':'',stats,'voice/direct/prompt',byVoice);
      if (!bed) assert.equal(stats.hostess,voices.length);
      else assert.equal(stats.homophone,0,scene);
      assert.ok(stats.direct>0,scene);
      assert.equal(stats.falseSwitch,0,scene);
    }
  }
  if (process.argv.includes('--noise')) {
    for (const level of [100,350,900]) {
      let hits=0,prompts=0;
      for (const rate of [140,158,165,178,185,197,210]) for (const name of names) {
        const {commands:result,retry}=await replay(clip(name,undefined,rate),level);
        if (retry.length) {assert.deepEqual(retry,[name]);prompts++;}
        if (result.length) {assert.deepEqual(result,[name]);hits++;}
      }
      for (const text of negative) assert.deepEqual(await detect(text,178,undefined,level),[],text);
      console.log('White noise peak PCM16',level,'direct / 35',hits,'prompts',prompts,'controls',negative.length);
    }
  }
  const extraVoices=['Eddy','Flo','Grandma','Grandpa','Reed','Rocko','Sandy','Shelley']
    .map(key=>key+' (中文（中国大陆）)');
  if (process.argv.includes('--near')) {
    const controls=['安洁','姐','大姐','小姐','安检','按揭','安静','王姐','露哪','杯杯','可口',
      '安杰','安街','姐姐','了解','楠姐','别','看见','讲解','谢谢','嗯姐','不要叫安姐','可可刚才唱得真好'];
    let total=0,prompts=0;
    for (const voice of ['Tingting','Meijia',...extraVoices]) for (const line of controls) {
      const {commands,retry}=await replay(clip(line,voice));
      assert.deepEqual(commands,[],voice+' '+line);
      total++;
      prompts+=retry.length;
    }
    console.log('Near sounds and mentions without a switch',total,'prompts',prompts);
  }
  if (process.argv.includes('--voices')) {
    const hits=names.map(()=>0),prompts=names.map(()=>0);
    let controls=0;
    for (const voice of extraVoices) {
      for (const [i,name] of names.entries()) {
        const {commands:result,retry}=await replay(clip(name,voice));
        if (retry.length) {assert.deepEqual(retry,[name]);prompts[i]++;}
        if (result.length) { assert.deepEqual(result,[name]);hits[i]++; }
      }
      for (const text of ['你好','不要叫安姐','可口','贝贝你好','可可刚才唱得真好','可乐','可以','安洁','喝一杯','露娜来敬酒']) {
        assert.deepEqual(await detect(text,178,voice),[],text);
        controls++;
      }
    }
    console.log('Additional synthetic voices, direct hits out of 8 per name',names,hits,'prompts',prompts,'controls',controls);
    assert.ok(hits[0]>=4,'hostess regression');
  }
} finally {
  await browser.close();
  server.close();
}
