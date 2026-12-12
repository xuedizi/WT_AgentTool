const fs=require('fs'),html=fs.readFileSync('work/Lin/Lin.html','utf8').replace(/(<script id="asset"[^>]*>)[^<]*/,'$1'+fs.readFileSync('assets/characters/beibei.glb').toString('base64'))
fs.writeFileSync('work/beibei/preview.html',html)
const deps=__dirname+'/../../changle-weiyang/源码/node_modules'
const {chromium}=require(deps+'/playwright-core')
;(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
 try{
 const p=await b.newPage({viewport:{width:+process.env.W||500,height:+process.env.H||850}})
 p.on('pageerror',console.error);p.on('console',m=>console.log(m.text().slice(0,180)))
 await p.goto('file://'+require('path').resolve('work/beibei/preview.html'))
 await p.waitForFunction(()=>window.ready)
 for(let [i,s] of process.argv.slice(2).entries()){
 if(s!='ui')await p.evaluate(args=>window.pose(...args),s.split(',').map(Number))
 await p.screenshot({path:'work/beibei/pose'+i+'.png'})
 }
 }finally{await b.close()}
})()
