const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1500, height: 938 },
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.goto('file://' + __dirname + '/../index.html')
    await page.waitForFunction(() => window.ready)
    assert.equal(await page.locator('nav button').count(), 5)
    await page.locator('#info').click()
    assert(await page.locator('dialog').isVisible())
    await page.keyboard.press('Escape')
    await page.locator('#light').click()
    assert.equal(await page.locator('#light span').textContent(), '鎏金')
    await page.keyboard.press('l')
    assert.equal(await page.locator('#light span').textContent(), '蓝金')
    await page.locator('#play').click()
    await page.waitForTimeout(900)
    assert.equal(await page.locator('nav .active').textContent(), '月洞')
    await page.locator('#play').click()
    await page.locator('nav button').first().click()
    await page.waitForTimeout(2100)
    await page.keyboard.press('h')
    await page.waitForTimeout(420)
    await page
      .locator('#show')
      .evaluate((el) => (el.style.visibility = 'hidden'))
    await page.screenshot({ path: '../预览.jpg', quality: 95 })
    await page.keyboard.press('h')
    await page.keyboard.down('w')
    await page.waitForTimeout(450)
    await page.keyboard.up('w')
    await page.mouse.move(820, 400)
    await page.mouse.down()
    await page.mouse.move(710, 460, { steps: 4 })
    await page.mouse.up()
    await page.mouse.wheel(0, -110)
    await page.waitForTimeout(350)
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      1500,
    )
    await page.setViewportSize({ width: 375, height: 812 })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      375,
    )
    assert.deepEqual(errors, [])
    console.log(
      'Passed desktop, camera, lighting, tour, mobile width and error checks.',
    )
  } finally {
    await browser.close()
  }
})()
