// Run against a fresh local room service with PLAYWRIGHT_CORE set to playwright-core.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import WebSocket from 'ws';
import { setTimeout as delay } from 'node:timers/promises';
import { introductions } from '../src/lounge-program.js';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const url = new URL(process.env.KTV_SMOKE_URL || 'http://127.0.0.1:4173/');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use an isolated local room service');
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader']
});
const errors = [];
const sockets = [];
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 720 } });
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.danceStarts = [];
    const watch = new MutationObserver(() => {
      if (!document.querySelector('.lounge-viewport[data-scene="ready"]')) return;
      const scene = BABYLON.Engine.LastCreatedScene;
      let active = false;
      scene.onAfterRenderObservable.add(() => {
        const lit = scene.getLightByName('stage-spot').isEnabled();
        if (!active && lit) window.danceStarts.push(Date.now());
        active = lit;
      });
      watch.disconnect();
    });
    watch.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-scene'] });
    const NativeAudio = window.Audio;
    window.Audio = class extends NativeAudio {
      constructor(...args) {
        super(...args);
        window.showProbe = this;
        this.playingHistory = [];
        this.addEventListener('playing', () => this.playingHistory.push({ src: this.currentSrc, at: Date.now() }));
      }
    };
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.goto(url.href);
  await page.getByLabel('邮箱地址').fill('song-selection-smoke@example.org');
  await page.getByLabel('贵姓').fill('欧阳');
  await button('仅文字进入').click();
  await page.getByText('潮流街头', { exact: true }).click();
  await button('开始体验').click();
  await button('房间操作').click();
  await button('跳过行车').click();
  await button('直接入座').click();
  await button('现在带进来').click();
  const introDuration = Object.values(introductions).reduce((total, guest) => total + guest.duration, 0);
  await page.locator('.companion-invite').first().waitFor({state:'attached', timeout: introDuration + 20000});
  await button('房间操作').click();
  await button('邀请艾莉入座').click();
  await button('音乐与声音').click();
  await button('本机静音').click();
  await button('房间操作').click();
  await button('娱乐中心').waitFor({ timeout: 20000 });
  await page.locator('.lounge-viewport[data-scene="ready"]').waitFor();
  const roomId = await page.evaluate(async () => (await (await fetch('/api/me')).json()).roomId);
  const roomPath = '/api/rooms/' + encodeURIComponent(roomId);

  const invitation = await (await page.request.post(new URL(roomPath + '/invite', url).href)).json();
  const token = new URL(invitation.url, url).searchParams.get('invite');
  const joinURL = new URL('/api/invites/' + token + '/join', url).href;
  const commandURL = new URL(roomPath + '/command', url).href;
  const peers = [];
  for (let slot = 2; slot <= 11; slot++) {
    const visitor = await browser.newContext({baseURL: url.origin});
    const api = visitor.request;
    assert.ok((await api.post('/api/sessions', {data: {email: `audience-${slot}@example.org`}})).ok());
    assert.ok((await api.put('/api/me/avatar', {data: {avatarId: 'casual'}})).ok());
    const joined = await api.post(joinURL, {data: {requestId: randomUUID()}});
    if (slot === 11) {
      assert.equal(joined.status(),409);
      assert.equal((await joined.json()).code,'ROOM_FULL');
      break;
    }
    assert.ok(joined.ok());
    const cookies = await visitor.cookies();
    const ws = new WebSocket(new URL('/ws/rooms/' + roomId, url.origin.replace(/^http/, 'ws')), {
      origin: url.origin, headers: { Cookie: cookies.map(c => c.name + '=' + c.value).join('; ') }
    });
    sockets.push(ws);
    await once(ws, 'open');
    peers.push(async (type, payload = {}) => {
      const response = await api.post(commandURL,{data: {id: randomUUID(), type, payload}});
      assert.ok(response.ok(), type + ': ' + response.status());
      return response.json();
    });
  }
  await page.getByText('包厢成员 · 10 / 10',{exact:true}).waitFor();
  await button('房间操作').click();
  for (const command of peers) {
    await command('journey.advance'); await command('journey.skip'); await command('journey.skip');
  }
  for (const [command, companionId] of [[peers[0], 'luna'], [peers[1], 'coco']]) {
    const projection = await command('presentation.start');
    await delay(Math.max(0, projection.presentation.readyAt - projection.serverTime) + 100);
    await command('companion.choose',{presentationId: projection.presentation.id, companionId});
  }

  // Inspect the current server timeline, the actual media element and the rendered Babylon frame together.
  async function sample(index) {
    return page.evaluate(async ({ roomPath, index }) => {
      const room = await (await fetch(roomPath)).json();
      const segment = room.show?.segments[index];
      const scene = window.BABYLON?.Engine.LastCreatedScene;
      const anchor = segment && scene?.getTransformNodeByName(segment.companionId + ':anchor');
      const audio = window.showProbe;
      return {
        showId: room.show?.id, segment, serverTime: room.serverTime, danceStarts: window.danceStarts,
        position: anchor?.position.asArray(), dancing: scene?.getLightByName('stage-spot')?.isEnabled(),
        audio: audio && { src: audio.currentSrc, time: audio.currentTime, paused: audio.paused,
          history: audio.playingHistory }
      };
    }, { roomPath, index });
  }
  async function until(index, description, predicate, timeout = 20000) {
    const deadline = Date.now() + timeout;
    let last;
    do {
      last = await sample(index);
      if (predicate(last)) return last;
      await delay(100);
    } while (Date.now() < deadline);
    throw Error(description + ' timed out: ' + JSON.stringify(last));
  }
  function assertSilent(state) {
    assert.equal(state.dancing, false, 'Stage choreography must wait for the song and performer');
    assert.ok(state.audio.paused, 'Foreground music must remain paused while selecting or walking');
    assert.ok(!state.audio.history.some((event) => event.src.endsWith(state.segment.audioAsset)),
      'Song must not start before arrival on stage');
  }
  function playing(state) {
    if (!state.segment || !Number.isFinite(state.segment.danceAt)) return false;
    const expected = (state.segment.audioOffsetMs + state.serverTime - state.segment.danceAt) / 1000;
    return state.serverTime >= state.segment.danceAt && state.dancing &&
      state.audio.src.endsWith(state.segment.audioAsset) && !state.audio.paused &&
      Math.abs(state.audio.time - expected) < 0.85;
  }

  const requests = [];
  let gate = Promise.withResolvers();
  let brokenAsset;
  await page.route('**/assets/music/background/*.mp3', async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push({ path, at: Date.now() });
    if (gate) await gate.promise;
    if (path === brokenAsset) return route.fulfill({ status: 404, body: 'Missing test track' });
    return route.continue();
  });

  await button('房间操作').click();
  await button('请安姐安排跳舞').click();
  const initial = await until(0, 'First show snapshot', (state) => !!state.segment);
  const roster = await (await page.request.get(new URL(roomPath, url).href)).json();
  assert.deepEqual(roster.show.segments.map(segment => segment.companionId), ['luna', 'iris', 'coco']);
  assert.equal(roster.members.filter(member => member.journey === 'seated').length, 10);
  assert.ok(Number.isFinite(initial.segment.kioskAt), 'A performer must have a scheduled arrival at the kiosk');
  const selection = await until(0, 'Foreground MP3 request during song selection', (state) =>
    requests.some((r) => r.path === state.segment?.audioAsset));
  const request = requests.find((item) => item.path === selection.segment.audioAsset);
  assert.ok(request.at >= selection.segment.startsAt && request.at <= selection.segment.kioskAt,
    'Song download begins on the approach to the kiosk');
  assert.equal(selection.segment.walkAt, null);
  assertSilent(selection);
  const waiting = await until(0, 'Performer stays at the kiosk despite a slow MP3', (state) =>
    state.serverTime >= state.segment.kioskAt + 3500);
  assert.equal(waiting.segment.walkAt, null);
  assertSilent(waiting);
  assert.ok(waiting.position, 'Rendered performer exists at the kiosk');
  const still = await until(0, 'Second sample at the kiosk', (state) => state.serverTime >= waiting.serverTime + 350);
  assert.ok(Math.hypot(...still.position.map((v, i) => v - waiting.position[i])) < 0.03,
    'Performer stays in place until media readiness');
  gate.resolve();
  gate = null;
  const walking = await until(0, 'Ready report releases the return to stage', (state) =>
    Number.isFinite(state.segment?.walkAt) && state.serverTime >= state.segment.walkAt + 350);
  assert.ok(walking.segment.walkAt >= waiting.serverTime);
  assert.ok(walking.serverTime < walking.segment.danceAt);
  assertSilent(walking);
  const firstDance = await until(0, 'First song plays in sync with the rendered dance', playing);
  assert.ok(Math.hypot(...firstDance.position.map((v, i) => v - still.position[i])) > 0.65,
    'The rendered singer has moved from the kiosk to the stage');
  const firstBeat = firstDance.danceStarts[0];
  const firstSound = firstDance.audio.history.find((event) => event.src.endsWith(firstDance.segment.audioAsset));
  assert.ok(firstSound && Math.abs(firstBeat - firstSound.at) < 400,
    'The first rendered dance frame should coincide with audible playback');
  console.log('First song', firstDance.segment.trackId, 'wait after arriving at kiosk',
    walking.segment.walkAt - walking.segment.kioskAt, 'ms; first lit frame minus playing event',
    firstBeat - firstSound.at, 'ms');
  const showId = firstDance.showId;
  const next = await sample(1);
  brokenAsset = next.segment.audioAsset;
  gate = Promise.withResolvers();
  const previousRequests = requests.length;
  await page.reload();
  await page.locator('.lounge-viewport[data-scene="ready"]').waitFor();
  const catchingUp = await until(0, 'Reloaded browser remains at the kiosk while reloading the active song', (state) =>
    requests.slice(previousRequests).some((r) => r.path === state.segment.audioAsset) &&
    state.position && Math.hypot(...state.position.map((v, i) => v - still.position[i])) < 0.03);
  assertSilent(catchingUp);
  assert.ok(catchingUp.serverTime > catchingUp.segment.danceAt);
  gate.resolve();
  gate = null;
  const restored = await until(0, 'Mid-song refresh resumes the published clip offset', playing);
  assert.equal(restored.showId, showId);
  assert.equal(restored.segment.danceAt, firstDance.segment.danceAt);

  const second = await until(1, 'Next performer starts a new media request', (state) =>
    state.segment && state.serverTime > state.segment.kioskAt && requests.some((r) => r.path === brokenAsset), 45000);
  assert.notEqual(second.segment.companionId, firstDance.segment.companionId);
  assertSilent(second);
  await button('重试加载歌曲').waitFor();
  const previousFailures = requests.filter((r) => r.path === brokenAsset).length;
  await button('重试加载歌曲').click();
  await until(1, 'Retry makes a real request for the failed segment', () =>
    requests.filter((r) => r.path === brokenAsset).length > previousFailures);
  const skipped = await until(1, 'Unavailable MP3 is skipped on the shared timeline', (state) =>
    state.segment?.skipped, 45000);
  assert.ok(skipped.serverTime >= skipped.segment.kioskAt + 30000, 'Skip observes the shared loading deadline');
  assert.ok(!skipped.audio.history.some((event) => event.src.endsWith(brokenAsset)));
  const thirdDance = await until(2, 'Third performer dances after the failed track', playing, 45000);
  assert.equal(thirdDance.showId, showId);
  assert.notEqual(thirdDance.segment.companionId, second.segment.companionId);
  assert.deepEqual(errors, []);
  console.log('PASS real Chrome: MP3 held at kiosk, readiness-gated walk, silent return to stage, synchronized playback, refresh, failed MP3 skipped and next performer dancing.');
} finally {
  for (const socket of sockets) socket.terminate();
  await browser.close();
}
