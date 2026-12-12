// Local acceptance against a running Node service. Set PLAYWRIGHT_CORE to a playwright-core installation.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { introductions } from '../src/lounge-program.js';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const companionId = process.env.KTV_SMOKE_COMPANION || 'iris';
const companion = introductions[companionId];
assert.ok(companion, 'Unknown companion ' + companionId);
const url = new URL(process.env.KTV_SMOKE_URL || 'http://127.0.0.1:4173/');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  throw Error('Use an isolated local room service.');
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader']
});
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 820 } });
  page.setDefaultTimeout(16_000);
  await page.addInitScript(() => {
    const NativeAudio = window.Audio;
    window.Audio = class extends NativeAudio {
      constructor(...args) {
        super(...args);
        window.testShowAudio = this;
      }
    };
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const view = () =>
    page.evaluate(async () => {
      const { roomId } = await (await fetch('/api/me')).json();
      return (await fetch('/api/rooms/' + roomId)).json();
    });
  await page.goto(url.href);
  await page.getByLabel('邮箱地址').fill('journey-check@example.org');
  await button('进入体验').click();
  await page.getByText('潮流街头', { exact: true }).click();
  await button('开始体验').click();
  await button('上车').click();
  await button('跳过行车').waitFor();
  await button('直接入座').waitFor(); // Wait for the actual six-second drive.
  await button('请安姐带人进来').waitFor({ timeout: 19000 }); // Allow the guided walk and welcome service to finish.
  const seated = await view();
  assert.equal(seated.self.journey, 'seated');
  assert.ok(seated.table.endsAt <= seated.serverTime);
  await button('请安姐带人进来').click();
  const introDuration = Object.values(introductions).reduce((total, guest) => total + guest.duration, 0);
  await button('邀请' + companion.name + '入座').click({ timeout: introDuration + 5000 });
  const roomBounds = await page.locator('.lounge-world').boundingBox();
  const leftBounds = await page.locator('.room-left').boundingBox();
  const rightBounds = await page.locator('.room-right').boundingBox();
  assert.ok(leftBounds.x + leftBounds.width <= roomBounds.x + 1);
  assert.ok(rightBounds.x >= roomBounds.x + roomBounds.width - 1);
  await page.setViewportSize({ width: 320, height: 568 });
  await button('音乐与声音').click();
  await page.getByText('声音设置', { exact: true }).click();
  await page.getByRole('slider', { name: '演出音量' }).waitFor();
  await button('房间操作').click();
  assert.ok(await page.locator('.room-right').isHidden());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('摇骰子 067').click();
  const dialog = page.getByRole('dialog', { name: '摇骰子 067' });
  await dialog.waitFor();
  await button('收起骰桌').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1024, height: 820 });
  await button('摇骰子 067').click();
  const choice = dialog.getByRole('checkbox', { name: companion.name + '（佳丽）' });
  await choice.uncheck();
  assert.ok(await button('玩 067').isDisabled());
  await choice.check();
  await button('玩 067').click();
  await button('摇盅').click();
  const visibleDice = page.locator('.cup-hand .die:visible');
  await button('看我的骰').click();
  assert.equal(await visibleDice.count(), 5);
  await button('收骰').click();
  assert.equal(await visibleDice.count(), 0);
  const rolling = await view();
  assert.equal(rolling.dice.hand.length, 5);
  assert.equal(rolling.dice.bot, companionId);
  await page.reload();
  await button('叫骰').waitFor();
  assert.equal(await visibleDice.count(), 0);
  assert.deepEqual((await view()).dice.hand, rolling.dice.hand);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await button('请安姐安排跳舞').click();
  await page.getByText('安姐已记下，这局结束后安排轮舞。').waitFor();
  await button('返回骰桌').click();
  await page.getByLabel('数量', { exact: true }).fill('17');
  await button('选5点').click();
  await button('叫骰').click();
  await page.locator('.cup-seat.is-revealed').nth(1).waitFor();
  assert.equal(await visibleDice.count(), 10);
  const performing = await view();
  assert.equal(performing.dice.phase, 'result');
  assert.equal(performing.dice.result.cups.length, 2);
  assert.deepEqual(performing.show.segments.map(song => song.companionId), [companionId]);
  assert.equal(performing.showQueued, false);
  const ordering = [];
  for (const seg of performing.show.segments) {
    assert.ok(seg.audioAsset.startsWith('/assets/music/background/'));
    assert.ok(!ordering.includes(seg.trackId));
    await page.getByRole('heading', { name: new RegExp(seg.title) }).waitFor({ timeout: 32000 });
    ordering.push(seg.trackId);
    await page.reload();
    await page.getByRole('heading', { name: new RegExp(seg.title) }).waitFor();
    assert.equal((await view()).show.id, performing.show.id);
    await page.waitForFunction(
      ({ audioAsset, audioOffsetMs }) =>
        window.testShowAudio?.currentSrc.endsWith(audioAsset) &&
        window.testShowAudio.currentTime > audioOffsetMs / 1000 + 0.15 &&
        !window.testShowAudio.paused,
      seg,
      { timeout: 10000 }
    );
    const current = await view();
    const confirmed = current.show.segments.find((song) => song.trackId === seg.trackId);
    assert.ok(Number.isFinite(confirmed.walkAt) && confirmed.danceAt > confirmed.walkAt);
    assert.ok(current.serverTime >= confirmed.danceAt, 'Playback waits for the confirmed stage arrival');
    assert.ok(await page.evaluate(() => Number.isFinite(window.testShowAudio.duration)));
  }
  await button('查看骰局').waitFor({ timeout: 32000 });
  await button('查看骰局').click();
  const finished = await view();
  assert.equal(finished.self.companionId, companionId);
  assert.equal(finished.show, null);
  await button('再来一局').click();
  await button('摇盅').waitFor();
  assert.notEqual((await view()).dice.roundId, rolling.dice.roundId);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Chrome: email, outfit, six-second drive, guided arrival, table service, ' + companion.name + ' introduction and binding, private hand recovery, settled round, queued ' +
      ordering.join(' → ') +
      ', mid-show refresh, return to seat and rematch.'
  );
} finally {
  await browser.close();
}
