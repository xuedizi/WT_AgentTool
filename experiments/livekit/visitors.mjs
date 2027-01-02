import assert from 'node:assert/strict';
import { sample } from './stats.js';

export function visitors(browser,app,pilot) {
  let invitation, errors = 0, meshRequests = 0;
  const pages = [], clients = [];
  const button = (page,name) => page.getByRole('button',{name,exact:true});
  async function visitor({scene=false, seated=false, ice, mobile=false} = {}) {
    const viewport = mobile ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}
      : seated ? {viewport:{width:960,height:540}} : {};
    const ctx = await browser.newContext({ permissions:['microphone'], ...viewport });
    await ctx.route('**/*', async route => {
      const url = route.request().url();
      if (pilot && url.startsWith(pilot.url.replace('ws:', 'http:') + '/')) return route.continue();
      if (!url.startsWith(app.origin + '/') || (!scene && url.includes('/vendor/babylon-'))) return route.abort();
      if (url.endsWith('/voice-metrics') || url.endsWith('/ice')) meshRequests++;
      if (ice && url.endsWith('/ice')) {
        const response = await route.fetch();
        if (response.ok()) return route.fulfill({response,json:ice});
        return route.fulfill({response});
      }
      return route.continue();
    });
    await ctx.addInitScript(ice => {

      window.connections = [];
      window.iceTrace = [];
      const trace = event => {
        if (window.iceTrace.length < 128)
          window.iceTrace.push([Math.round(performance.now()),event]);
      };
      const devices = navigator.mediaDevices;
      const getMedia = devices.getUserMedia.bind(devices);
      devices.getUserMedia = async constraints => {
        window.micResult = 'pending';
        try {
          const stream = await getMedia(constraints);
          window.micResult = stream.getAudioTracks()[0]?.readyState ?? 'missing';
          return stream;
        } catch (error) {
          const names = ['AbortError','NotAllowedError','NotFoundError','NotReadableError','OverconstrainedError'];
          window.micResult = names.includes(error.name) ? error.name : 'OtherError';
          throw error;
        }
      };
      const PC = RTCPeerConnection;
      window.RTCPeerConnection = class extends PC {
        constructor(options) {
          super(ice ? {...options,...ice} : options);
          window.connections.push(this);
          trace('new');
          this.addEventListener('iceconnectionstatechange',()=>trace(this.iceConnectionState));
          this.addEventListener('icegatheringstatechange',()=>trace(this.iceGatheringState));
          this.addEventListener('icecandidate',e=>{if(e.candidate?.type==='relay') trace('relay');});
        }
        createOffer(options) {
          trace(options?.iceRestart ? 'restart' : 'offer');
          return super.createOffer(options);
        }
        createAnswer(options) {
          trace('answer');
          return super.createAnswer(options);
        }
      };
      const WS = WebSocket;
      window.WebSocket = class extends WS {
        constructor(...args) {
          super(...args);
          if (this.url.includes('/ws/rooms/')) window.roomSocket = this;
        }
        send(data) {
          if (this===window.roomSocket && typeof data==='string' && data.includes('"voice.signal"'))
            trace('sdp');
          return super.send(data);
        }
      };
    }, ice);
    const page = await ctx.newPage();
    page.on('pageerror', () => errors++);
    page.setDefaultTimeout(seated ? 60000 : 15000);
    await page.goto(invitation || app.origin);
    await page.getByRole('textbox',{name:'邮箱地址'}).fill('lab@example.com');
    await page.getByLabel('贵姓').fill('欧阳');
    await button(page,'进入体验').click();
    await page.getByText('商务西装',{exact:true}).click();
    await button(page,'开始体验').click();
    if (mobile) {
      await button(page,'房间操作').tap();
      assert.ok(await page.evaluate(()=>innerWidth===390 && devicePixelRatio===2 &&
        matchMedia('(pointer: coarse)').matches));
    }
    await page.getByText('已连接',{exact:true}).waitFor();
    if (!invitation) {
      await button(page,'邀请朋友').click();
      invitation = await page.getByLabel('包厢邀请链接').inputValue();
    }
    if (seated) {
      for (const name of ['跳过行车','直接入座']) await button(page,name).click();
      await button(page,'娱乐中心').waitFor();
    }
    if (mobile) await button(page,'音乐与声音').tap();
    await page.getByText('声音设置',{exact:true}).click();
    if (!mobile) await page.locator('.room-guests summary').click();
    if (!scene) assert.ok(!await page.evaluate(() => !!window.BABYLON));
    const client = await ctx.newCDPSession(page);
    await client.send('Performance.enable');
    clients.push(client);
    pages.push(page);
    return page;
  }

  async function capture() {
    return Promise.all(pages.map(async (page,i) => {
      const row = await page.evaluate(sample);
      const {metrics} = await clients[i].send('Performance.getMetrics');
      row.task = metrics.find(m => m.name === 'TaskDuration').value;
      return row;
    }));
  }
  return {pages, visitor, capture, verify() {
    if (pilot && !pilot.switching) assert.equal(meshRequests,0);
    assert.equal(errors,0);
  }};
}
