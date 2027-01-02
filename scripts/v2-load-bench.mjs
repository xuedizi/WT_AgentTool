// A real session and an isolated room. Use on production only with explicit permission.
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { writeFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const base = new URL(process.env.KTV_SMOKE_URL || 'http://127.0.0.1:4173/');
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) || process.env.KTV_BENCH_ORIGIN === base.origin
);
const dir = process.env.KTV_BENCH_OUTPUT || 'work/load-bench';
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader']
});
const seed = await browser.newContext({ baseURL: base.origin });
async function api(path, data, method = 'POST') {
  const response = await seed.request.fetch('/api/' + path, {
    method,
    data,
    headers: { origin: base.origin },
    timeout: 45000
  });
  if (!response.ok()) throw Error('API ' + response.status() + ' ' + (await response.json()).code);
  return response.json();
}
let room;
try {
  await api('sessions', { email: 'load-' + randomUUID() + '@example.org' });
  await api('me/avatar', { avatarId: 'suit' }, 'PUT');
  room = 'rooms/' + (await api('rooms', { requestId: randomUUID() })).roomId;
  const act = (type, payload = {}) => api(room + '/command', { type, id: randomUUID(), payload });
  for (const type of ['journey.advance', 'journey.skip', 'journey.skip']) await act(type);
  const seated = await api(room, undefined, 'GET');
  await wait(seated.table.endsAt - seated.serverTime + 200);
  const { presentation, serverTime } = await act('presentation.start');
  await wait(presentation.readyAt - serverTime + 300);
  const selected = await act('companion.choose', { presentationId: presentation.id, companionId: 'beibei' });
  await wait(selected.toast ? selected.toast.endsAt - selected.serverTime + 100 : 3100);
  const storageState = await seed.storageState();
  console.log('Ready', browser.version());
  for (const mode of (process.env.KTV_BENCH_MODES || 'mobile,desktop').split(',')) {
    assert.match(mode, /^(mobile|desktop)(-\d+)?$/);
    const mobile = mode.startsWith('mobile');
    const context = await browser.newContext({
      storageState,
      isMobile: mobile,
      hasTouch: mobile,
      deviceScaleFactor: mobile ? 2 : 1,
      viewport: mobile ? { width: 375, height: 760 } : { width: 1280, height: 820 }
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('page error', e.message.slice(0, 100)));
    await page.addInitScript(() => {
      const times = (window.loadTimes = {});
      const watch = () => {
        const root = document.querySelector('.lounge-viewport');
        if (root && !times.room) times.room = performance.now();
        if (root?.dataset.scene === 'failed') {
          times.failure = document.querySelector('.scene-status p')?.textContent;
          return;
        }
        if (root?.dataset.scene === 'ready') {
          times.hall ??= performance.now();
          const scene = window.BABYLON?.Engine?.LastCreatedScene;
          if (scene?.getTransformNodeByName('beibei:model') && !times.actor) {
            times.actor = performance.now();
            return;
          }
        }
        requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
    for (const pass of ['cold', 'warm']) {
      await page.goto(base.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
      const timer = setInterval(async () => {
        try {
          console.log(
            mode,
            pass,
            await page.evaluate(() => [
              Math.round(performance.now() / 1000),
              document.querySelector('.scene-status p')?.textContent,
              window.loadTimes
            ])
          );
        } catch {}
      }, 20000);
      try {
        await page.waitForFunction(() => window.loadTimes.actor || window.loadTimes.failure, null, {
          timeout: 300000
        });
        await page.waitForTimeout(650);
        const result = await page.evaluate(() => ({
          times: window.loadTimes,
          resources: performance
            .getEntriesByType('resource')
            .filter((r) => /\.glb|babylon(-loaders)?(-8\.0\.0)?\.js|babylonjs\.loaders/.test(r.name) ||
              (/\.(png|jpg|mp3|js|css)$/.test(new URL(r.name).pathname) && r.transferSize > 80000))
            .map((r) => ({
              name: r.name.split('?')[0].split('/').at(-1),
              source: new URL(r.name).hostname === location.hostname ? 'same-origin' : 'cdn',
              start: Math.round(r.startTime),
              duration: Math.round(r.duration),
              bytes: r.encodedBodySize,
              transfer: r.transferSize,
              status: r.responseStatus
            }))
        }));
        console.log(mode, pass, JSON.stringify(result));
        await writeFile(dir + '/' + mode + '-' + pass + '.json', JSON.stringify(result, null, 2));
        await page.screenshot({ path: dir + '/' + mode + '-' + pass + '.png' });
        if (result.times.failure) break;
      } finally {
        clearInterval(timer);
      }
    }
    await context.close();
  }
} finally {
  try {
    if (room) await api(room + '/leave', {});
  } finally {
    await browser.close();
  }
}
