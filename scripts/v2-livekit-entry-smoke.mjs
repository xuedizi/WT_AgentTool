// Local only. Use the pinned LiveKit pilot, a memory database and a fresh browser context per case.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {startPilot} from '../experiments/livekit/server.mjs';
import {createRoomService} from '../server/api.js';
import {livekitConfig,startLivekit} from '../server/livekit.js';
import {attachRealtime} from '../server/realtime.js';
import {handleRequest} from './server-handler.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const sdk='/vendor/livekit-2.26.3.js';
const pilot=await startPilot();
const sfu=await startLivekit(livekitConfig(pilot.appEnvironment()),{});
const rooms=createRoomService({livekit:true,secureCookies:false,onRoomChanged:id=>rt.publish(id)});
let browser, downloads=0, scenario, release;
const server=createServer(async(req,res)=>{
  if(req.url.startsWith('/api/')) return rooms.handle(req,res);
  if(req.url.split('?')[0]===sdk) {
    downloads++;
    if(downloads===1 && ['slow','retry','manual'].includes(scenario))
      await new Promise(resolve=>{release=resolve;});
    if(downloads<=(scenario==='retry'?1:scenario==='manual'?2:0)) {
      res.writeHead(503,{'Cache-Control':'no-store'});
      return res.end();
    }
  }
  return handleRequest(req,res,sfu.files);
});
// Drop one acknowledgement after a real grant. The retry must replace that
// same grant through the production session manager.
let dropGrant=false;
const rt=attachRealtime(server,rooms,{voiceService:{
  ...sfu.service,
  signal(client,message,reply,valid) {
    sfu.service.signal(client,message,payload=>{
      if(dropGrant && payload.type==='voice.sfu.ready') {dropGrant=false;return;}
      reply(payload);
    },valid);
  }
}});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const baseURL='http://127.0.0.1:'+server.address().port;
async function run(name) {
  scenario=name;
  dropGrant=name==='grant';
  downloads=0;
  release=undefined;
  const context=await browser.newContext({baseURL,viewport:{width:390,height:844}});
  const page=await context.newPage();
  const click=title=>page.getByRole('button',{name:title,exact:true}).click();
  const joins=[],errors=[];
  let attended=0;
  page.on('pageerror',err=>errors.push(err.name));
  page.on('websocket',ws=>{
    if(!new URL(ws.url()).pathname.startsWith('/ws/rooms/')) return;
    ws.on('framesent',({payload})=>{
      const msg=JSON.parse(payload);
      if(msg.type==='voice.sfu.join') joins.push(msg.mode);
    });
    ws.on('framereceived',({payload})=>{
      if(JSON.parse(payload).type==='chat.attending') attended++;
    });
  });
  await page.addInitScript(()=>{
    window.requests=0;
    navigator.mediaDevices.getUserMedia=async()=>{
      window.requests++;
      throw new DOMException('Denied','NotAllowedError');
    };
  });
  await page.goto('/');
  await page.getByLabel('贵姓').fill('林');
  await page.getByLabel('邮箱地址').fill(randomUUID()+'@example.test');
  await click(name==='text'?'仅文字进入':name==='deny'?'进入包间并开麦':'只听进入');
  await page.getByRole('button',{name:'开始体验'}).waitFor();
  if(name!=='text') {
    const until=Date.now()+5000;
    while(!downloads && Date.now()<until) await page.waitForTimeout(50);
    assert.equal(downloads,1);
  }
  assert.equal(joins.length,0);
  await click('开始体验');
  await page.getByRole('button',{name:'跳过行车',includeHidden:true}).waitFor({state:'attached'});
  const {roomId}=await (await page.request.get('/api/me')).json();
  for(const payload of [{from:'driving'},{from:'driving',to:'seated'}]) {
    const r=await page.request.post('/api/rooms/'+roomId+'/command',{data:{id:randomUUID(),type:'journey.skip',payload}});
    assert.ok(r.ok());
  }
  if(release) {
    await page.locator('.rv-info').filter({hasText:'正在准备语音'}).waitFor();
    if(name==='slow') await page.waitForTimeout(21500);
    assert.deepEqual(joins,[]);
    release();
  }
  if(name==='manual') {
    const button=page.getByRole('button',{name:'重新收听',exact:true});
    await button.waitFor();
    assert.equal(downloads,2);
    assert.deepEqual(joins,[]);
    await button.click();
  }
  if(name==='text') {
    await page.waitForTimeout(500);
    assert.equal(downloads,0);
    assert.deepEqual(joins,[]);
  } else {
    await page.locator('.rv-mic[aria-description="已关麦 · 只听"]').waitFor();
    assert.equal(attended,1);
    assert.deepEqual(joins,name==='grant'?['listen','listen']:['listen']);
    assert.equal(downloads,name==='manual'?3:name==='retry'?2:1);
    assert.equal(await page.locator('.voice-controls [role=status]').first().textContent(),'已关麦 · 只听');
    if(name==='slow') {
      const next=await context.newPage();
      await next.goto('/');
      await next.evaluate(async()=>{
        const adapter=await import('/v2/voice-transport.js');
        adapter.prepareVoice();
      });
      await next.waitForFunction(()=>!!window.LivekitClient?.Room);
      assert.equal(downloads,1,'versioned SDK must come from cache');
    }
  }
  assert.equal(await page.evaluate(()=>window.requests),Number(name==='deny'));
  assert.deepEqual(errors,[]);
  await context.close();
  console.log('PASS',name,'SDK requests',downloads,'grants requested',joins.length,'attending',attended);
}
try {
  browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  console.log('Chrome',browser.version());
  for(const scenario of ['text','deny','retry','manual','slow','grant']) await run(scenario);
} finally {
  release?.();
  await browser?.close();
  rt.close();server.close();rooms.close();
  await sfu.service.drain();
  await pilot.close();
}
