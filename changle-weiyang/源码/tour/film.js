import * as T from 'three'
import {build} from '../model.js'

const W=1920, H=1080, fps=30, seconds=42
const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance',preserveDrawingBuffer:true})
renderer.setSize(W,H)
const scene=new T.Scene(), camera=new T.PerspectiveCamera(62,W/H,.036,75)
scene.background=new T.Color(0x160e18)
const hall=build(scene)
const canvas=document.createElement('canvas')
canvas.width=W;canvas.height=H
document.body.append(canvas)
const c=canvas.getContext('2d',{alpha:false})
const {sin,cos,PI}=Math
const clamp=x=>Math.max(0,Math.min(1,x))
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)}
const lerp=(a,b,u)=>a+(b-a)*u
const ramp=(x,a,b)=>smooth((x-a)/(b-a))
const mix=(a,b,u)=>a.map((v,i)=>lerp(v,b[i],u))
const shots=[
  {at:0, end:12, pose:t=>{
    const m=clamp(t/12)
    const u=.11*m+.89*ramp(t,4.15,12.36)
    return [0,2.05+.39*u+.18*sin(PI*u),23.48-13.18*u,0,.106+.048*u,63.5-5.8*u]
  }},
  {at:12,end:18,pose:t=>mix([-4.21,1.89,9.22,-1.22,.015,60],[-4.01,2.08,4.35,-.50,.099,57],t/6)},
  {at:18,end:24,warm:true,pose:t=>mix([2.56,3.14,7.36,.26,.69,66],[.4,3.63,.25,.045,.376,62],t/6)},
  {at:24,end:30,warm:true,pose:t=>mix([-.86,1.78,1.57,-.042,.206,57],[0,2.68,-6.71,0,.29,54],t/6)},
  {at:30,end:36,warm:true,pose:t=>mix([-.87,3.82,-11.3,PI-.058,-.211,64],[3.32,7.56,-9.86,PI+.208,-.412,67],t/6)},
  {at:36,end:42,pose:t=>mix([0,3.64,3.2,0,.054,59],[0,2.22,10.98,0,.139,59.5],.76*t/6+.24*smooth(t/6))},
]
let prevWarm=false
function renderShot(shot,t,alpha){
  if(!!shot.warm!==prevWarm){prevWarm=!!shot.warm;hall.warm(prevWarm)}
  const [x,y,z,yaw,pitch,fov]=shot.pose(t-shot.at)
  camera.position.set(x,y,z)
  camera.rotation.set(pitch,yaw,0,'YXZ');camera.fov=fov;camera.updateProjectionMatrix()
  hall.animate(t+2.57)
  renderer.render(scene,camera)
  c.globalAlpha=alpha
  c.drawImage(renderer.domElement,0,0)
  c.globalAlpha=1
}
const vignette=c.createRadialGradient(W/2,H/2,H*.22,W/2,H/2,H*1.12)
vignette.addColorStop(0,'#0a060900');vignette.addColorStop(.65,'#0a060910');vignette.addColorStop(1,'#0a040939')
const song='"Songti SC","STSong","SimSun",serif'
function text(str,x,y,size,space,col,align='center',font=song,weight=500) {
 c.save();c.font=weight+' '+size+'px '+font;c.letterSpacing=space+'px';c.textAlign=align;c.textBaseline='middle'
 c.fillStyle=col;c.fillText(str,x+(align==='center'?space/2:0),y);c.restore()
}
function line(x,y,w,a=1){
 c.save();c.globalAlpha*=a;c.strokeStyle='#f0cf91';c.lineWidth=1.4;c.beginPath();c.moveTo(x,y);c.lineTo(x+w,y);c.stroke();c.restore()
}
function diamond(x,y,r) {
 c.save();c.translate(x,y);c.rotate(PI/4);c.fillStyle='#f3d294';c.fillRect(-r,-r,r*2,r*2);c.restore()
}
function title(t){
 const alpha=ramp(t,.14,1.26)*(1-ramp(t,3.05,4.25))
 if(!alpha)return
 c.save();c.globalAlpha=alpha
 c.fillStyle='#0b060ccb';c.fillRect(0,0,W,H)
 const yy=H/2-10+16*(1-ramp(t,.14,2.4))
 const x=W/2
 c.shadowBlur=24;c.shadowColor='#000b'
 text('重 庆',x,yy-125,30,5,'#f5d9aa')
 line(x-190,yy-126,106,.9);line(x+84,yy-126,106,.9)
 diamond(x-84,yy-126,3);diamond(x+84,yy-126,3)
 text('今夜有约',x,yy,126,31,'#ffe6b5','center',song,600)
 text('天字演艺厅',x,yy+137,38,16,'#ffefcf')
 c.restore()
}
const notes=[
 [4.5,10.7,'01','月洞门','从台球桌旁望去，圆门与舞台遥遥相对。'],
 [12.32,17.65,'02','会客雅座','沿中轴前行，两侧各有五组沙发。'],
 [18.38,23.64,'03','弧形天幕','抬头看，层叠的金色纹样一直延伸到舞台。'],
 [24.38,29.62,'04','山水舞台','五级台阶之上，楼阁与月影映入江面。'],
 [30.38,35.58,'05','回望全厅','从舞台回望，月洞门外是台球区。']
]
function caption(t){
 for(const [a,b,n,h,p] of notes){
  if(t<a||t>=b)continue
  c.save()
  c.globalAlpha=ramp(t,a,a+.61)*(1-ramp(t,b-.51,b))
  let g=c.createLinearGradient(0,666,0,1080)
  g.addColorStop(0,'#0c090f00');g.addColorStop(.55,'#0c090f92');g.addColorStop(1,'#0c090fd4')
  c.fillStyle=g;c.fillRect(0,666,W,414)
  c.translate(102,895+12*(1-ramp(t,a,a+.72)))
  c.shadowBlur=12;c.shadowColor='#080408ee'
  text(n,0,1,30,2,'#f2d098','left','Georgia',400);line(55,0,58);diamond(113,0,3)
  text(h,140,0,54,7,'#ffebc4','left',song,600)
  text(p,1,75,35,2,'#fff8eb','left','"PingFang SC", sans-serif',400)
  c.restore()
 }
}
function outro(t){
 if(t<37.4)return
 c.save(); c.globalAlpha=ramp(t,37.4,38.68)
 const g=c.createLinearGradient(0,658,0,H)
 g.addColorStop(0,'#0b060c00');g.addColorStop(1,'#0b060ce0')
 c.fillStyle=g;c.fillRect(0,658,W,H-658)
 c.shadowColor='#000';c.shadowBlur=18
 text('今夜有约',W/2,877,62,19,'#ffe5b5','center',song,600)
 text('重庆  ·  天字演艺厅  ·  3D 概念导览',W/2,962,25,4,'#f8ead6','center','"PingFang SC",sans-serif',400)
 c.restore()
}
window.drawFrame=(i)=>{
 const t=i/fps
 const j=shots.findIndex(s=>t<s.end)
 const next=shots[j+1],shot=shots[j],start=shot.at
 const blend=.45
 if(next && t>next.at-blend){
   renderShot(shot,t,1);renderShot(next,t,ramp(t,next.at-blend,next.at+blend))
 }else if(j>0&&t<start+blend){
   renderShot(shots[j-1],t,1);renderShot(shot,t,ramp(t,start-blend,start+blend))
 }else renderShot(shot,t,1)
 c.fillStyle=vignette;c.fillRect(0,0,W,H)
 title(t);caption(t);outro(t)
 c.globalAlpha=Math.max(1-ramp(t,0,.88),ramp(t,40.6,41.95))
 c.fillStyle='#080609';c.fillRect(0,0,W,H);c.globalAlpha=1
}
window.frameCanvas=canvas
window.framesCount=seconds*fps
