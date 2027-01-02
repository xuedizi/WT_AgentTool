// Run against an isolated local room service with PLAYWRIGHT_CORE pointing to playwright-core.
// Set KTV_SCREENSHOTS to a directory to save rendered views. KTV_CAMERA_PERF=1 adds a 30s drag sample.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const url = new URL(process.env.KTV_SMOKE_URL || 'http://127.0.0.1:4173/');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use an isolated local service');
const screenshots = process.env.KTV_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required']
});
const ready = '.lounge-viewport[data-scene="ready"]';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const errors = [];
async function enter(context, entry = url.href) {
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => errors.push(error.message));
  const commands = [];
  function board(command) {
    if (command?.type === 'journey.advance' && command.payload?.from === 'taxi') commands.push(command.id);
  }
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/command')) board(req.postDataJSON());
  });
  page.on('websocket', (ws) => ws.on('framesent', ({ payload }) => board(JSON.parse(payload).command)));
  await page.addInitScript(() => {
    let mounted;
    const observer = new MutationObserver(() => {
      const view = document.querySelector('.lounge-viewport');
      if (!view) return;
      mounted ??= performance.now();
      if (view.dataset.scene === 'ready') {
        window.firstSceneMs = performance.now() - mounted;
        observer.disconnect();
      }
    });
    observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-scene'] });
  });
  await page.goto(entry);
  await page.getByLabel('邮箱地址').fill('camera-smoke@example.org');
  await page.getByLabel('贵姓').fill('欧阳');
  await button(page, '仅文字进入').click();
  await page.getByText('潮流街头', { exact: true }).click();
  await button(page, '开始体验').click();
  return { page, commands };
}

async function nextFrames(page) {
  const current = await page.evaluate(() => BABYLON.Engine.LastCreatedScene.getFrameId());
  await page.waitForFunction((previous) => BABYLON.Engine.LastCreatedScene.getFrameId() >= previous + 2, current);
}

async function angles(page) {
  return page.evaluate(() => {
    const camera = BABYLON.Engine.LastCreatedScene.activeCamera;
    const d = camera.getForwardRay().direction;
    return { yaw: Math.atan2(d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
  });
}

const yawDelta = (a, b) => Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
function sameView(before, after) {
  assert.ok(Math.abs(yawDelta(before, after)) < 0.015, 'Yaw changed unexpectedly');
  assert.ok(Math.abs(after.pitch - before.pitch) < 0.015, 'Pitch changed unexpectedly');
}

// Project the actual rendered door mesh in CSS viewport coordinates, independently of production picking.
async function doorCenter(page) {
  return page.evaluate(() => {
    const B = BABYLON, scene = B.Engine.LastCreatedScene;
    const mesh = scene.meshes.find((m) => m.name.startsWith('taxi-door') && m.getTotalVertices() > 0);
    const rect = scene.getEngine().getRenderingCanvas().getBoundingClientRect();
    const point = B.Vector3.Project(
      mesh.getBoundingInfo().boundingBox.centerWorld, B.Matrix.Identity(), scene.getTransformMatrix(),
      new B.Viewport(rect.left, rect.top, rect.width, rect.height)
    );
    if (document.elementFromPoint(point.x, point.y) !== scene.getEngine().getRenderingCanvas())
      throw Error('Projected taxi door is outside the interactive canvas');
    return { x: point.x, y: point.y };
  });
}

async function saveView(page, file) {
  if (screenshots) await page.locator(ready + ' canvas').screenshot({ path: join(screenshots, file + '.png') });
}

async function checkScreen(page) {
  await nextFrames(page);
  await checkDockEdges(page);
  const metrics = await page.locator(ready + ' canvas').evaluate(canvas => {
    const {x, y, width, height} = canvas.getBoundingClientRect();
    const root = document.documentElement;
    return {
      bounds: [x, y, width, height], expected: [0, 0, innerWidth, innerHeight],
      scroll: [root.scrollWidth, root.scrollHeight], pixels: [canvas.width, canvas.height]
    };
  });
  assert.deepEqual(metrics.bounds, metrics.expected);
  assert.deepEqual(metrics.scroll, metrics.expected.slice(2));
  const [, , width, height] = metrics.bounds;
  const [w, h] = metrics.pixels;
  assert.ok(Math.abs(w * height - h * width) <= width + height, '画布与视口比例不符');
  assert.ok(w >= Math.min(width, 1920) && h >= Math.min(height, 1080), '绘制分辨率过低');
}

async function checkDockEdges(page) {
  const offsets = await page.locator('header').evaluate(header => {
    const style = getComputedStyle(header);
    const room = header.querySelector('[aria-controls="room-left"]').getBoundingClientRect();
    const music = header.querySelector('[aria-controls="room-right"]').getBoundingClientRect();
    return [room.left - parseFloat(style.paddingLeft), innerWidth - music.right - parseFloat(style.paddingRight)];
  });
  assert.deepEqual(offsets, [0, 0], 'Room and music must stay at opposite edges of the top bar');
}

async function exercise({ width, height, dpr, touch }) {
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch
  });
  try {
    const outfit = Promise.withResolvers();
    await context.route('**/characters/street.glb', async route => {
      await outfit.promise;
      await route.continue();
    });
    const { page, commands } = await enter(context);
    const cdp = await context.newCDPSession(page);
    const sendTouch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    async function drag(start, dx, dy) {
      const end = { x: start.x + dx, y: start.y + dy };
      if (touch) {
        await sendTouch('touchStart', [{ ...start, id: 1 }]);
        await sendTouch('touchMove', [{ x: start.x + dx / 4, y: start.y + dy / 4, id: 1 }]);
        await sendTouch('touchMove', [{ ...end, id: 1 }]);
        await sendTouch('touchEnd', []);
      } else {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 5 });
        await page.mouse.up();
      }
      await nextFrames(page);
    }
    const reset = button(page, '回正视角');
    const canvas = page.locator(ready + ' canvas');
    await canvas.waitFor();
    const light = page.locator('header .room-light');
    const viewPicker = page.getByRole('combobox', {name: '今夜有约观景位置'});
    assert.ok(await viewPicker.isHidden());
    assert.ok(await light.isHidden(), 'No hall lighting control during the journey');
    const roomToggle = button(page, '房间操作');
    const musicToggle = button(page, '音乐与声音');
    for (const toggle of [roomToggle, musicToggle]) {
      assert.equal(await toggle.innerText(), '');
      assert.equal(await toggle.locator('svg').count(), 1);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      assert.ok(await toggle.evaluate(el => !!el.closest('header') && document.getElementById(el.getAttribute('aria-controls')).hidden));
    }
    if (!touch) {
      const initialView = await angles(page);
      await roomToggle.click();
      await page.locator('.room-left').waitFor();
      await musicToggle.click();
      assert.ok(await page.locator('.room-left').isHidden());
      await page.locator('.room-right').waitFor();
      await roomToggle.focus();
      await page.keyboard.press('Escape');
      assert.ok(await page.locator('.room-right').isHidden());
      assert.ok(await musicToggle.evaluate(el => el === document.activeElement));
      await roomToggle.click();
      await canvas.click();
      assert.ok(await page.locator('.room-left').isHidden());
      sameView(initialView, await angles(page));
      for (const [w, h] of [[1920,1080], [3440,1440], [3840,2160]]) {
        await page.setViewportSize({width:w, height:h});
        await checkScreen(page);
      }
      await page.setViewportSize({width, height});
      await musicToggle.click();
      await button(page, '进入全屏').click();
      await button(page, '退出全屏').waitFor();
      await page.locator('.room-right').waitFor({state: 'hidden'});
      await checkScreen(page);
      await roomToggle.click();
      await button(page, '退出全屏').click();
      await button(page, '进入全屏').waitFor();
      await page.locator('.room-left').waitFor({state: 'hidden'});
    } else {
      await page.setViewportSize({width:height, height:width});
      await button(page, '房间操作').waitFor();
      await checkScreen(page);
      await page.setViewportSize({width, height});
    }
    await checkScreen(page);
    assert.equal(await page.locator('.lounge-viewport canvas').count(), 1);
    const rect = await canvas.boundingBox();
    let peer;
    if (!touch) {
      await roomToggle.click();
      await button(page, '邀请朋友').click();
      const partner = await browser.newContext({ viewport: { width, height } });
      await partner.route('**/characters/street.glb', async route => {
        await outfit.promise;
        await route.continue();
      });
      const { page: friend } = await enter(partner, await page.getByLabel('包厢邀请链接').inputValue());
      await roomToggle.click();
      await friend.locator(ready).waitFor();
      peer = { context: partner, page: friend, view: await angles(friend) };
    }
    const startView = await angles(page);
    const door = await doorCenter(page);
    const label = (touch ? 'touch' : 'mouse') + '-' + width + '-dpr' + dpr;
    await saveView(page, label + '-taxi');
    if (!touch) {
      // Returning to the door after dragging outside the canvas must never turn into a tap.
      await page.mouse.move(door.x, door.y);
      await page.mouse.down();
      await page.mouse.move(rect.x + rect.width + 22, door.y, { steps: 5 });
      await nextFrames(page);
      assert.ok(Math.abs(yawDelta(startView, await angles(page))) > 0.6);
      await page.mouse.move(door.x, door.y, { steps: 4 });
      await page.mouse.up();
      await nextFrames(page);
      assert.equal(commands.length, 0);
      if (await reset.isVisible()) {
        await reset.click();
        await reset.waitFor({ state: 'hidden' });
        await nextFrames(page);
      }
    } else {
      const extra = { x: door.x + 24, y: door.y + 16, id: 2 };
      await sendTouch('touchStart', [{ ...door, id: 1 }]);
      await sendTouch('touchStart', [{ ...door, id: 1 }, extra]);
      await sendTouch('touchMove', [{ ...door, x: door.x + 42, id: 1 }, { ...extra, x: extra.x - 35 }]);
      await sendTouch('touchEnd', []);
      await nextFrames(page);
      sameView(startView, await angles(page));
      assert.equal(commands.length, 0);
      await sendTouch('touchStart', [{ ...door, id: 1 }]);
      await sendTouch('touchCancel', []);
    }
    const middle = { x: rect.x + rect.width * 0.18, y: rect.y + rect.height * 0.55 };
    await drag(door, rect.width * 0.25, -rect.height * 0.12);
    const rotated = await angles(page);
    const right = yawDelta(startView, rotated);
    assert.ok(right > 0.52 && right < 0.9, 'Quarter-width right drag yaw: ' + right);
    assert.ok(rotated.pitch - startView.pitch > 0.11, 'Upward drag must raise the camera');
    await reset.waitFor();
    assert.ok(await reset.evaluate(el => el.closest('header') && el.querySelector('svg') && !el.innerText));
    await nextFrames(page);
    sameView(rotated, await angles(page));
    assert.equal(commands.length, 0);
    if (peer) {
      sameView(peer.view, await angles(peer.page));
      assert.ok(await button(peer.page, '回正视角').isHidden());
      await peer.context.close();
    }
    await drag(middle, rect.width * 0.5, 0);
    await saveView(page, label + '-turned');
    if (touch) await page.touchscreen.tap(door.x, door.y);
    else await page.mouse.click(door.x, door.y);
    await nextFrames(page);
    assert.equal(commands.length, 0, 'Empty space cannot board the taxi');
    await reset.focus();
    await page.keyboard.press('Enter');
    await reset.waitFor({ state: 'hidden' });
    await nextFrames(page);
    sameView(startView, await angles(page));
    if (touch && dpr === 2 && process.env.KTV_CAMERA_PERF === '1') {
      await samplePerformance(page, sendTouch, middle, rect.width);
      await reset.click();
      await reset.waitFor({ state: 'hidden' });
      await nextFrames(page);
    }
    const hit = await doorCenter(page);
    if (touch) await page.touchscreen.tap(hit.x, hit.y);
    else await page.mouse.click(hit.x, hit.y);
    await nextFrames(page);
    assert.equal(commands.length, 0, 'Tapping a door cannot bypass the outfit wait');
    assert.equal(await page.getByRole('button',{name:'上车',includeHidden:true}).count(), 0);
    outfit.resolve();
    await page.getByRole('heading', { name: '前往今夜有约', includeHidden: true }).waitFor({ state: 'attached' });
    assert.equal(commands.length, 1, 'Exactly one automatic departure after loading');
    console.log('PASS', label, 'door at', hit, 'right drag degrees', (right * 180 / Math.PI).toFixed(1),
      'mount to first frame ms', Math.round(await page.evaluate(() => window.firstSceneMs)));
    if (touch && dpr === 2) {
      await button(page, '房间操作').click();
      await button(page, '跳过行车').click();
      await button(page, '直接入座').click();
      await button(page, '娱乐中心').waitFor();
      await button(page, '房间操作').click();
      // Let the scripted arrival finish before checking the user's camera orientation.
      // A pending offer restarts its camera shot after the dice dialog closes.
      await button(page, '等会儿再带').click({timeout: 45000});
      await button(page, '等会儿再带').waitFor({state: 'hidden'});
      await viewPicker.waitFor({timeout: 45000});
      await viewPicker.selectOption({label: '我的座位'});
      await nextFrames(page);
      await drag(middle, rect.width * 0.25, 0);
      const seated = await angles(page);
      await light.waitFor();
      assert.equal(await light.innerText(), '');
      assert.equal(await light.locator('svg').count(), 1);
      assert.equal(await light.getAttribute('aria-label'), '蓝金灯光');
      const bounds = await light.boundingBox();
      assert.ok(bounds.width >= 44 && bounds.height >= 44);
      assert.ok(bounds.y + bounds.height <= (await page.locator('header').boundingBox()).height);
      await light.tap();
      assert.equal(await light.getAttribute('aria-label'), '鎏金灯光');
      assert.equal(await light.getAttribute('aria-pressed'), 'true');
      await nextFrames(page);
      sameView(seated, await angles(page));
      await page.keyboard.press('l');
      assert.equal(await light.getAttribute('aria-pressed'), 'false');
      await button(page, '音乐与声音').click();
      await page.getByText('声音设置', { exact: true }).click();
      const slider = page.getByRole('slider', { name: '演出音量' });
      await slider.focus();
      const initial = Number(await slider.inputValue());
      await slider.press('ArrowLeft');
      assert.ok(Number(await slider.inputValue()) < initial);
      await button(page, '房间操作').click();
      await button(page, '娱乐中心').click();
      await button(page, '摇骰子 067').click();
      await page.getByRole('dialog', { name: '摇骰子 067' }).waitFor();
      await page.keyboard.press('l');
      assert.equal(await light.getAttribute('aria-pressed'), 'false');
      await button(page, '收起骰桌').click();
      await nextFrames(page);
      sameView(seated, await angles(page));
      console.log('PASS drawer volume and dice dialog preserve seated camera');
      assert.deepEqual(await viewPicker.locator('option').allTextContents(),
        ['全厅', '月洞', '舞台', '俯瞰', '我的座位', '自动导览']);
      await viewPicker.selectOption({label: '舞台'});
      await reset.waitFor({state: 'hidden'});
      await nextFrames(page);
      await drag(middle, rect.width * 0.2, 0);
      await reset.waitFor();
      await checkDockEdges(page);
      for (const control of [reset, viewPicker, roomToggle, musicToggle]) {
        assert.ok(await control.evaluate(el => {
          const rect = el.getBoundingClientRect();
          return rect.width >= 44 && rect.height >= 44 && rect.bottom <= el.closest('header').getBoundingClientRect().bottom &&
            el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        }));
      }
      await reset.tap();
      await reset.waitFor({state: 'hidden'});
      assert.equal(await viewPicker.inputValue(), '舞台');
      await page.setViewportSize({width: 320, height: 568});
      const more = button(page, '更多显示选项');
      await checkDockEdges(page);
      await more.tap();
      await viewPicker.waitFor();
      await light.tap();
      assert.equal(await light.getAttribute('aria-pressed'), 'true');
      assert.equal(await more.getAttribute('aria-expanded'), 'false');
      await more.tap();
      await roomToggle.tap();
      assert.equal(await more.getAttribute('aria-expanded'), 'false');
      await musicToggle.tap();
      assert.equal(await roomToggle.getAttribute('aria-expanded'), 'false');
      assert.equal(await musicToggle.getAttribute('aria-expanded'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await musicToggle.getAttribute('aria-expanded'), 'false');
      await page.setViewportSize({width, height});
      await viewPicker.waitFor();
      assert.ok(await more.isHidden());
      console.log('PASS top bar view picker and reset preserve the selected view');
    }
  } finally {
    await context.close();
  }
}

async function samplePerformance(page, send, middle, width) {
  await page.evaluate(() => {
    const scene = BABYLON.Engine.LastCreatedScene;
    const sample = window.cameraPerf = { frames: 0, pending: null, latencies: [], start: performance.now() };
    const onMove = (event) => { sample.pending ??= event.timeStamp; };
    document.addEventListener('pointermove', onMove, true);
    const observer = scene.onAfterRenderObservable.add(() => {
      sample.frames++;
      if (sample.pending !== null) sample.latencies.push(performance.now() - sample.pending);
      sample.pending = null;
    });
    sample.finish = () => {
      scene.onAfterRenderObservable.remove(observer);
      document.removeEventListener('pointermove', onMove, true);
      const sorted = sample.latencies.sort((a, b) => a - b);
      const canvas = scene.getEngine().getRenderingCanvas();
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      return { renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        fps: sample.frames * 1000 / (performance.now() - sample.start),
        pointerToRenderedFrameP95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1], samples: sorted.length };
    };
  });
  const start = performance.now();
  await send('touchStart', [{ ...middle, id: 1 }]);
  while (performance.now() - start < 30000) {
    const shift = width * 0.3 * (1 - Math.cos((performance.now() - start) / 350));
    await send('touchMove', [{ x: middle.x + shift, y: middle.y, id: 1 }]);
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  await send('touchEnd', []);
  await nextFrames(page);
  const result = await page.evaluate(() => window.cameraPerf.finish());
  assert.ok(result.samples > 0);
  console.log('30s Chrome touch emulation, pointer event to Babylon render completion', result);
}

async function leaveDuringLoad() {
  const context = await browser.newContext({ viewport: { width: 1024, height: 700 } });
  try {
    const pending = Promise.withResolvers();
    await context.route('**/vendor/babylon-8.0.0.js', (route) => pending.resolve(route), { times: 1 });
    const { page } = await enter(context);
    const route = await pending.promise;
    await page.locator('.lounge-viewport[data-scene="loading"]').waitFor();
    page.once('dialog', (dialog) => dialog.accept());
    await button(page, '房间操作').click();
    await button(page, '离开包厢').click();
    await button(page, '仅文字进入').waitFor();
    await route.continue();
    await page.waitForFunction(() => !!window.BABYLON?.Engine);
    assert.equal(await page.evaluate(() => BABYLON.Engine.Instances.length), 0);
    assert.equal(await page.locator('.scene-canvas').count(), 0);
    await button(page, '仅文字进入').click();
    await page.locator(ready + ' canvas').waitFor();
    await nextFrames(page);
    assert.equal(await page.evaluate(() => BABYLON.Engine.Instances.length), 1);
    page.once('dialog', (dialog) => dialog.accept());
    await button(page, '房间操作').click();
    await button(page, '离开包厢').click();
    await button(page, '仅文字进入').waitFor();
    assert.equal(await page.evaluate(() => BABYLON.Engine.Instances.length), 0);
    console.log('PASS leave during engine download, re-enter, leave after rendering');
  } finally {
    await context.close();
  }
}

async function loseContext(page, canvas) {
  const original = await canvas.elementHandle();
  await original.evaluate((el) => {
    const gl = el.getContext('webgl2') || el.getContext('webgl');
    const extension = gl?.getExtension('WEBGL_lose_context');
    if (!extension) throw Error('Cannot simulate WebGL context loss');
    extension.loseContext();
  });
  await page.waitForFunction((el) => !el.isConnected, original);
  await original.dispose();
}

async function recover() {
  const context = await browser.newContext({ viewport: { width: 1024, height: 700 } });
  try {
    let blockEngine = true;
    let engineFailures = 0;
    await context.route(/(?:babylon-8\.0\.0\.js|babylonjs@8\.0\.0\/babylon\.js)(?:\?retry=\d+)?$/, (route) => {
      if (!blockEngine) return route.continue();
      engineFailures++;
      return route.abort();
    });
    await context.addInitScript(() => {
      // Count only the mount attempt, excluding speculative outfit and entry downloads.
      Object.defineProperty(navigator.connection, 'saveData', { value: true });
      window.deniedWebGL = 0;
      window.blockWebGL = true;
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (window.blockWebGL && /webgl/i.test(type)) {
          window.deniedWebGL++;
          return null;
        }
        return getContext.call(this, type, ...args);
      };
    });
    const outfit = Promise.withResolvers();
    await context.route('**/characters/street.glb', async route => {
      await outfit.promise;
      await route.continue();
    });
    const { page, commands } = await enter(context);
    const retry = button(page, '重试 3D');
    await retry.waitFor();
    await page.getByText('3D 场景暂时无法显示', { exact: false }).first().waitFor();
    assert.equal(engineFailures, 2, 'Same-origin and pinned CDN engine requests both failed');
    blockEngine = false;
    await retry.click();
    await page.waitForFunction(() => window.deniedWebGL > 0);
    await retry.waitFor();
    const leftovers = await page.evaluate(() => BABYLON.Engine.Instances.map(e => ({
      scenes: e.scenes?.length, hasCanvas: !!e.getRenderingCanvas(), disposed: e.isDisposed
    })));
    assert.deepEqual(leftovers, [], 'Failed WebGL constructor retained a Babylon engine');
    await page.evaluate(() => { window.blockWebGL = false; });
    await retry.evaluate((el) => { el.click(); el.click(); });
    const canvas = page.locator(ready + ' canvas');
    await canvas.waitFor();
    await nextFrames(page);
    await loseContext(page, canvas);
    await canvas.waitFor();
    await nextFrames(page);
    assert.equal(await page.locator('.lounge-viewport canvas').count(), 1);
    assert.equal(await page.evaluate(() => BABYLON.Engine.Instances.length), 1, 'Only one active Babylon engine');
    await loseContext(page, canvas);
    await retry.waitFor();
    assert.equal(await page.evaluate(() => BABYLON.Engine.Instances.length), 0, 'Failed scene releases the engine');
    await retry.click();
    await canvas.waitFor();
    await nextFrames(page);
    assert.equal(await page.evaluate(() => BABYLON.Engine.Instances.length), 1);
    assert.equal(commands.length, 0);
    let glbFailures = 0;
    const manifest = await (await context.request.get(new URL('/assets/scene.json', url).href)).json();
    await page.route(new URL(manifest.characters.hostess.url, url.origin).href, (route) => {
      glbFailures++;
      return route.abort();
    });
    outfit.resolve();
    await button(page, '房间操作').click();
    await button(page, '跳过行车').click();
    await page.waitForFunction(() => {
      const host = BABYLON.Engine.LastCreatedScene.getMeshByName('hostess-face');
      return document.querySelector('.lounge-viewport').dataset.sceneStatus?.includes('hostess') && host?.isEnabled();
    });
    assert.ok(glbFailures > 0);
    await nextFrames(page);
    assert.equal(await page.locator(ready + ' canvas').count(), 1);
    const modelRetry = button(page, '安姐暂用替身 · 重新加载');
    await modelRetry.waitFor();
    await page.unroute(new URL(manifest.characters.hostess.url, url.origin).href);
    await page.evaluate(() => { window.beforeRetry = BABYLON.Engine.LastCreatedScene; });
    await modelRetry.evaluate(el => { el.click(); el.click(); });
    await page.waitForFunction(() => {
      const scene = BABYLON.Engine.LastCreatedScene;
      const host = scene.getMeshByName('hostess-face');
      return host && !host.isEnabled() && !!scene.getTransformNodeByName('hostess:model');
    });
    assert.equal(await modelRetry.count(), 0);
    assert.ok(await page.evaluate(() => window.beforeRetry === BABYLON.Engine.LastCreatedScene));
    console.log('PASS engine retry, context recovery, stand-in and isolated GLB recovery');
  } finally {
    await context.close();
  }
}

try {
  await exercise({ width: 1024, height: 720, dpr: 1, touch: false });
  await exercise({ width: 320, height: 568, dpr: 1, touch: true });
  await exercise({ width: 390, height: 844, dpr: 2, touch: true });
  await leaveDuringLoad();
  await recover();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
