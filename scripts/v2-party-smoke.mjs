import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const url = new URL(process.env.KTV_SMOKE_URL || 'http://127.0.0.1:4173/');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader']
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  page.setDefaultTimeout(22000);
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  const click = (name, timeout) =>
    page.getByRole('button', { name, exact: typeof name === 'string' }).click({ timeout });
  await page.goto(url.href);
  await page.getByLabel('邮箱地址').fill('party-' + Date.now() + '@example.org');
  await page.getByLabel('贵姓').fill('欧阳');
  for (const name of ['仅文字进入', '开始体验', '房间操作', '跳过行车', '直接入座', '现在带进来'])
    await click(name);
  await page.locator('.companion-invite').first().waitFor({state:'attached',timeout:60000});
  await click('房间操作');
  await click('邀请贝贝入座');
  await click('房间操作');
  await page.getByRole('button', {name:'娱乐中心', exact:true}).waitFor({timeout:20000});
  // Reload a seated room with only the announcer delayed. The games remain available.
  const manifest = await (await page.request.get(new URL('assets/scene.json', url).href)).json();
  const guidePaths = ['url','delivery'].map(key => manifest.characters.hostess[key]).filter(Boolean)
    .map(path => new URL(path, url).pathname);
  let release;
  const guide = new Promise(resolve => { release = resolve; });
  await page.route(u => guidePaths.includes(u.pathname), async route => {
    await guide;
    return route.continue();
  });
  await page.reload();
  await click('房间操作');
  await page.waitForFunction(() => window.BABYLON?.Engine.LastCreatedScene?.getTransformNodeByName('beibei:model')?.isEnabled());
  assert.ok(await page.getByRole('button',{name:'正在准备轮舞…'}).isDisabled());
  assert.ok(await page.getByRole('button',{name:'娱乐中心',exact:true}).isEnabled());
  release();
  await page.getByRole('button',{name:'请安姐安排跳舞'}).waitFor();
  const panel = page.locator('.party-dialog');
  const launcher = page.getByRole('button', { name: '娱乐中心', exact: true });
  const centered = async () => {
    const bounds = await panel.boundingBox();
    const { width, height } = page.viewportSize();
    assert.ok(Math.abs(bounds.x + bounds.width / 2 - width / 2) < 2);
    assert.ok(Math.abs(bounds.y + bounds.height / 2 - height / 2) < 2);
    assert.ok(await panel.locator('.party-body').evaluate(el => el.scrollWidth <= el.clientWidth));
  };
  assert.equal(await page.locator('.room-left button').filter({ hasText: '摇骰子' }).count(), 0);
  assert.ok(await page.locator('.lounge-world').evaluate(el => el.clientWidth > innerWidth / 2));
  await launcher.click();
  await centered();
  assert.equal(await panel.locator('.game-card').count(), 5);
  await click('摇骰子 067');
  assert.equal(await page.locator('dialog[open]').count(), 1);
  await click('‹ 全部游戏');
  await centered();
  await page.keyboard.press('Escape');
  await page.waitForSelector('.dock-toggle[aria-controls=room-left]:focus');
  await click('房间操作');
  await launcher.click();
  await page.mouse.click(6, 6);
  await panel.waitFor({ state: 'hidden' });
  await click('房间操作');
  await launcher.click();
  for (const title of ['五骰牛牛', '真心话大冒险', '十五二十']) {
    await click(new RegExp('^' + title));
    await click(/开局 · 2 人/);
    if (title === '五骰牛牛') {
      await page.getByRole('button', { name: '摇五骰' }).waitFor();
      await click('收起娱乐中心');
      await click('房间操作');
      await click('返回 · 五骰牛牛');
      await centered();
      if (process.env.KTV_PARTY_SCREEN) {
        await page.waitForTimeout(1200);
        await page.screenshot({ path: process.env.KTV_PARTY_SCREEN });
      }
      await click('摇五骰');
      await panel.locator('.party-dice .die').first().waitFor();
      assert.equal(await panel.locator('.party-dice .die').count(), 10);
    }
    for (let i = 0; i < 80; i++) {
      await page.waitForTimeout(350);
      const text = await panel.innerText();
      if (text.includes('再来一局')) break;
      if (text.includes('选择手势')) {
        await click('一掌一拳 5');
        await click(text.includes('我 叫拳') ? '叫 10' : '锁定手势');
      } else if (text.includes('跳过')) await click('跳过');
    }
    console.log(await panel.innerText());
    await click('‹ 全部游戏');
    await page.setViewportSize({ width: 375, height: 760 });
    await centered();
  }
  const invite = await page.evaluate(async () => {
    const { roomId } = await (await fetch('/api/me')).json();
    return (await fetch('/api/rooms/' + roomId + '/invite', { method: 'POST' })).json();
  });
  const friend = await browser.newPage({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
  friend.on('pageerror', (e) => errors.push(e.message));
  await friend.goto(new URL(invite.url, url).href);
  await friend.getByLabel('邮箱地址').fill('friend-' + Date.now() + '@example.org');
  await friend.getByLabel('贵姓').fill('林');
  const press = (name) =>
    friend.getByRole('button', { name, exact: typeof name === 'string' }).tap({ timeout: 20000 });
  for (const name of [
    '仅文字进入',
    '开始体验',
    '房间操作',
    '跳过行车',
    '直接入座',
    '娱乐中心',
    /^十五二十/,
    '报名等朋友开局'
  ])
    await press(name);
  assert.equal(await friend.locator('.room-left').isVisible(), false);
  await click(/^十五二十/);
  await panel.getByRole('button', { name: /林总/ }).click();
  await click('开局 · 2 人');
  for (let hit = 0; hit < 2; hit++) {
    await press('一掌一拳 5');
    await click('一掌一拳 5');
    await click('叫 10');
    await friend.getByText('已锁定 1 / 2', {exact: true}).waitFor();
    await press('锁定手势');
  }
  await press('跳过');
  await press('‹ 全部游戏');
  await press(/^国王游戏/);
  await press('报名等朋友开局');
  await click('‹ 全部游戏');
  await click(/^国王游戏/);
  await panel.getByRole('button', { name: /林总/ }).click();
  await click('贝贝');
  await click('开局 · 3 人');
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(400);
    if ((await panel.innerText()).includes('再来一局')) break;
    for (const client of [page, friend]) {
      const table = client.locator('.party-dialog');
      for (const label of ['发布任务', '完成']) {
        const b = table.getByRole('button', { name: label, exact: true });
        if (await b.isVisible()) await b.click();
      }
    }
  }
  console.log(await panel.innerText());
  assert.match(await panel.innerText(), /号是/);
  assert.match(await panel.innerText(), /再来一局/);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
