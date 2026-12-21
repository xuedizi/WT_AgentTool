const { chromium } = require('playwright-core')
;(async () => {
  let b = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--allow-file-access-from-files'],
  })
  try {
    let p = await b.newPage({ viewport: { width: 1440, height: 900 } })
    p.on('pageerror', (e) => console.error(e))
    p.on('console', (m) => console.log(m.text().slice(0, 500)))
    await p.goto('file://' + __dirname + '/../index.html')
    await p.waitForFunction(() => window.ready, undefined, { timeout: 25000 })
    for (let k of process.argv.slice(2)) {
      if (k === 'export') {
        const download = p.waitForEvent('download', { timeout: 60000 })
        await p.evaluate(() => window.saveGLB())
        await (await download).saveAs('../今夜有约.glb')
        continue
      }
      if (k === 'mobile') await p.setViewportSize({ width: 390, height: 844 })
      else if (k !== 'main') await p.keyboard.press(k)
      await p.waitForTimeout(k === 'main' ? 500 : 2100)
      await p.screenshot({ path: k + '.jpg', quality: 92 })
    }
  } finally {
    await b.close()
  }
})()
