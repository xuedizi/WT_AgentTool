// No application, ICE, room, or SFU. Only fake audio input in isolated contexts.
import { chromium } from 'playwright-core';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const browsers = [];
async function open() {
  const browser = await chromium.launch({channel:'chrome',headless:true,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  browsers.push(browser);
  return browser;
}
async function capture(page) {
  return page.evaluate(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio:{echoCancellation:true,noiseSuppression:true},video:false
      });
      window.mic = stream.getAudioTracks()[0];
      return window.mic.readyState;
    } catch (e) {
      return ['AbortError','NotAllowedError','NotFoundError','NotReadableError','OverconstrainedError']
        .includes(e.name) ? e.name : 'OtherError';
    }
  });
}
async function probe(browser,n) {
  const pages=[], results=[];
  for (let i=0;i<n;i++) {
    const ctx = await browser.newContext({permissions:['microphone']});
    await ctx.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<title>test</title>'}));
    const page = await ctx.newPage();
    await page.goto('http://127.0.0.1/');
    pages.push(page);
    results.push(await capture(page));
  }
  return {pages,results};
}

try {
  const a = await open();
  const {pages,results} = await probe(a,20);
  const other = await probe(await open(),4);
  console.log(JSON.stringify({chrome:a.version(),results,second:other.results}));
  assert.ok(results[0]==='live' && other.results.every(v=>v==='live'));
  const blocked = results.findIndex(v=>v!=='live');
  if (blocked >= 0) {
    const retry = await capture(pages[blocked]);
    await pages[0].evaluate(()=>window.mic.stop());
    await sleep(1000);
    const afterStop = await capture(pages[blocked]);
    console.log(JSON.stringify({seat:blocked+1,retry,afterStop}));
    assert.equal(afterStop,'live');
  }
} finally {
  await Promise.all(browsers.map(browser=>browser.close()));
}
