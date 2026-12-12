const {chromium}=require('../../../changle-weiyang/源码/node_modules/playwright-core')
const fs=require('fs')
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
 try{
 const page=await browser.newPage({viewport:{width:540,height:960}})
 await page.goto('file://'+require('path').resolve('../Lin.html'));await page.waitForFunction(()=>window.ready)
 await page.evaluate(()=>pose(5,0,0,1.411,1.205))
 const shot=await page.screenshot()
 const source=fs.readFileSync('/tmp/lin-source.png')
 await page.goto('about:blank')
 await page.setViewportSize({width:1092,height:1032})
 await page.setContent(`<style>body{margin:0;background:#faf7f4;display:grid;grid-template-columns:540px 540px;gap:12px}section{text-align:center}header{height:72px;display:flex;align-items:center;justify-content:space-between;padding:0 26px;font:500 20px -apple-system,sans-serif;letter-spacing:.06em;color:#483b3a}i{font:italic 21px Georgia;color:#855956}img{display:block}</style><section><header>原视频<i>00:02.00</i></header><img src="data:image/png;base64,${source.toString('base64')}"></section><section><header>三维模型<i>Lin &nbsp; / &nbsp; GLB</i></header><img src="data:image/png;base64,${shot.toString('base64')}"></section>`)
 await page.screenshot({path:'../Compare.jpg',quality:95})
 }finally{await browser.close()}
})()
