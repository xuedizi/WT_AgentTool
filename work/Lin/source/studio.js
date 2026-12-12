import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js'
const $=s=>document.querySelector(s),canvas=$('canvas')
const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true})
renderer.setPixelRatio(Math.min(2,devicePixelRatio))
const scene=new T.Scene(),camera=new T.PerspectiveCamera(27,1,.01,40),orbit=new OrbitControls(camera,canvas)
const pm=new T.PMREMGenerator(renderer)
scene.environment=pm.fromScene(new RoomEnvironment(),.04).texture;scene.environmentIntensity=.35
scene.add(new T.HemisphereLight(0xfff8f2,0xfde0e4,.84))
function sun(x,y,z,c,i){let light=new T.DirectionalLight(c,i);light.position.set(x,y,z);scene.add(light)}
sun(-3,4,5,0xfff5ef,.73);sun(3,1,4,0xe4e9ff,.51);sun(2,3,-3,0xffe4cc,.88)
let shade=document.createElement('canvas');shade.width=shade.height=256
let ctx=shade.getContext('2d'),grad=ctx.createRadialGradient(128,128,0,128,128,128)
grad.addColorStop(0,'rgba(43,17,33,.49)');grad.addColorStop(.45,'rgba(50,24,41,.19)');grad.addColorStop(1,'rgba(50,24,41,0)');ctx.fillStyle=grad;ctx.fillRect(0,0,256,256)
let shadow=new T.Mesh(new T.PlaneGeometry(1.35,.81),new T.MeshBasicMaterial({map:new T.CanvasTexture(shade),transparent:true,depthWrite:false}))
shadow.rotation.x=-Math.PI/2;scene.add(shadow)
function view(yaw=.16,y=.896,h=2.04){
 const d=h/2/Math.tan(camera.fov*Math.PI/360)
 camera.position.set(d*Math.sin(yaw),y+.043*d,d*Math.cos(yaw));orbit.target.set(0,y,.04);orbit.update()
}
function resize(){
 camera.aspect=canvas.clientWidth/canvas.clientHeight;camera.updateProjectionMatrix();renderer.setSize(canvas.clientWidth,canvas.clientHeight,false)
}
orbit.minDistance=.52;orbit.maxDistance=9;orbit.autoRotateSpeed=1.32
orbit.minPolarAngle=.62;orbit.maxPolarAngle=1.88
window.addEventListener('resize',resize);resize();view()
const data=Uint8Array.from(atob($('#asset').textContent),c=>c.charCodeAt(0))
$('#asset').remove()
new GLTFLoader().parse(data.buffer,'',async gltf=>{
 const model=gltf.scene;scene.add(model)
 const mixer=new T.AnimationMixer(model),clips=gltf.animations,actions=clips.map(c=>mixer.clipAction(c))
 let active,paused=false,clock=new T.Clock()
 function play(i){
   if(active && active!==actions[i])active.fadeOut(.24)
   active=actions[i].reset().fadeIn(.24).play()
 }
 play(5);active.stopFading()
 const mats=await Promise.all(gltf.parser.json.extensions.KHR_materials_variants.variants.map((_,i)=>gltf.parser.getDependency('material',gltf.parser.json.materials.findIndex(m=>m.name==='Jersey '+_.name))))
 const extras=await Promise.all(['Binding','Straps'].map(async name=>[model.getObjectByName(name),await Promise.all(gltf.parser.json.extensions.KHR_materials_variants.variants.map(v=>gltf.parser.getDependency('material',gltf.parser.json.materials.findIndex(m=>m.name===name+' '+v.name))))]))
 function color(i){model.getObjectByName('Cocktail').material=mats[i];for(const [obj,ms] of extras)obj.material=ms[i]}
 function draw(){orbit.update();renderer.render(scene,camera)}
 window.pose=(i,t,yaw=.15,y=.89,h=1.99,m=0)=>{
   manual=true;document.body.classList.add('clean');resize();paused=true;mixer.stopAllAction();active=actions[i].reset().play();active.time=active.getClip().duration*t;mixer.update(0);color(m);view(yaw,y,h);draw()
 }
 let choice=5,speed=1,close=true,dirty=true,manual=false
 const buttons=[...document.querySelectorAll('#clips button')],swatches=[...document.querySelectorAll('.swatches button')]
 const line=$('#line'),time=$('#time')
 function select(group,i){group.forEach((btn,j)=>btn.setAttribute('aria-pressed',i===j))}
 function playback(stop){
   paused=stop;$('#toggle').textContent=stop?'▶':'Ⅱ'
   $('#toggle').setAttribute('aria-label',stop?'播放':'暂停')
 }
 function compose(){
   if(close)view(0,1.346,Math.max(1.11,.65/camera.aspect))
   else view(-.16,choice===2?.955:.9,Math.max(choice===2?2.24:2.035,(choice===2?1.61:1.04)/camera.aspect))
   dirty=true
 }
 function switchClip(i){
   const reframe=choice===2||i===2;choice=i
   if(i!==0 && i!==5 && close){close=false;$('#focus').textContent='近景';compose()}
   if(i===actions.indexOf(active)){active.reset().stopFading().play()}
   else play(i)
   select(buttons,i);playback(false);if(reframe&&!close)compose()
 }
 buttons.forEach((b,i)=>b.onclick=()=>switchClip(i))
 swatches.forEach((b,i)=>b.onclick=()=>{color(i);select(swatches,i);$('output').value=b.getAttribute('aria-label');dirty=true})
 $('#toggle').onclick=()=>playback(!paused)
 $('#focus').onclick=()=>{close=!close;$('#focus').textContent=close?'全身':'近景';compose()}
 $('#spin').onclick=()=>{orbit.autoRotate=!orbit.autoRotate;$('#spin').textContent=orbit.autoRotate?'停转':'环绕'}
 $('#reset').onclick=()=>{close=false;orbit.autoRotate=false;$('#spin').textContent='环绕';$('#focus').textContent='近景';compose()}
 $('#rate').onclick=()=>{speed=({1:1.5,1.5:.5,.5:.75,.75:1})[speed];$('#rate').textContent=speed+'×'}
 line.oninput=()=>{
   playback(true);mixer.stopAllAction();active.reset().play()
   active.time=Math.min(.999999,+line.value/1000)*active.getClip().duration;mixer.update(0);dirty=true
 }
 window.addEventListener('keydown',e=>{
   if(e.code==='Space'&&!e.target.closest('button')){e.preventDefault();playback(!paused)}
   if(/^[1-6]$/.test(e.key))switchClip(+e.key-1)
 })
 orbit.addEventListener('change',()=>{dirty=true})
 window.addEventListener('resize',compose)
 compose();$('#loading').remove()
 function frame(){
   requestAnimationFrame(frame)
   let dt=clock.getDelta()
   if(manual)return
   if(!paused)mixer.update(Math.min(dt,.1)*speed)
   if(dirty||!paused||orbit.autoRotate){
     draw();dirty=false
     let duration=active.getClip().duration
     line.value=active.time/duration*1000
     time.textContent=active.time.toFixed(2)+' / '+duration.toFixed(2)+'s'
   }
 }
 frame();window.ready=true
},e=>console.error(e))
