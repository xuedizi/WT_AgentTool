// Local acceptance against a running Node service. Set PLAYWRIGHT_CORE to a playwright-core installation.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { introductions, castGroups } from '../src/lounge-program.js';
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
  const manifest = await (await page.request.get(new URL('assets/scene.json', url).href)).json();
  const installed = id => !manifest.standins?.includes(id);
  const modelPaths = id => !installed(id) ? [] : ['url','delivery'].map(k => manifest.characters[id][k]).filter(Boolean)
    .map(path => new URL(path, url).pathname);
  const candidates = new Map(castGroups.flat().flatMap(id => modelPaths(id).map(path => [path,id])));
  const requested = new Set();
  page.on('request', req => {
    const id = candidates.get(new URL(req.url()).pathname);
    if (id) requested.add(id);
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const view = () =>
    page.evaluate(async () => {
      const { roomId } = await (await fetch('/api/me')).json();
      return (await fetch('/api/rooms/' + roomId)).json();
    });
  await page.goto(url.href);
  await page.getByLabel('邮箱地址').fill('journey-check@example.org');
  const surname = page.getByLabel('贵姓');
  const enter = page.getByRole('button', { name: /^(仅文字进入|进入体验)$/ });
  await surname.fill('   ');
  await enter.click();
  assert.ok(await surname.evaluate(el => !el.validity.valid));
  await surname.fill('欧阳总');
  await page.getByText('欧阳总 · 同包厢可见', {exact:true}).waitFor();
  const session = page.waitForRequest(req => req.url().endsWith('/api/sessions'));
  await enter.click();
  assert.deepEqual((await session).postDataJSON(), { email: 'journey-check@example.org' });
  await page.getByText(/^欧阳总，/).waitFor();
  await page.getByText('潮流街头', { exact: true }).click();
  await button('开始体验').click();
  const actions = button('房间操作');
  await actions.click();
  const members = page.locator('.room-guests > details > summary');
  const ownRow = page.locator('.members li').filter({hasText:'本人'});
  const ownName = ownRow.locator('.member-info span');
  await members.click();
  assert.equal(await ownName.textContent(), '欧阳总');
  assert.equal(await ownRow.locator('button, input, [contenteditable]').count(), 0);
  assert.equal(await page.locator('.room-guests summary').count(), 1);
  await members.click();
  await button('跳过行车').waitFor();
  await button('直接入座').waitFor(); // Wait for the actual six-second drive.
  await page.locator('.scene-subtitle').filter({hasText:'安姐 · 欧阳总，这边请'}).waitFor();
  await page.locator('.scene-subtitle').filter({hasText:'少爷 · 老板，晚上好！'}).waitFor({timeout:22000});
  const welcome = await view();
  assert.ok(welcome.serverTime >= welcome.table.placedAt && welcome.serverTime < welcome.table.endsAt);
  await button('现在带进来').waitFor({timeout:30000});
  assert.equal(await button('请安姐带人进来').count(), 0);
  assert.equal(await button('邀请佳丽').count(), 0);
  const seated = await view();
  assert.equal(seated.self.journey, 'seated');
  assert.ok(seated.table.endsAt <= seated.serverTime);
  assert.deepEqual(seated.beerCases.map(job=>job.slot),[1]);
  await page.waitForFunction(() => {
    const scene = BABYLON.Engine.LastCreatedScene;
    return scene.getTransformNodeByName('beer-case-1')?.isEnabled() &&
      Math.abs(scene.getTransformNodeByName('beer-case-1-inner')?.rotation.x)>2.8;
  }, null, {timeout:20000});
  assert.deepEqual((await view()).beerCases,seated.beerCases);
  assert.equal(requested.size,0);
  await button('现在带进来').click();
  const group = castGroups.findIndex(ids=>ids.includes(companionId));
  for (let i=0;i<group;i++) {
    const next = page.getByRole('button',{name:'换一批佳丽',exact:true,includeHidden:true});
    await next.waitFor({state:'attached',timeout:30000});
    const current=(await view()).presentation;
    assert.deepEqual(current.candidates,castGroups[i]);
    await actions.click();
    assert.deepEqual(requested,new Set(current.candidates.filter(installed)));
    requested.clear();
    await next.click();
    await page.waitForFunction(async old=>{
      const {roomId}=await (await fetch('/api/me')).json();
      const {presentation}=await (await fetch('/api/rooms/'+roomId)).json();
      return presentation && presentation.id!==old;
    },current.id,{timeout:30000});
  }
  const introDuration = castGroups[group].reduce((total,id) => total+introductions[id].duration,0);
  await page.locator('.companion-invite').first().waitFor({state: 'attached', timeout: introDuration + 20000});
  assert.deepEqual(requested,new Set(castGroups[group].filter(installed)));
  assert.equal(await page.locator('.cast-progress').evaluate(el => el.max),castGroups[group].length);
  await actions.click();
  await button('邀请' + companion.name + '入座').click();
  await actions.click();
  await page.getByRole('heading', { name: '准备敬酒' }).waitFor();
  const toasts = (await view()).toast;
  assert.deepEqual(toasts.turns.map(turn => turn.speaker), ['hostess', companionId]);
  for (const speaker of ['安姐', companion.name]) {
    await page.getByRole('heading', { name: speaker + '向您敬酒' }).waitFor();
    await page.locator('.scene-subtitle').filter({ hasText: speaker + ' · 欧阳总，' }).waitFor();
    assert.ok(await button('娱乐中心').isHidden());
    await page.waitForFunction(() => ['toast-glass','toast-guest-glass'].every(name =>
      window.BABYLON.Engine.LastCreatedScene.getTransformNodeByName(name)?.isEnabled()));
    if (process.env.KTV_SCREENSHOTS) {
      await page.waitForTimeout(1800);
      await page.screenshot({ path: process.env.KTV_SCREENSHOTS + '/toast-' + speaker + '.png' });
    }
  }
  await button('娱乐中心').waitFor();
  assert.equal((await view()).toast, null);
  await page.waitForFunction(() => ['toast-glass','toast-guest-glass'].every(name =>
    !window.BABYLON.Engine.LastCreatedScene.getTransformNodeByName(name)?.isEnabled()));
  const roomBounds = await page.locator('.lounge-world').boundingBox();
  const leftBounds = await page.locator('.room-left').boundingBox();
  await button('音乐与声音').click();
  assert.ok(await page.locator('.room-left').isHidden());
  const rightBounds = await page.locator('.room-right').boundingBox();
  assert.equal(leftBounds.x, roomBounds.x);
  assert.equal(rightBounds.x + rightBounds.width, roomBounds.x + roomBounds.width);
  for (const panel of [leftBounds, rightBounds]) {
    assert.ok(panel.y >= roomBounds.y && panel.width <= 260);
    assert.ok(panel.y + panel.height <= roomBounds.y + roomBounds.height);
  }
  await button('音乐与声音').click();
  assert.deepEqual(await page.locator('.lounge-world').boundingBox(), roomBounds);
  const checkTargets = async selector => {
    const small = await page.locator(selector).evaluateAll(nodes => nodes.filter(node => {
      const { width, height } = node.getBoundingClientRect();
      return width && height && (width < 44 || height < 44);
    }).map(node => node.getAttribute('aria-label') || node.textContent.trim()));
    assert.deepEqual(small, [], 'Touch targets must be at least 44 × 44 CSS px');
  };
  await page.setViewportSize({ width: 320, height: 568 });
  await button('音乐与声音').click();
  await page.getByText('声音设置', { exact: true }).click();
  await page.getByRole('slider', { name: '演出音量' }).waitFor();
  await checkTargets('.dock-toggle, .room-fullscreen, .room-voice button, .room-right :is(button, summary, select, input[type=range])');
  await button('房间操作').click();
  await checkTargets('.room-left :is(button, summary)');
  assert.ok(await page.locator('.room-right').isHidden());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('娱乐中心').click();
  await checkTargets('.party-dialog button');
  await button('摇骰子 067').click();
  const dialog = page.getByRole('dialog', { name: '摇骰子 067' });
  await dialog.waitFor();
  await checkTargets('.dice-dialog button, .cup-participants label');
  await button('收起骰桌').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1024, height: 820 });
  await actions.click();
  await button('娱乐中心').click();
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
  const paths = modelPaths(companionId);
  let releaseModel;
  const modelGate = new Promise(resolve => { releaseModel = resolve; });
  await page.route(u => paths.includes(u.pathname), async route => {
    await modelGate;
    return route.continue();
  });
  await page.reload();
  assert.equal(await ownName.textContent(), '欧阳总');
  await button('叫骰').waitFor();
  await page.locator('.character-loading').waitFor();
  assert.ok(await page.evaluate(id => {
    const scene = BABYLON.Engine.LastCreatedScene;
    return scene.getMeshByName(id+'-face')?.isEnabled() === false && !scene.getTransformNodeByName(id+':model');
  }, companionId));
  assert.equal(await visibleDice.count(), 0);
  assert.deepEqual((await view()).dice.hand, rolling.dice.hand);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await actions.click();
  await button('请安姐安排跳舞').click();
  await page.getByText('本局结束后轮舞', {exact:true}).waitFor();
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
  await dialog.waitFor({state: 'hidden'});
  await actions.click();
  const ordering = [];
  for (const seg of performing.show.segments) {
    assert.ok(seg.audioAsset.startsWith('/assets/music/background/'));
    assert.ok(!ordering.includes(seg.trackId));
    await page.getByRole('heading', { name: new RegExp(seg.title) }).waitFor({ timeout: 32000 });
    ordering.push(seg.trackId);
    await page.waitForFunction(() => window.testShowAudio?.readyState >= 3);
    await page.waitForTimeout(700);
    assert.equal((await view()).show.segments[0].walkAt, null, 'Audio alone cannot start the dance');
    assert.equal(await page.evaluate(() => window.testShowAudio.paused),true);
    releaseModel();
    await page.waitForFunction(id => window.BABYLON.Engine.LastCreatedScene.getTransformNodeByName(id+':model')?.isEnabled(), companionId);
    await page.locator('.character-loading').waitFor({state:'hidden'});
    await page.waitForFunction(() => !window.testShowAudio.paused);
    await page.reload();
    await actions.click();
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
  await button('娱乐中心').waitFor({ timeout: 32000 });
  await button('娱乐中心').click();
  await button('摇骰子 067').click();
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
