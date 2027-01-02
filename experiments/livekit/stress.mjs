import { chromium } from 'playwright-core';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { visitors } from './visitors.mjs';
import { inspect } from './diagnostics.js';
import { site } from './site.mjs';
import { quality, readServer, loadStats, mobileMetrics } from './performance.js';

const [transport,mode,...flags] = process.argv.slice(2);
const sfu = transport === 'livekit';
const soak = mode === 'soak';
const drain = flags.includes('--drain');
const shared = flags.includes('--shared');
const red = flags.includes('--red');
const duration = flags.filter(f=>/^--minutes=[1-9]\d*$/.test(f));
const minutes = duration.length ? Number(duration[0].split('=')[1]) : 10;
assert.ok(duration.length<=1 && Number.isSafeInteger(minutes*2),'Invalid soak duration');
const mobile = mode === 'mobile' || mode === 'handoff';
const relay = mode === 'relay' || mobile;
assert.ok((sfu || transport === 'mesh') && ['scene','relay','load','soak','mobile','handoff'].includes(mode));
assert.ok(sfu || (!red && mode !== 'load' && !soak));
assert.ok(flags.every(flag => flag === '--red' || (mode==='load' && flag==='--shared') ||
  (mode==='handoff' && !sfu && flag==='--group') ||
  (mode==='relay' && ['--pair','--audio-only'].includes(flag)) ||
  (soak && (duration.includes(flag) || flag==='--drain'))),
  'Unexpected options for stress mode');
const n = flags.includes('--group') ? 4 : flags.includes('--pair') || mode==='handoff' ? 2 : 10;
const fullScene = mode === 'scene' || (relay && n===10 && !flags.includes('--audio-only'));
const views = mobile ? 1 : fullScene ? n : 0;
for (const key of ['STUN_URLS','TURN_URLS','TURN_SECRET','TURN_FORCE_RELAY','PUBLIC_ORIGIN']) delete process.env[key];
const launch = () => chromium.launch({channel:'chrome', headless:true,
  args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--enable-unsafe-swiftshader']});
const browsers = [await launch()];
let app,pilot,turn;
const groups = [];

async function populate() {
  // Keep rendering and audio device resources independent between rooms.
  if (groups.length && !shared) browsers.push(await launch());
  const group = visitors(browsers.at(-1),app,pilot);
  groups.push(group);
  const start = performance.now();
  for (let i=0;i<n;i++) {
    const ice = await turn?.client();
    const page = await group.visitor({scene:i<views,seated:!!views,ice,mobile});
    const mic = page.getByRole('button',{name:'开麦',exact:true});
    if (mobile) {
      await mic.tap();
      await page.getByRole('button',{name:'成员音量与发言提示'}).tap();
      await page.locator('.members').waitFor({state:'visible'});
    } else await mic.click();
    console.error('joined',groups.length,i+1);
  }
  await Promise.all(group.pages.map(page => page.waitForFunction(() =>
    window.micResult && window.micResult !== 'pending',null,{timeout:15000})));
  const captureFailures = (await inspect([group])).filter(row=>row.reason==='capture');
  if (captureFailures.length) {
    console.error(JSON.stringify({room:groups.length,captureFailures:captureFailures.map(
      ({seat,capture})=>({seat,capture}))}));
    throw Error('Microphone capture failed before playback check');
  }
  await Promise.all(group.pages.map(page => page.waitForFunction(({expected,sfu}) => {
    const audio = [...document.querySelectorAll('audio[playsinline]')];
    const connections = window.connections.filter(pc => pc.connectionState === 'connected');
    return (sfu ? connections.length > 0 : connections.length === expected) &&
      audio.length === expected && audio.every(el => !el.paused && !el.muted);
  }, {expected:n-1,sfu}, {timeout:60000}))).catch(async error => {
    console.error(JSON.stringify({incomplete:await inspect(groups)}));
    throw error;
  });
  console.error('room ready',groups.length,Math.round(performance.now()-start),'ms');
  for (const page of group.pages.slice(0,views)) {
    await page.waitForFunction(count => {
      const scene = window.BABYLON?.Engine.LastCreatedScene;
      return scene?.getTransformNodeByName('changle-weiyang')?.isEnabled() &&
        scene.meshes.filter(node=>/^member-.*-torso$/.test(node.name) && node.isEnabled()).length === count;
    }, n);
    const renderer = await page.evaluate(count => {
      const scene = BABYLON.Engine.LastCreatedScene;
      window.testScene = scene;
      window.expectedGuests = count;
      const ctx = scene.getEngine().getRenderingCanvas().getContext('webgl2');
      const ext = ctx.getExtension('WEBGL_debug_renderer_info');
      return ctx.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : ctx.RENDERER);
    }, n);
    if (page===group.pages[0]) console.log(JSON.stringify({renderer}));
  }
}

async function snapshot() {
  return Promise.all(groups.map(g=>g.capture()));
}

async function measure(profile,seconds) {
  const read = async () => readServer(await pilot.metrics(), performance.now());
  const counters = [];
  if (soak || mobile) assert.deepEqual(await inspect(groups),[]);
  const before = await snapshot();
  const baseline = turn?.totals();
  if (pilot) counters.push(await read());
  const started = performance.now();
  for (let i=1;i<=seconds;i++) {
    await sleep(Math.max(0,started+1000*i-performance.now()));
    if (pilot) counters.push(await read());
    if ((soak || mobile) && i%5===0) assert.deepEqual(await inspect(groups),[]);
  }
  const after = await snapshot();
  const rooms = after.map((group,i) => quality(before[i],group,sfu,relay));
  const load = pilot ? loadStats(counters) : undefined;
  const network = turn?.totals();
  if (network) for (const key of Object.keys(network)) network[key] -= baseline[key];
  const rendered = mobile ? mobileMetrics(before[0][0],after[0][0]) : undefined;
  console.log(JSON.stringify({profile,seconds,rooms,load,network,rendered}));
  if (pilot) {
    assert.equal(load.users,groups.length*n);
    assert.equal(load.rooms,groups.length);
    if (groups.length) assert.ok(load.inKbps > 0 && load.outKbps > 0, 'Missing server traffic');
  }
  if (turn) {
    assert.ok(network.sent>0);
    if (profile==='loss') assert.ok(network.randomDrops>0);
  }
  if (mobile || ['direct','clean','recovery'].includes(profile)) assert.ok(rooms.every(r=>r.complete));
}

try {
  console.log(JSON.stringify({transport,mode,red,n,views,shared,chrome:browsers[0].version()}));
  if (sfu) pilot = await (await import('./server.mjs')).startPilot({red,monitor:true});
  if (relay) turn = await (await import('./relay.mjs')).startRelay();
  app = await site(pilot);
  if (mobile) {
    await populate();
    await sleep(5000);
    if (mode === 'handoff') {
      const { handoff } = await import('./handoff.mjs');
      await handoff(groups[0],turn,sfu);
    } else {
      await measure('members-open',20);
      await Promise.all(groups[0].pages.map(async page => {
        await page.getByRole('button',{name:'房间操作'}).tap();
        await page.locator('.members').waitFor({state:'hidden'});
      }));
      await sleep(2000);
      await measure('members-closed',20);
      turn.set('limited',0);
      await sleep(2000);
      await measure('one-limited',20);
    }
  } else if (soak) {
    if (drain) await measure('idle',5);
    for (let i=0;i<3;i++) await populate();
    await sleep(5000);
    const started = performance.now();
    for (let i=0;i<minutes*2;i++) await measure('direct',30);
    if (drain) {
      const elapsedSeconds = Math.round((performance.now()-started)/1000);
      groups.forEach(group=>group.verify());
      const leaving = performance.now();
      await Promise.all(browsers.map(browser=>browser.close()));
      groups.length = 0;
      for (;;) {
        const {rooms,users} = readServer(await pilot.metrics(),performance.now());
        if (!rooms && !users) break;
        assert.ok(performance.now()-leaving < 90000, 'SFU did not drain');
        await sleep(1000);
      }
      await pilot.drain();
      assert.equal((await pilot.admin.listRooms()).length,0);
      console.log(JSON.stringify({elapsedSeconds,drainMs:Math.round(performance.now()-leaving)}));
      await measure('drained',30);
    }
  } else if (mode==='load') {
    await measure('idle',5);
    for (let i=0;i<3;i++) {
      await populate();
      await sleep(5000);
      await measure('direct',30);
    }
  } else {
    await populate();
    await sleep(5000);
    for (const profile of (relay ? ['clean','loss','limited','recovery'] : ['direct'])) {
      turn?.set(profile);
      await sleep(2000);
      await measure(profile,relay ? 12 : 30);
    }
  }
  groups.forEach(group=>group.verify());
} finally {
  try {
    try { await Promise.all(browsers.map(browser=>browser.close())); } finally { await app?.close(); }
  } finally {
    try { await pilot?.close(); } finally { await turn?.close(); }
  }
}
