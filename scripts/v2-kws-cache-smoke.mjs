// After npm run build, exercise the delivery files with the production static
// handler. No login, audio or production traffic. Count requests on the server:
// Playwright routing would disable the HTTP cache we want to measure.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {cp,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {nameRuntimeFiles} from '../src/name-assets.js';
import {verifyNameAssets} from './verify-name-assets.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const root=await mkdtemp(join(tmpdir(),'ktv-name-cache-'));
const dist=process.argv[2] || 'dist';
const requests=[];
let browser,server;
try {
  const original=await verifyNameAssets(dist,true);
  for (const path of ['src','v2','vendor']) await cp(join(dist,path),join(root,path),{recursive:true});
  for (const file of ['server-handler.mjs','public-assets.mjs'])
    await cp(join('scripts',file),join(root,'scripts',file));
  await writeFile(join(root,'package.json'),'{"type":"module"}');
  const {handleRequest}=await import(pathToFileURL(join(root,'scripts/server-handler.mjs')));
  let freeAt=0;
  server=createServer((req,res)=>{
    if (req.url==='/') return res.end('KWS');
    if (req.url.startsWith('/vendor/')) {
      const end=res.end.bind(res);
      res.end=bytes=>{
        requests.push({path:req.url,size:bytes?.length || 0});
        // Approximate a shared 6 Mbit/s link for these assets only.
        freeAt=Math.max(freeAt,performance.now())+(bytes?.length || 0)/750;
        setTimeout(()=>end(bytes),Math.max(0,freeAt-performance.now()));
      };
    }
    return handleRequest(req,res);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  browser=await chromium.launch({channel:'chrome'});
  const context=await browser.newContext();
  for (const cold of [true,false]) {
    const page=await context.newPage();
    requests.length=0;
    await page.goto('http://127.0.0.1:'+server.address().port);
    const timing=await page.evaluate(async()=>{
      const {prepareNameModel,listenNames}=await import('/v2/role-names.js');
      const start=performance.now();
      let workers=0,resolveReady,worker;
      const ready=new Promise(resolve=>{resolveReady=resolve;});
      window.Worker=class extends Worker {
        constructor(...args) {
          super(...args);
          workers++;
          worker=this;
        }
      };
      const {roomInput}=await import('/v2/room-audio.js');
      const warm=prepareNameModel();
      // Register after the production handler has been installed.
      worker.addEventListener('message',e=>{if(e.data.ready)resolveReady();});
      await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('model timeout')),30000))]);
      const readyAt=performance.now();
      const context=new AudioContext();
      const {stream}=context.createMediaStreamDestination();
      const input=roomInput({context,stream},()=>{throw Error('mock input stopped');});
      const seat=performance.now();
      let connected;
      const started=new Promise(resolve=>{connected=resolve;});
      const listener=listenNames(input,()=>{},()=>{
        if (listener.mode!=='checking') connected();
      },()=>false,undefined,undefined,warm);
      listener.start();
      await Promise.race([started,new Promise((_,reject)=>setTimeout(()=>reject(Error('handoff timeout')),4000))]);
      const result={workers,mode:listener.mode,prepareMs:Math.round(readyAt-start),
        handoffMs:Math.round(performance.now()-seat)};
      listener.close();
      input.dispose();
      await context.close();
      return result;
    });
    assert.equal(timing.workers,1);
    assert.equal(timing.mode,'local');
    assert.equal(requests.length,cold?nameRuntimeFiles.length:0);
    for (const req of requests) assert.ok(req.path.includes('?v=') && req.size);
    const transferred=requests.reduce((sum,r)=>sum+r.size,0);
    if (cold) assert.ok(transferred<original/2);
    console.log(browser.version(),cold?'cold':'new tab',timing,{requests:requests.length,transferred,original});
    await page.close();
  }
} finally {
  await browser?.close();
  server?.close();
  await rm(root,{recursive:true,force:true});
}
