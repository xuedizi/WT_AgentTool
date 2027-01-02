import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { site } from './site.mjs';
import { startPilot } from './server.mjs';
import { visitors } from './visitors.mjs';
import { switchboard } from './switchboard.js';
import { inspect } from './diagnostics.js';
import { quality } from './performance.js';
import { handshake } from '../../server/livekit-handshake.js';

for (const key of ['STUN_URLS','TURN_URLS','TURN_SECRET','TURN_FORCE_RELAY','PUBLIC_ORIGIN']) delete process.env[key];
const browser = await chromium.launch({channel:'chrome',headless:true,
  args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
let app, sfu;
const button = (p,name) => p.getByRole('button',{name,exact:true});
async function enter(group,n) {
  for (let i=0; i<n; i++) {
    const page=await group.visitor();
    await page.getByText('Mesh 已就绪，请主动加入语音',{exact:true}).waitFor();
    await page.evaluate(()=>{
      window.originalSocket=window.roomSocket;
      const devices=navigator.mediaDevices;
      const capture=devices.getUserMedia.bind(devices);
      devices.getUserMedia=async opts=>{
        const stream=await capture(opts);
        window.lastInput=stream.getAudioTracks()[0];
        return stream;
      };
    });
  }
}
async function join(group) {
  await Promise.all(group.pages.map(p=>button(p,'开麦').click()));
  const deadline=performance.now()+30000;
  while (true) {
    const failures=await inspect([group]);
    if (!failures.length) break;
    if (performance.now()>deadline) assert.deepEqual(failures,[]);
    await sleep(150);
  }
}
async function measure(group,sfu) {
  await sleep(500);
  const before=await group.capture();
  await sleep(2000);
  const result=quality(before,await group.capture(),sfu,false);
  assert.ok(result.complete);
  assert.deepEqual(await inspect([group]),[]);
  return {pc:result.pc,tx:result.tx,rx:result.rx};
}
async function stopped(group,label) {
  await Promise.all(group.pages.map(async page=>{
    await page.getByText(label+' 已就绪，请主动加入语音',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>window.connections.every(pc=>pc.connectionState==='closed') &&
      window.originalSocket===window.roomSocket && window.roomSocket.readyState===1 &&
      window.lastInput.readyState==='ended' && !document.querySelector('audio[playsinline]')));
    assert.ok(await button(page,'开麦').isVisible());
    assert.equal(await page.locator('.members li').count(),group.pages.length);
  }));
}

try {
  sfu=await startPilot();
  // Retain one disposable grant only in memory for the negative handshake.
  let credential;
  const board=switchboard({...sfu,signal(client,msg,send,valid) {
    sfu.signal(client,msg,payload=>{
      if (payload.type==='voice.sfu.ready') credential=payload.token;
      send(payload);
    },valid);
  }});
  app=await site(board);
  const main=visitors(browser,app,board), other=visitors(browser,app,board);
  await enter(main,10);
  await enter(other,2);
  const [id,control]=board.roomIds();
  assert.ok(id && control && id!==control);
  await join(other);
  const before=await other.capture();
  await join(main);
  const audio=main.pages[0].locator('audio[playsinline]');
  await main.pages[0].locator('.member-volume input').first().fill('25');
  const mixed=async()=>assert.equal(await audio.evaluateAll(els=>els.filter(el=>el.volume===.2).length),1);
  await mixed();
  console.log(JSON.stringify({stage:'start',...board.status(id),...await measure(main,false)}));
  for (const target of ['livekit','mesh','livekit','outage']) {
    const start=performance.now();
    const {epoch}=board.status(id);
    if (target==='outage') {
      await sfu.close();
      await board.fallback;
    } else {
      const change=board.change(id,epoch,target);
      assert.equal(board.change(id,epoch,target),change);
      await change;
    }
    const state=board.status(id);
    const active=target==='livekit';
    assert.equal(state.mode,active?'livekit':'mesh');
    assert.equal(state.epoch,epoch+2);
    assert.equal(board.status(control).epoch,0);
    await stopped(main,active?'LiveKit':'Mesh');
    const barrierMs=Math.round(performance.now()-start);
    if (target==='mesh') {
      assert.ok(credential);
      assert.equal(await handshake(sfu.url,credential),401);
      credential=undefined;
    }
    const joining=performance.now();
    await join(main);
    const joinMs=Math.round(performance.now()-joining);
    await mixed();
    if (active) {
      const rooms=await sfu.admin.listRooms();
      const occupants=await Promise.all(rooms.map(room=>sfu.admin.listParticipants(room.name)));
      assert.deepEqual(occupants.filter(list=>list.length).map(list=>list.length),[10]);
      assert.ok(occupants.flat().every(p=>p.tracks.length===1 && !p.permission.canPublishData));
    }
    console.log(JSON.stringify({stage:target,...state,barrierMs,joinMs,
      ...await measure(main,active),...(target==='mesh'?{oldGrant:401}:{})}));
  }
  const independent=quality(before,await other.capture(),false,false);
  assert.ok(independent.complete);
  assert.ok(await Promise.all(other.pages.map(p=>p.evaluate(()=>window.connections.length===1)))
    .then(values=>values.every(Boolean)));
  console.log(JSON.stringify({stage:'control',...board.status(control),rx:independent.rx}));
  main.verify();
  other.verify();
} finally {
  try { await browser.close(); } finally {
    try { await app?.close(); } finally { await sfu?.close(); }
  }
}
