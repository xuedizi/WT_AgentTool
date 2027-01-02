import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from './diagnostics.js';
import { quality } from './performance.js';

export async function handoff(group,turn,sfu) {
  const [page] = group.pages;
  const button = name => page.getByRole('button',{name,exact:true});
  const resetTrace = () => Promise.all(group.pages.map(p=>p.evaluate(()=>{
    window.iceTrace.length = 0;
    window.traceStart = performance.now();
  })));
  const traces = () => Promise.all(group.pages.map(p=>p.evaluate(()=>window.iceTrace.map(
    ([time,event])=>[Math.round(time-window.traceStart),event]))));
  const slider = page.locator('.member-volume input').first();
  await slider.fill('25');
  await button('音乐与声音').tap();
  const volumeOK = () => page.evaluate(() =>
    [...document.querySelectorAll('audio[playsinline]')].filter(el=>el.volume===.2).length===1);
  assert.ok(await volumeOK());

  async function recover(timeout) {
    const start = performance.now();
    for (;;) {
      if (!(await inspect([group])).length) {
        const before = await group.capture();
        await sleep(250);
        const after = await group.capture();
        if (after.every((row,i) => Object.entries(row.inbound).some(([id,r]) =>
          r.packets > before[i].inbound[id]?.packets && r.samples > before[i].inbound[id]?.samples)) &&
          !(await inspect([group])).length && quality(before,after,sfu,true).complete) {
          assert.ok(await volumeOK(), 'Member mix changed');
          return Math.round(performance.now()-start);
        }
      }
      if (performance.now()-start >= timeout) return null;
      await sleep(150);
    }
  }

  async function manual() {
    if (await button('开麦').isVisible()) await button('开麦').tap();
    else await button('重新连接语音').tap();
    return recover(20000);
  }

  const verify = async profile => {
    const before = await group.capture();
    await sleep(3000);
    const result = quality(before,await group.capture(),sfu,true);
    assert.ok(result.complete);
    assert.deepEqual(await inspect([group]),[]);
    assert.ok(await volumeOK());
    console.log(JSON.stringify({profile,result}));
  };
  await verify('baseline');
  if (group.pages.length>2) {
    await Promise.all(group.pages.map(p=>p.evaluate(()=>{
      window.initialPCs=window.connections.slice();
    })));
  }
  for (const scenario of ['pause','rebind']) {
    await resetTrace();
    turn.set('offline',0);
    const start = performance.now();
    await sleep(2000);
    const first = (await group.capture())[0];
    await sleep(1000);
    const last = (await group.capture())[0];
    assert.ok(Object.keys(first.inbound).length && Object.entries(first.inbound).every(
      ([key,r])=>last.inbound[key]?.packets === r.packets), 'No confirmed RTP interruption');
    const {blockedUp,blockedDown} = turn.totals();
    assert.ok(blockedUp>0 && blockedDown>0);
    if (scenario==='rebind') turn.rebind(0);
    turn.set('clean',0);
    const blockedMs = Math.round(performance.now()-start);
    const automaticMs = await recover(35000);
    const manualMs = automaticMs == null ? await manual() : null;
    const trace=await traces();
    console.log(JSON.stringify({scenario,blockedMs,blockedUp,blockedDown,automaticMs,manualMs,trace}));
    assert.ok(automaticMs != null || manualMs != null, 'Media did not recover');
    if (group.pages.length>2) {
      const restarts=trace.flat().filter(([,event])=>event==='restart').length;
      assert.ok(restarts<=group.pages.length-1,'Extra ICE restart for a single outage');
      for (const p of group.pages) {
        assert.ok(await p.evaluate(()=>window.connections.length===window.initialPCs.length &&
          window.initialPCs.every(pc=>pc.connectionState==='connected')), 'Peer connection replaced');
      }
    }
    await verify(scenario);
  }

  await resetTrace();
  const start = performance.now();
  await page.evaluate(() => {
    window.previousSocket = window.roomSocket;
    window.roomSocket.close();
  });
  await page.waitForFunction(()=> window.connections.every(pc=>pc.connectionState==='closed')
    && !document.querySelector('audio[playsinline]'),null,{timeout:5000,polling:25});
  const cleanupMs = Math.round(performance.now()-start);
  await page.waitForFunction(()=>window.previousSocket!==window.roomSocket && window.roomSocket.readyState===1 &&
    document.querySelector('.connection').textContent==='已连接',null,{timeout:15000});
  const socketMs = Math.round(performance.now()-start);
  if (sfu) {
    await sleep(1500);
    assert.ok(await button('开麦').isVisible());
    assert.ok(await page.evaluate(()=>window.connections.every(pc=>pc.connectionState==='closed')));
  }
  const mediaMs = sfu ? await manual() : await recover(20000);
  console.log(JSON.stringify({scenario:'ws',cleanupMs,socketMs,manual:sfu,mediaMs,trace:await traces()}));
  assert.notEqual(mediaMs,null);
  await verify('ws');
}
