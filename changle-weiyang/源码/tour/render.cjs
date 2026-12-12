const {chromium}=require('playwright-core')
const fs=require('node:fs'),path=require('node:path')
const dest=path.resolve(__dirname,'../../../work/changle-film')
const {buildSync}=require('esbuild')
const {createServer}=require('node:http')
fs.mkdirSync(dest,{recursive:true})
const source=buildSync({entryPoints:[path.join(__dirname,'film.js')],bundle:true,write:false,minify:true}).outputFiles[0].contents
const server=createServer((req,res)=>{
 if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=UTF-8');res.end('<meta charset=utf-8><body style="margin:0"><script src="/film.js"></script>');return}
 if(req.url==='/film.js'){res.setHeader('Content-Type','text/javascript');res.end(source);return}
 if(req.method==='POST'&&/^\/[0-9]{4}\.jpg$/.test(req.url)){
   let file=path.join(dest,req.url.slice(1))
   let stream=fs.createWriteStream(file+'.tmp')
   req.pipe(stream).on('finish',()=>{fs.renameSync(file+'.tmp',file);res.end('ok')})
 }else{res.writeHead(404);res.end()}
})
;(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader','--disable-background-timer-throttling']})
 try{
 const page=await browser.newPage({viewport:{width:1920,height:1080}})
 page.on('pageerror',e=>console.error(e))
 page.on('console',m=>{if(m.type()!=='error'||!m.text().includes('404'))console.log(m.text().slice(0,225))})
 await page.goto('http://127.0.0.1:'+server.address().port+'/')
 const size=await page.evaluate(()=>window.framesCount)
 if(!size)throw Error('scene unavailable')
 const start=Date.now()
 const frames=process.argv.length>2?process.argv.slice(2).map(n=>Math.round(Number(n)*30)):Array.from({length:size},(_,i)=>i)
 for(let k=0;k<frames.length;k+=30){
  const slice=frames.slice(k,k+30)
  await page.evaluate(async list=>{
   let pending=[]
   for(let i of list){
    window.drawFrame(i)
    const task=new Promise(resolve=>frameCanvas.toBlob(resolve,'image/jpeg',.97)).then(blob=>fetch('/'+String(i).padStart(4,'0')+'.jpg',{method:'POST',body:blob})).then(r=>{if(!r.ok)throw Error('write failed')})
    pending.push(task)
    if(pending.length>3)await pending.shift()
   }
   await Promise.all(pending)
  },slice)
  console.log((k+slice.length)+'/'+frames.length,((Date.now()-start)/1e3).toFixed(1)+'s')
 }
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exit(1)})
