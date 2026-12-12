const {chromium}=require('../../../changle-weiyang/源码/node_modules/playwright-core'),assert=require('node:assert/strict')
;(async()=>{
const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
const p=await b.newPage({viewport:{width:1280,height:820}})
let errors=[];p.on('pageerror',e=>errors.push(e));p.on('request',r=>{if(r.url().startsWith('http'))errors.push(r.url())})
await p.goto('file://'+require('path').resolve('../Lin.html'));await p.waitForFunction(()=>window.ready)
for(const [i,d] of [[5,'2.10'],[1,'1.16'],[2,'4.00'],[4,'2.40'],[0,'4.00'],[3,'3.20']]){
 await p.locator('#clips button').nth(i).click()
 await p.waitForFunction(d=>document.querySelector('#time').textContent.endsWith(d+'s'),d)
}
await p.waitForFunction(()=>parseFloat(document.querySelector('#time').textContent)>1.03)
await p.click('#toggle');await p.screenshot({path:'../Studio.png'})
for(let i=2;i>=0;i--){
 await p.locator('.swatches button').nth(i).click()
 assert.equal(await p.locator('output').textContent(),['黛蓝','酒红','翡翠绿'][i])
}
await p.locator('#line').evaluate(e=>{e.value=500;e.dispatchEvent(new Event('input'))})
await p.waitForFunction(()=>document.querySelector('#time').textContent.startsWith('1.60'))
for(const id of ['focus','spin','rate','reset','toggle'])await p.click('#'+id)
assert.equal(await p.locator('#rate').textContent(),'1.5×')
assert.deepEqual(errors,[])
console.log('Offline OK')
}finally{await b.close()}
})()
