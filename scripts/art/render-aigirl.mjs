// Render portraits and optional full-body review frames from the runtime models.
import {chromium} from '../../changle-weiyang/源码/node_modules/playwright-core/index.mjs';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {handleRequest} from '../server-handler.mjs';
import {join} from 'node:path';
const ids=JSON.parse(await readFile('art-sources/aigirl.json')).map(p=>p.id);
// Portraits are generated after importing the seven models.
const {validateAssets}=await import('../../src/scene-assets.js');
const manifest=validateAssets(JSON.parse(await readFile('assets/scene.json')));
const server=createServer((req,res)=>{
  if(req.url!=='/')return handleRequest(req,res,undefined,manifest);
  res.setHeader('Content-Type','text/html');
  res.end('<link rel="icon" href="data:,"><style>body{margin:0}</style><canvas></canvas><script src="/vendor/babylon-8.0.0.js"></script><script src="/vendor/babylon-loaders-8.0.0.js"></script>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try {
  browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage();
  page.on('pageerror',console.error);
  page.on('console',m=>{if(m.type()==='error')console.error(m.text())});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(async ids=>{
    const {BabylonRenderer}=await import('/src/babylon-renderer.js');
    const {SceneAssets,readAssetManifest}=await import('/src/scene-assets.js');
    const B=window.BABYLON,canvas=document.querySelector('canvas');
    const engine=new B.Engine(canvas,true,{preserveDrawingBuffer:true});
    const scene=new B.Scene(engine);
    scene.useRightHandedSystem=true;
    scene.clearColor=new B.Color4(.125,.09,.15,1);
    const camera=new B.FreeCamera('review',new B.Vector3(0,1,5),scene);
    camera.minZ=.01;
    new B.HemisphericLight('fill',new B.Vector3(0,1,.5),scene).intensity=1.1;
    new B.DirectionalLight('key',new B.Vector3(-.35,-.5,-1),scene).intensity=1.7;
    new B.DirectionalLight('rim',new B.Vector3(.8,-.2,1),scene).intensity=1.4;
    const mat=new B.StandardMaterial('fallback',scene);
    const renderer=Object.assign(Object.create(BabylonRenderer.prototype),{
      B,engine,scene,manifest:await readAssetManifest(),people:new Map(),venueRoot:{},material:()=>mat,
      assets:new SceneAssets({load:d=>B.SceneLoader.LoadAssetContainerAsync('',d.url,scene),onError:(id,e)=>console.error(id,e.message)})
    });
    const people=ids.map((id,i)=>({id,asset:id,color:'#ffffff',position:[(i-3)*.94,0,0]}));
    await renderer.preparePhoto({people,time:0});
    for(const p of people)if(!renderer.people.get(p.id)?.model)throw Error(p.id);
    window.review=(pose,time,id,detail)=>{
      const portrait=!!id;
      if (detail) engine.setSize(1500,520);
      else engine.setSize(portrait?256:1750,portrait?256:500);
      const y=detail?.height ?? (portrait?1.49:.87);
      camera.position.set(0,y,portrait?2:12);
      const halfHeight=detail ? .56 : (portrait ? .245 : .955);
      camera.fov=2*Math.atan(halfHeight/camera.position.z);
      camera.setTarget(new B.Vector3(0,y,0));
      const frame=people.map((p,i)=>({...p,...(portrait&&{offstage:p.id!==id,position:[0,0,0]}),
        ...(detail&&{offstage:i>=5,angle:detail.angle,position:[(i-2)*.65,0,0]}),
        action:pose,actionTime:time,seated:pose==='sit',active:pose==='talk',walking:pose==='walk',
        ...(pose==='dance'&&{choreo:{style:1,beat:time*4*Math.PI}})}));
      renderer.syncPeople({people:frame,time});
      scene.render();
      return canvas.toDataURL().split(',')[1];
    };
  },ids);
  for (const id of ids) {
    const value=await page.evaluate(id=>window.review('idle',0,id),id);
    await writeFile('assets/portraits/'+id+'.png',Buffer.from(value,'base64'));
  }
  if(process.argv[2]) for (const [pose,t] of [['idle',1],['sit',2],['talk',3],['dance',4.5],['dance',5.25],['walk',6]]) {
    const value=await page.evaluate(([pose,t])=>window.review(pose,t),[pose,t]);
    await writeFile(join(process.argv[2],pose+t+'.png'),Buffer.from(value,'base64'));
  }
  // Compare the five fitted scans at the same distance and angle across imports.
  if (process.argv[2]) for (const [name,pose,time,angle,height] of [
    ['front','idle',1,0,1.12], ['side','idle',1,1.3,1.12], ['back','idle',1,Math.PI,1.12],
    ['seated','sit',2,-1.1,.85], ['raised','dance',5.25,.35,1.1], ['stride','walk',6,-.65,1.13]
  ]) {
    const data=await page.evaluate(([pose,time,detail])=>window.review(pose,time,null,detail),
      [pose,time,{angle,height}]);
    await writeFile(join(process.argv[2],'fit-'+name+'.png'),Buffer.from(data,'base64'));
  }
} finally {
  await browser?.close();
  server.close();
}
