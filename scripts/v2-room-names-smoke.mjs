// Real browser recognizer, synthetic microphone, isolated temporary Chrome profile.
// --install explicitly requests the browser's offline Chinese language pack.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {handleRequest} from './server-handler.mjs';
import {speech} from './room-voice-fixtures.mjs';
import {installMic} from './room-voice-live.mjs';
import {roleName} from '../src/room-roles.js';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const server=createServer((req,res)=>{
  if (req.url!=='/') return handleRequest(req,res);
  res.setHeader('Content-Type','text/html');
  res.end('<button>Install</button>');
});
const install=process.argv.includes('--install');
const browser=await chromium.launch({channel:'chrome',
  // Playwright normally disables the component updater that supplies the pack.
  ignoreDefaultArgs:install?['--disable-component-update','--disable-background-networking']:[],
  args:['--autoplay-policy=no-user-gesture-required','--use-fake-device-for-media-stream']});
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const page=await browser.newPage();
  await page.addInitScript(installMic);
  await page.goto('http://127.0.0.1:'+server.address().port);
  const ids=['hostess','luna','coco','iris','beibei'];
  await page.evaluate(async ids=>{
    const {localNames,nameCommand}=await import('/v2/role-names.js');
    const roles=ids.map(id=>({id}));
    await navigator.mediaDevices.getUserMedia({audio:true});
    window.calls=[];
    window.listener=localNames(window.mic,text=>{
      const result=nameCommand(text,roles);
      if (result?.id) window.calls.push(result.id);
    },()=>{});
    document.querySelector('button').onclick=()=>window.listener.install();
    await window.listener.start();
  },ids);
  const mode=()=>page.evaluate(()=>window.listener.mode);
  console.log('Chrome',browser.version(),await mode());
  if (await mode()==='downloadable' && install) {
    await page.click('button');
    await page.waitForFunction(()=>window.listener.mode!=='installing',null,{timeout:120000});
  }
  if (await mode()!=='local') {
    console.log('SKIP offline zh-CN not ready, no audio tested');
    if (install) process.exitCode=1;
  } else {
    const other=['不要叫安姐','可可刚才唱得真好','让露娜来敬酒','安姐和露娜','可以','看看','好的',
      '再见','谢谢','贝贝你好','可口','我来','大家晚上好'];
    let hits=0,errors=0;
    for (const rate of [178,158,197]) for (const id of ids)
      await check(roleName(id),rate,[id]);
    for (const text of other) await check(text,178,[]);
    async function check(text,rate,expected) {
      await page.evaluate(data=>window.say(data),speech(text,rate).toString('base64'));
      await page.waitForTimeout(1800);
      assert.equal(await mode(),'local');
      const calls=await page.evaluate(()=>window.calls.splice(0));
      if (JSON.stringify(calls)!==JSON.stringify(expected)) errors++;
      else if (expected.length) hits++;
    }
    console.log('Synthetic names matched',hits,'of 15, total mismatches including controls',errors);
    assert.equal(errors,0);
  }
} finally {
  await browser.close();
  server.close();
}
