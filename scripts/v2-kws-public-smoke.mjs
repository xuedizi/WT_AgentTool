// Usage: node scripts/v2-kws-public-smoke.mjs https://<deployed-origin>
// Exercise the public opt-in without submitting the form or requesting audio.
// HTTP routing would disable Chrome's cache. Read timing inside the real Worker.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nameAssetPath,nameRuntimeFiles} from '../src/name-assets.js';

const site=new URL(process.argv[2]);
assert.ok(site.protocol==='https:' && site.href===site.origin+'/','Supply only the HTTPS site origin');
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const expected=nameRuntimeFiles.map(nameAssetPath).sort();
const profile=await mkdtemp(join(tmpdir(),'ktv-name-profile-'));

function instrument() {
  const counts=window.nameProbe={workers:0,mics:0,jobs:0};
  navigator.mediaDevices.getUserMedia=async()=>{counts.mics++;throw Error('Audio disabled');};
  window.Worker=class extends Worker {
    constructor(url,...rest) {
      super(url,...rest);
      if (new URL(url,location.href).pathname!=='/v2/name-worker.js') return;
      counts.workers++;
      const start=performance.now();
      this.addEventListener('message',({data})=>{
        if (data.ready) counts.readyMs=Math.round(performance.now()-start);
        if (data.error) counts.error=true;
      });
      const send=this.postMessage.bind(this);
      this.postMessage=(...args)=>{counts.jobs++;return send(...args);};
    }
  };
}

async function measure(page,phase) {
  if (phase==='reload') await page.reload();
  else await page.goto(site.href);
  assert.equal(new URL(page.url()).origin,site.origin);
  const opt=page.locator('input[name=names]');
  await opt.waitFor();
  assert.equal(await opt.isChecked(),false);
  assert.equal(await page.evaluate(()=>window.nameProbe.workers),0);
  const [worker]=await Promise.all([
    page.waitForEvent('worker',w=>w.url().endsWith('/v2/name-worker.js')),
    opt.check()
  ]);
  await page.waitForFunction(()=>window.nameProbe.readyMs || window.nameProbe.error,undefined,{timeout:90000});
  const {workers,mics,jobs,readyMs}=await page.evaluate(()=>window.nameProbe);
  assert.ok(readyMs && workers===1 && mics===0 && jobs===0);
  const files=await worker.evaluate(()=>performance.getEntriesByType('resource')
    .filter(r=>new URL(r.name).pathname.startsWith('/vendor/'))
    .map(r=>({url:r.name,transfer:r.transferSize,body:r.encodedBodySize,raw:r.decodedBodySize})));
  assert.deepEqual(files.map(f=>f.url).sort(),expected.map(path=>site.origin+path));
  const network=files.filter(f=>f.transfer>0);
  const bytes=network.reduce((n,f)=>n+f.body,0);
  console.log(phase,{readyMs,networkFiles:network.length,bytes,workers,mics,jobs});
  if (phase==='cold') {
    assert.equal(network.length,expected.length);
    assert.ok(network.every(f=>f.body>0 && f.body<f.raw),'Expected compressed model files');
  } else assert.equal(network.length,0,'Name assets were not fully cached');
}

async function run(phases) {
  const context=await chromium.launchPersistentContext(profile,{channel:'chrome'});
  try {
    await context.addInitScript(instrument);
    let page=context.pages()[0];
    for (const phase of phases) {
      if (phase==='new tab') {
        const next=await context.newPage();
        await page.close();
        page=next;
      }
      await measure(page,phase);
    }
  } finally { await context.close(); }
}

try {
  await run(['cold','new tab','reload']);
  await run(['restart']);
} finally { await rm(profile,{recursive:true,force:true}); }
