// Local WebKit with emulated mobile profiles. No hardware capture or cloud access.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const {webkit,devices} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const url = new URL('/v2/sofa-voice.js', process.env.KTV_SMOKE_URL || 'http://127.0.0.1:4173/');
assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname));
const browser = await webkit.launch();
try {
  for (const profile of ['iPhone 13','iPad Pro 11']) {
    const page = await browser.newPage(devices[profile]);
    await page.goto(url.href);
    await page.evaluate(async () => {
      const {createSofaVoice} = await import('/v2/sofa-voice.js');
      const {createVoiceEntry} = await import('/v2/voice-entry.js');
      document.body.innerHTML = '<button>Start</button>';
      const stats = window.stats = {before:navigator.audioSession?.type, requests:0, sent:0, peak:0};
      const local = window.local = {};
      let meter;
      const DeviceContext = AudioContext;
      window.AudioContext = class extends AudioContext {
        constructor(...args) {
          super(...args);
          window.playback = this;
        }
        createGain() {
          const gain = super.createGain();
          if (!meter) {
            meter = this.createAnalyser();
            gain.connect(meter);
            const samples = new Float32Array(meter.fftSize);
            const timer = setInterval(() => {
              meter.getFloatTimeDomainData(samples);
              stats.peak = Math.max(stats.peak,...samples);
              if (this.state === 'closed') clearInterval(timer);
            },10);
          }
          return gain;
        }
      };
      Object.defineProperty(MediaDevices.prototype,'getUserMedia',{value:async () => {
        stats.requests++;
        // Keep the simulated input independent of playback suspension.
        const device = window.device = new DeviceContext();
        const dest = device.createMediaStreamDestination();
        const osc = device.createOscillator();
        osc.connect(dest);
        osc.start();
        return dest.stream;
      }});
      const chat = window.chat = createSofaVoice({
        local, now:Date.now, paint(){}, voice:{reserveForChat:()=>true},
        speech:{stop(){},play:async()=>true}, title:()=>'林总', volume:()=>.8
      });
      chat.connection(msg => {
        if (msg.type === 'chat.audio') stats.sent++;
        if (msg.type === 'chat.listen') stats.listening = true;
        if (msg.type === 'chat.played') stats.done = msg.turn;
        return true;
      });
      chat.onChat({type:'chat.available'});
      const fire = (type,data) => chat.onChat({type:'chat.'+type,session:1,data});
      const button = document.querySelector('button');
      button.onclick = async () => {
        const entry = createVoiceEntry();
        await entry.prepare();
        await chat.start('round',entry);
        stats.during = navigator.audioSession?.type;
        const tone = Int16Array.from({length:4000},(_,i)=>Math.round(3000*Math.sin(i*.12)));
        const audio = btoa(String.fromCharCode(...new Uint8Array(tone.buffer)));
        for (let i=0;i<3;i++) fire('greeting',audio);
        fire('ready',{greeting:true});
        chat.advanceGreeting({id:'round',greetingAt:1,listenAt:4001},1);
        await new Promise(resolve=>setTimeout(resolve,140));
        await window.playback.suspend();
        while (!stats.listening) await new Promise(resolve=>setTimeout(resolve,10));
        stats.sentBeforeGreeting = stats.sent;
        stats.greetingPeak = stats.peak;
        stats.peak = 0;
        fire('reply',1);
        fire('text','林总，你好');
        for (let i=0;i<5;i++) fire('audio',audio);
        fire('done');
        await new Promise(resolve=>setTimeout(resolve,200));
        await window.playback.suspend();
        button.onclick = chat.resume;
        button.textContent = 'Resume';
      };
    });
    await page.getByText('Start').click();
    await page.waitForFunction(()=>window.stats.listening && window.local.live?.sound === 'blocked',null,{timeout:6000});
    await page.getByText('Resume').click();
    await page.waitForFunction(()=>window.stats.done === 1 && window.stats.sent && window.stats.peak > .02);
    const result = await page.evaluate(() => {
      window.chat.stop();
      void window.device.close();
      return {...window.stats,after:navigator.audioSession?.type};
    });
    assert.equal(result.during,'play-and-record');
    assert.ok(result.greetingPeak > .02);
    assert.equal(result.requests,1);
    assert.equal(result.sentBeforeGreeting,0);
    assert.equal(result.before,result.after);
    console.log('PASS WebKit simulation',profile,result);
    await page.close();
  }
} finally {
  await browser.close();
}
