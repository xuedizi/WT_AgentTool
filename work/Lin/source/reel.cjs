const {chromium}=require('../../../changle-weiyang/源码/node_modules/playwright-core')
const {spawn}=require('child_process'),fs=require('fs'),{once}=require('events')
;(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
 try{
 const p=await b.newPage({viewport:{width:720,height:1000}})
 p.on('pageerror',console.error)
 await p.goto('file://'+require('path').resolve('../Lin.html'));await p.waitForFunction(()=>window.ready)
 await p.evaluate(()=>{
  let frame=document.createElement('canvas');frame.width=720;frame.height=1000
  let ctx=frame.getContext('2d'),gl=document.querySelector('canvas')
  let grad=ctx.createRadialGradient(392,387,33,360,534,679)
  grad.addColorStop(0,'#fff8ed');grad.addColorStop(.66,'#ebdedd');grad.addColorStop(1,'#cabac0')
  window.capture=(args,caption)=>{
   pose(...args)
   ctx.fillStyle=grad;ctx.fillRect(0,0,720,1000);ctx.drawImage(gl,0,0)
   if(caption){
    ctx.fillStyle='#5a303bd9';ctx.font='italic 43px Georgia';ctx.fillText('Lin',34,59)
    ctx.font='16px -apple-system, sans-serif';ctx.fillText(caption,37,91)
   }
   return frame.toDataURL('image/jpeg',.96).split(',')[1]
  }
 })
 const capture=async(a,c)=>Buffer.from(await p.evaluate(([a,c])=>capture(a,c),[a,c]),'base64')
 for(let [i,a] of [[0,[3,.395,-.24,.91,2.03]],[1,[2,.185,.2,.949,2.28,2]],[2,[1,.96,.71,.9,2.02,1]],[3,[0,.16,-.47,1.466,.83]]]){
   fs.writeFileSync('/tmp/lin-still'+i+'.jpg',await capture(a,''))
 }
 if(process.argv.includes('still'))return
 const fps=24
 const enc=spawn('ffmpeg',['-v','error','-y','-f','image2pipe','-framerate',String(fps),'-vcodec','mjpeg','-i','pipe:0','-pix_fmt','yuv420p','-c:v','libx264','-preset','fast','-crf','17','-movflags','faststart','../Lin.mp4'],{stdio:['pipe','inherit','inherit']})
 const ended=once(enc,'exit')
 for(const [clip,secs,loops,variant,caption] of [[5,4.2,2,0,'01   /   SWAY'],[3,3.2,1,0,'02   /   WAVE'],[1,3.48,3,0,'03   /   WALK'],[2,4,1,0,'04   /   DANCE'],[4,2.4,1,0,'05   /   BOW'],[0,2.5,.625,0,'06   /   IDLE']]){
    console.log(caption)
    let count=Math.round(fps*secs)
    for(let j=0;j<count;j++){
      const u=j/count
      let yaw=[caption.startsWith('01')?-.08+.33*u:-.56+.87*u,1.32-1.58*u,variant===0?-.42+.84*u:.42-.69*u,-.23+.44*u,.23-.39*u,.055*Math.sin(u*6.283)][clip]
      let h=[caption.startsWith('01')?1.10-.26*u:1.36-.42*u,2.03,2.26,2.06,2.03,1.1][clip],y=[caption.startsWith('01')?1.336+.112*u:1.213+.165*u,.9,.953,.904,.886,1.334][clip]
      const jpg=await capture([clip,u*loops,yaw,y,h,variant],caption)
      if(!enc.stdin.write(jpg))await once(enc.stdin,'drain')
    }
 }
 enc.stdin.end();console.log(await ended)
 }finally{await b.close()}
})()
