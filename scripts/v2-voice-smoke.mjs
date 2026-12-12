// Run with PLAYWRIGHT_CORE pointing to an installed playwright-core package.
// An optional KTV_SMOKE_URL targets an existing local server. Otherwise a fresh
// in-memory instance of the production HTTP, WebSocket and UI stack is used.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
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
  async function visitor(entry, avatar) {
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
    await page.getByRole('button', { name: '进入体验' }).click();
    await page.getByText(avatar, { exact: true }).click();
    await page.getByRole('button', { name: '开始体验' }).click();
    await page.getByText('已连接', { exact: true }).waitFor();
    await page.getByText('声音设置', { exact: true }).click();
    return page;
  }
  const a = await visitor(url, '商务西装');
  await a.getByRole('button', { name: '邀请朋友' }).click();
  const b = await visitor(await a.getByLabel('包厢邀请链接').inputValue(), '都市休闲');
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
  await a.getByRole('button', { name: '开麦', exact: true }).click();
  await b.getByRole('button', { name: '开麦', exact: true }).click();
  await received(a);
  assert.equal(
    await a.evaluate(() =>
      window.connections.every((pc) => pc.getSenders().every((sender) => !sender.track))
    ),
    true
  );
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
    // Simulate the browser reporting ICE failure while the room socket stays open.
    Object.defineProperty(pc, 'connectionState', {
      configurable: true,
      get: () => (pc.signalingState === 'closed' ? 'closed' : 'failed')
    });
    pc.onconnectionstatechange();
    return window.connections.length;
  });
  await a.waitForFunction((count) => window.connections.length > count, beforeFailure, { timeout: 6000 });
  await Promise.all(pages.map(received));
  const beforeDisconnect = await a.evaluate(() => {
    window.socket.close();
    return window.connections.length;
  });
  await a.waitForFunction((count) => window.connections.length > count, beforeDisconnect);
  await Promise.all(pages.map(received));
  for (const page of pages) {
    const reports = metricReplies
      .get(page)
      .filter((reply) => reply.status === 200)
      .map((reply) => reply.body);
    const route = process.env.TURN_FORCE_RELAY === '1' ? 'relay' : 'direct';
    assert.ok(
      reports.some((m) => m.status === 'connected' && m.route === route),
      'Expected acknowledged ' + route + ' telemetry'
    );
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: '离开包厢' }).click();
    await page.getByRole('button', { name: '开始体验' }).waitFor();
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
    'Two independent Chrome contexts received audio RTP before and after reconnect. Mute, listen-only, live ICE recovery, room reconnect, route telemetry and teardown passed.'
  );
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
}
