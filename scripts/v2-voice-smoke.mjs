// Run with PLAYWRIGHT_CORE pointing to an installed playwright-core package.
// An optional KTV_SMOKE_URL targets an existing local server. Otherwise a fresh
// in-memory instance of the production HTTP, WebSocket and UI stack is used.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
// Optional local-only Mesh ladder. Avoid running ten 3D scenes on the same host.
const ladder = process.env.KTV_VOICE_LADDER === '1';
if (ladder) assert.ok(!process.env.KTV_SMOKE_URL, 'Use the isolated in-memory server for the ladder');
let browser, server;
const errors = [];
const metricReplies = new Map();
try {
  let url = process.env.KTV_SMOKE_URL;
  if (!url) {
    server = spawn(process.execPath, ['scripts/serve.mjs'], {
      env: { ...process.env, PORT: '0', HOST: '127.0.0.1', KTV_DATABASE: ':memory:' },
      stdio: ['ignore', 'pipe', 'inherit']
    });
    const lines = createInterface({ input: server.stdout });
    for await (const line of lines) {
      const match = line.match(/http:\/\/localhost:(\d+)\//);
      if (match) {
        url = 'http://127.0.0.1:' + match[1] + '/';
        break;
      }
    }
    assert.ok(url, 'Room server failed to start');
  }
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  });
  async function openPanel(page, name = '房间操作') {
    const toggle = page.getByRole('button', {name, exact:true});
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  }
  async function visitor(entry, avatar, surname = '欧阳') {
    const context = await browser.newContext({ permissions: ['microphone'] });
    await context.addInitScript(() => {
      window.connections = [];
      const NativePC = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends NativePC {
        constructor(...args) {
          super(...args);
          window.connections.push(this);
        }
      };
      const NativeWS = window.WebSocket;
      window.WebSocket = class extends NativeWS {
        constructor(...args) {
          super(...args);
          window.socket = this;
        }
      };
    });
    if (ladder) {
      await context.route('**/vendor/babylon-*.js*', route => route.abort());
      await context.route('https://cdn.jsdelivr.net/**', route => route.abort());
    }
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => errors.push(e.message));
    metricReplies.set(page, []);
    page.on('response', (response) => {
      if (response.url().endsWith('/voice-metrics'))
        metricReplies.get(page).push({
          status: response.status(),
          body: response.request().postDataJSON()
        });
    });
    await page.goto(entry);
    await page.getByRole('textbox', { name: '邮箱地址' }).fill('smoke-voice@example.com');
    await page.getByLabel('贵姓').fill(surname);
    await page.getByRole('button', { name: /^(仅文字进入|进入体验)$/ }).click();
    await page.getByText(avatar, { exact: true }).click();
    await page.getByRole('button', { name: '开始体验' }).click();
    await openPanel(page);
    await page.getByText('已连接', { exact: true }).waitFor();
    const {roomId}=await (await page.request.get(new URL('/api/me',entry).href)).json();
    const roomURL=new URL('/api/rooms/'+roomId,entry).href;
    const snapshot=await (await page.request.get(roomURL)).json();
    if (snapshot.self.journey!=='seated') {
      await page.getByRole('button',{name:'跳过行车',includeHidden:true}).waitFor({state:'attached'});
      for (const payload of [{from:'driving'},{from:'driving',to:'seated'}]) {
        const res=await page.request.post(roomURL+'/command',{data:{id:crypto.randomUUID(),type:'journey.skip',payload}});
        assert.ok(res.ok());
      }
    }
    await page.locator('.rv-mic').waitFor();
    await openPanel(page, '音乐与声音');
    await page.getByText('声音设置', { exact: true }).click();
    return page;
  }
  const a = await visitor(url, '商务西装');
  await a.evaluate(() => {
    const devices = navigator.mediaDevices;
    const capture = devices.getUserMedia.bind(devices);
    window.captures = [];
    devices.getUserMedia = async opts => {
      const stream = await capture(opts);
      window.captures.push(...stream.getTracks());
      return stream;
    };
    const play = HTMLMediaElement.prototype.play;
    window.blockVoice = true;
    HTMLMediaElement.prototype.play = function () {
      if (this.srcObject && window.blockVoice)
        return Promise.reject(new DOMException('blocked', 'NotAllowedError'));
      return play.call(this);
    };
  });
  const recover = a.getByRole('button', {name:'恢复声音', exact:true});
  assert.ok(await recover.isHidden());
  await a.getByRole('button', {name:'测试扬声器'}).click();
  await a.getByText(/未听到短音/).waitFor();
  assert.equal(await a.evaluate(() => window.captures.length), 0);
  await a.getByRole('button', {name:'测试麦克风'}).click();
  await a.locator('.sound-check meter').waitFor();
  await a.getByText('检测到声音。', {exact:true}).waitFor();
  assert.ok(await a.evaluate(() => window.captures.length === 1 &&
    window.captures[0].readyState === 'ended' && !window.connections.length));
  await a.getByRole('button', {name:'测试麦克风'}).click();
  await a.locator('.sound-check meter').waitFor();
  await a.getByText('声音设置', {exact:true}).click();
  await a.waitForFunction(() => window.captures.length === 2 && window.captures[1].readyState === 'ended');
  await a.getByText('声音设置', {exact:true}).click();
  console.log('PASS local speaker and microphone checks, panel cleanup, no peer connection');
  await openPanel(a);
  await a.getByRole('button', { name: '邀请朋友' }).click();
  const invitation = await a.getByLabel('包厢邀请链接').inputValue();
  const b = await visitor(invitation, '都市休闲', '林');
  const pages = [a, b];
  async function received(page) {
    const deadline = Date.now() + 25000;
    let observed;
    do {
      observed = await page.evaluate(async () => {
        const pc = window.connections.findLast((pc) => pc.connectionState === 'connected');
        if (!pc)
          return {
            states: window.connections.map((pc) => pc.connectionState),
            status: document.querySelector('[role=status]').textContent
          };
        const stats = await pc.getStats();
        const rtp = [...stats.values()].find((v) => v.type === 'inbound-rtp' && v.kind === 'audio');
        const transport = [...stats.values()].find((v) => v.type === 'transport');
        const pair = stats.get(transport?.selectedCandidatePairId);
        return {
          packets: rtp?.packetsReceived,
          types: pair && [
            stats.get(pair.localCandidateId).candidateType,
            stats.get(pair.remoteCandidateId).candidateType
          ]
        };
      });
      if (observed.packets > 5) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    if (!(observed.packets>5)) for (const p of pages) console.error(await p.evaluate(() => ({
      status:document.querySelector('.room-voice')?.innerText,
      current:window.connections.filter(pc=>pc.connectionState==='connected').map(pc=>
        pc.getTransceivers().map(t=>[t.currentDirection,t.sender.track?.enabled,t.sender.track?.readyState]))
    })));
    assert.ok(observed.packets > 5, JSON.stringify(observed));
    if (process.env.TURN_FORCE_RELAY === '1') assert.deepEqual(observed.types, ['relay', 'relay']);
    console.log(observed);
  }
  await a.evaluate(() => {
    const devices = navigator.mediaDevices;
    const capture = devices.getUserMedia.bind(devices);
    devices.getUserMedia = (...args) => {
      devices.getUserMedia = capture;
      return Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
    };
  });
  await openPanel(a, '音乐与声音');
  await a.getByRole('button', { name: '开麦', exact: true }).click();
  await b.getByRole('button', { name: '开麦', exact: true }).click();
  await received(a);
  const warning = a.locator('.playback-warning');
  await warning.waitFor();
  await a.getByRole('button', {name:'成员音量'}).click();
  const remote = a.locator('.members li').filter({hasText:'林总'});
  const slider = remote.getByRole('slider');
  const mute = remote.getByRole('button');
  const playing = a.locator('audio[playsinline]');
  await slider.waitFor();
  const names = page => page.locator('.members .member-info span').allTextContents();
  assert.deepEqual(await names(a), ['欧阳总', '林总']);
  assert.deepEqual(await names(b), ['欧阳总', '林总']);
  assert.equal(await a.locator('.members input').count(), 1);
  assert.equal(await a.locator('.members .is-speaking').count(), 0);
  await openPanel(a, '音乐与声音');
  await recover.click();
  await a.evaluate(() => window.connections.at(-1).onconnectionstatechange());
  assert.ok(await warning.isVisible());
  await a.evaluate(() => { window.blockVoice = false; });
  await recover.click();
  await warning.waitFor({ state:'hidden' });
  assert.ok(await recover.isHidden());
  assert.ok(await a.evaluate(() => !document.querySelector('audio[playsinline]').paused));
  console.log('PASS playback warning survives connection updates and failed retry, then clears on play');
  await openPanel(a);
  await remote.getByText('正在发言').waitFor();
  await slider.fill('25');
  assert.equal(await playing.evaluate(el => el.volume), .2);
  await mute.click();
  assert.equal(await mute.getAttribute('aria-pressed'), 'true');
  assert.ok(await playing.evaluate(el => el.muted));
  assert.equal(await a.locator('.members .is-speaking').count(), 0);
  await openPanel(a, '音乐与声音');
  await a.getByLabel('真人音量', {exact:true}).fill('60');
  assert.ok(await playing.evaluate(el => el.muted && el.volume === .15));
  await openPanel(a);
  await mute.click();
  assert.ok(await playing.evaluate(el => !el.muted && el.volume === .15));
  await remote.getByText('正在发言').waitFor();
  await mute.click();
  assert.ok(await b.locator('audio[playsinline]').evaluate(el => !el.muted && el.volume === .8));
  assert.ok(await b.evaluate(() => window.connections.some(pc =>
    pc.getSenders().some(sender => sender.track?.readyState === 'live' && sender.track.enabled))));
  console.log('PASS speaker activity, independent volume, local mute and restore');
  assert.equal(
    await a.evaluate(() =>
      window.connections.every((pc) => pc.getSenders().every((sender) => !sender.track))
    ),
    true
  );
  await openPanel(a, '音乐与声音');
  await a.getByRole('button', { name: '开麦', exact: true }).click();
  await Promise.all(pages.map(received));
  await pages[0].getByRole('button', { name: '静音', exact: true }).click();
  assert.equal(
    await pages[0].evaluate(() =>
      window.connections.every((pc) =>
        pc.getSenders().every((s) => !s.track || s.track.readyState === 'ended')
      )
    ),
    true
  );
  await pages[0].getByRole('button', { name: '开麦', exact: true }).click();
  const beforeFailure = await a.evaluate(() => {
    const pc = window.connections.findLast((pc) => pc.connectionState === 'connected');
    window.repairPC = pc;
    const generation = () => pc.localDescription?.sdp.match(/^a=ice-ufrag:(.+)$/m)?.[1];
    const initial = generation();
    window.restartedICE = () => !!initial && !!generation() && generation() !== initial;
    // Simulate the browser reporting ICE failure while the room socket stays open.
    Object.defineProperty(pc, 'connectionState', {
      configurable: true,
      get: () => (pc.signalingState === 'closed' ? 'closed' : 'failed')
    });
    pc.onconnectionstatechange();
    return window.connections.length;
  });
  // First verify an in-place ICE restart. The forced failure never clears,
  // so the six-second restart watchdog must then rotate the session.
  await a.waitForFunction(() => window.restartedICE(),null,{timeout:5000});
  assert.equal(await a.evaluate(()=>window.connections.length),beforeFailure);
  await a.waitForFunction(count => window.repairPC.connectionState==='closed' &&
    window.connections.length>count,beforeFailure,{timeout:9000});
  console.log('PASS in-place ICE restart followed by fallback for persistent failure');
  await Promise.all(pages.map(received));
  const beforeDisconnect = await a.evaluate(() => {
    window.socket.close();
    return window.connections.length;
  });
  await a.waitForFunction((count) => window.connections.length > count, beforeDisconnect);
  await a.locator('.rv-mic[aria-pressed=false][aria-description*="只听"]').waitFor();
  await a.getByRole('button',{name:'开麦',exact:true}).click();
  await a.locator('.rv-mic[aria-pressed=true][aria-description*="包间开麦"]').waitFor();
  await Promise.all(pages.map(received));
  assert.ok(await playing.evaluate(el => el.muted && el.volume === .15));
  await openPanel(a);
  assert.equal(await slider.inputValue(), '25');
  await mute.click();
  await remote.getByText('正在发言').waitFor();
  await a.setViewportSize({width: 320, height: 568});
  await a.getByRole('button', {name:'音乐与声音', exact:true}).click();
  await a.getByRole('button', {name:'成员音量'}).click();
  await remote.getByText('正在发言').waitFor();
  assert.ok(await remote.evaluate(el => el.scrollWidth <= el.clientWidth));
  await a.getByRole('button', {name:'房间操作', exact:true}).click();
  await a.waitForFunction(() => !document.querySelector('.members .is-speaking'));
  await a.setViewportSize({width: 1280, height: 720});
  assert.ok(await a.locator('.room-left').isHidden());
  await openPanel(a);
  await remote.getByText('正在发言').waitFor();
  console.log('PASS preferences across ICE/WS reconnect and mobile drawer visibility');
  // Joining another guest produces a new snapshot. Keep the focused slider and
  // verify that the local mix neither follows a vacated seat nor affects a third guest.
  if (!ladder) {
    await a.evaluate(() => {
      Object.defineProperty(document, 'hidden', {configurable:true, value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await a.locator('.members .is-speaking').count(), 0);
    assert.ok(await playing.evaluate(el => !el.paused && !el.muted));
    await a.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await remote.getByText('正在发言').waitFor();
    await openPanel(a, '音乐与声音');
    await a.getByRole('button', {name:'开麦', exact:true}).click();
    await openPanel(a);
    await b.getByRole('button', {name:'静音', exact:true}).click();
    await remote.getByText('正在发言').waitFor({state:'hidden'});
    await b.getByRole('button', {name:'开麦', exact:true}).click();
    await remote.getByText('正在发言').waitFor();
    console.log('PASS simulated background, foreground and remote microphone toggle');
    await slider.focus();
    await slider.evaluate(el => { window.originalSlider = el; });
    const c = await visitor(invitation, '潮流街头', '周');
    // Simulate a browser that accepts mute but ignores volume changes.
    await c.evaluate(() => {
      Object.defineProperty(HTMLAudioElement.prototype, 'volume', { get: () => 1, set() {} });
    });
    await c.getByRole('button', {name:'成员音量'}).click();
    const limited = c.locator('.members li').filter({hasText:'林总'});
    await limited.getByRole('slider').fill('0');
    await openPanel(c, '音乐与声音');
    await c.getByRole('button', {name:'开麦', exact:true}).click();
    await openPanel(c);
    const third = a.locator('.members li').filter({hasText:'周总'});
    await third.getByText('正在发言').waitFor();
    await c.locator('.member-hint').filter({hasText:'系统音量'}).waitFor();
    await c.waitForFunction(() => document.querySelectorAll('audio[playsinline]').length === 2);
    assert.equal(await c.locator('audio[playsinline]').evaluateAll(els => els.filter(el => el.muted).length), 1);
    await limited.getByRole('slider').fill('100');
    await limited.getByText('正在发言').waitFor();
    assert.ok(await c.locator('audio[playsinline]').evaluateAll(els => els.every(el => !el.muted)));
    console.log('PASS recovery from zero with read-only browser volume');
    assert.ok(await slider.evaluate(el => document.activeElement === el && window.originalSlider === el));
    await third.getByRole('slider').fill('50');
    await third.getByRole('button').click();
    const levels = await playing.evaluateAll(elements => elements.map(el => [el.volume, el.muted]));
    assert.deepEqual(levels, [[.15, false], [.3, true]]);
    await remote.getByText('正在发言').waitFor();
    c.once('dialog', dialog => dialog.accept());
    await c.getByRole('button', {name:'离开包厢'}).click();
    await third.waitFor({state:'detached'});
    await c.context().close();
    const replacement = await visitor(invitation, '潮流街头', '周');
    pages.push(replacement);
    await replacement.getByRole('button', {name:'开麦', exact:true}).click();
    await third.getByText('正在发言').waitFor();
    assert.equal(await third.getByRole('slider').inputValue(), '100');
    assert.equal(await third.getByRole('button').getAttribute('aria-pressed'), 'false');
    assert.equal(await slider.inputValue(), '25');
    console.log('PASS focused control retention, three-way isolation and same-seat replacement');
  }
  if (ladder) {
    for (const n of [2, 4, 6, 10]) {
      while (pages.length < n) {
        const next = await visitor(invitation, '都市休闲');
        await next.getByRole('button', {name:'开麦', exact:true}).click();
        pages.push(next);
      }
      for (const page of pages) {
        await openPanel(page);
        const roster = page.locator('.room-guests details');
        if (!await roster.evaluate(el => el.open)) await roster.locator('summary').click();
      }
      // Each remote member has one current connection. Require increasing inbound
      // audio counters on all connections in the same sampling window.
      assert.ok((await Promise.all(pages.map(page => page.evaluate(() => !window.BABYLON)))).every(Boolean));
      const sample = () => Promise.all(pages.map(page => page.evaluate(async () =>
        Promise.all(window.connections.map(async pc => {
          if (pc.connectionState !== 'connected') return null;
          const stats = await pc.getStats();
          return [...stats.values()].find(row => row.type === 'inbound-rtp' && row.kind === 'audio')
            ?.packetsReceived ?? null;
        }))
      )));
      const deadline = Date.now() + 30000;
      let counts;
      do {
        const before = await sample();
        await new Promise(resolve => setTimeout(resolve, 1000));
        const after = await sample();
        counts = after.map((row, i) => row.filter((v, j) =>
          before[i][j] != null && v > before[i][j]).length);
      } while (counts.some(count => count !== n - 1) && Date.now() < deadline);
      console.log('Local Mesh', n, 'members, growing inbound RTP per member', counts);
      assert.deepEqual(counts, Array(n).fill(n - 1));
    }
  }
  for (const page of pages) {
    const reports = metricReplies
      .get(page)
      .filter((reply) => reply.status === 200)
      .map((reply) => reply.body);
    const route = process.env.TURN_FORCE_RELAY === '1' ? 'relay' : 'direct';
    for (const report of reports) {
      assert.deepEqual(Object.keys(report).sort(), ['attemptId', 'peerId', 'route', 'status']);
    }
    assert.ok(
      reports.some((m) => m.status === 'connected' && m.route === route),
      'Expected acknowledged ' + route + ' telemetry'
    );
    page.once('dialog', (dialog) => dialog.accept());
    await openPanel(page);
    await page.getByRole('button', { name: '离开包厢' }).click();
    await page.getByRole('button', { name: /^(开始体验|仅文字进入)$/ }).waitFor();
    assert.equal(
      await page.evaluate(() => window.connections.every((pc) => pc.connectionState === 'closed')),
      true
    );
    assert.equal(
      await page.evaluate(() => document.querySelectorAll('audio[srcObject],audio[playsinline]').length),
      0
    );
  }
  assert.deepEqual(errors, []);
  if (process.env.TURN_FORCE_RELAY === '1')
    console.log('Verified relay/relay selected candidate pairs in both directions.');
  console.log(
    'PASS two-way audio RTP, mute, listen-only, ICE/WS recovery, route telemetry and teardown'
  );
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
}
