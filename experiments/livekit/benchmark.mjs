import { chromium } from 'playwright-core';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { visitors } from './visitors.mjs';
import { compare } from './stats.js';
import { site } from './site.mjs';

const sfu = process.argv[2] === 'livekit';
assert.ok(sfu || process.argv[2] === 'mesh', 'Choose mesh or livekit');
for (const key of ['STUN_URLS','TURN_URLS','TURN_SECRET','TURN_FORCE_RELAY','PUBLIC_ORIGIN']) delete process.env[key];
const browser = await chromium.launch({channel:'chrome', headless:true,
  args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
let pilot, app, pages, capture;
const button = (page,name) => page.getByRole('button',{name,exact:true});
async function measure(k) {
  await Promise.all(pages.map((page,i) => page.waitForFunction(expected => {
    const audio = [...document.querySelectorAll('audio[playsinline]')];
    return audio.length === expected && audio.every(el => !el.paused && !el.muted);
  }, sfu ? k-Number(i<k) : pages.length-1)));
  const start = Date.now();
  let result;
  do {
    const before = await capture();
    await sleep(3000);
    result = compare(before, await capture(), k, sfu);
    if (result.complete) break;
  } while (Date.now()-start < 30000);
  console.log(JSON.stringify(result));
  assert.ok(result.complete, 'Missing or duplicate audio directions');
}

try {
  console.log(process.argv[2], browser.version(), {red:process.argv.includes('--red')});
  if (sfu) pilot = await (await import('./server.mjs')).startPilot({red:process.argv.includes('--red')});
  if(process.argv.includes('--app')) {
    assert.ok(sfu && !process.argv.includes('--red'));
    const { application } = await import('./application.mjs');
    app = await application(pilot);
  } else app = await site(pilot);
  const group = visitors(browser,app,pilot);
  const {visitor} = group;
  ({pages,capture} = group);
  for (const n of [2,4,6,10]) {
    while (pages.length < n) await button(await visitor(),'开麦').click();
    await sleep(2000);
    await measure(n);
  }
  for (const page of pages.slice(2)) await button(page,'静音').click();
  await sleep(3000);
  await measure(2);
  if (sfu) {
    await (await import('./checks.mjs')).checks(pages, pilot);
  }
  group.verify();
} finally {
  await browser.close();
  try { await app?.close(); } finally { await pilot?.close(); }
}
