// Render repeatable camera views with the same frame, meshes and renderer as the room.
import { createRequire } from 'node:module';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const url = new URL('/camera-fixture', process.env.KTV_SMOKE_URL || 'http://127.0.0.1:4173/');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw Error('Use a local server.');
const destination = process.argv[2];
if (!destination) throw Error('Pass an output directory for the six contact sheets.');
await mkdir(destination, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  await page.route(url.href, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><canvas></canvas>' })
  );
  await page.goto(url.href);
  await page.evaluate(async () => {
    const { loadBabylon, loadGLTFLoader } = await import('/src/engine-loader.js');
    const { BabylonRenderer } = await import('/src/babylon-renderer.js');
    const { createProps } = await import('/v2/scene-props.js');
    const { sceneFrame: frameForLayout } = await import('/v2/scene-frame.js');
    const { resolveLayout } = await import('/src/scene-layout.js');
    const { readAssetManifest } = await import('/src/scene-assets.js');
    const manifest = await readAssetManifest();
    const layout = resolveLayout(manifest);
    const sceneFrame = (snapshot, t, view = '我的座位') => frameForLayout(snapshot, t, null, undefined, layout, view);
    const B = await loadBabylon();
    await loadGLTFLoader();
    const canvas = document.querySelector('canvas');
    const renderer = new BabylonRenderer(canvas, { B, manifest, layout, quality: { mobile: true } });
    const props = createProps(renderer, layout);
    let frame;
    renderer.scene.onBeforeRenderObservable.add(() => props(frame));
    await renderer.manifestReady;


    const self={memberId:'guest',journey:'seated',slot:1,companionId:'beibei',chosenAt:0,avatarId:'casual'};
    const base={roomId:'camera-review',members:[self],self};
    const blank={...self,companionId:null};
    const presentation={id:'intro',startsAt:0,candidates:['luna','iris','coco','beibei'],lines:[{companionId:'beibei',startsAt:4000,endsAt:14000}],ownerId:'guest'};

    const show={id:'show',segments:[{companionId:'beibei',startsAt:0,danceAt:2400,endsAt:28000,bpm:120,title:'月色摇摆'}]};
    renderer.resize(720,640);
    let prev;
    window.snap=async i=>{
      const time=i/24;
      const shot=time<9.5?'intro':time<11.5?'sofa':time<13?'dice':'dance';
      const t=time-({intro:0,sofa:9.5,dice:11.5,dance:13})[shot];
      if(shot==='intro'){
        frame=sceneFrame({...base,members:[blank],self:blank,presentation},4001+t*1000);
        if(t>3.2){
          const p=frame.people.find(person=>person.id==='beibei').position;
          frame.eye=[-2.90,1.55,p[2]-.16];frame.target=[p[0],1.245,p[2]];
          frame.photoMode=true;
        }
      }else if(shot==='dance'){
        frame=sceneFrame({...base,show},2401+t*1000);
        const p=frame.people.find(person=>person.id==='beibei').position;
        frame.eye=[Math.sin(t*.7)*1.06,p[1]+1.12,p[2]+2.56];frame.target=[p[0]*.36,p[1]+.88,p[2]];
        frame.photoMode=true;
      }else{
        frame=sceneFrame({...base,...(shot==='dice'?{dice:{bot:'beibei',phase:'rolling',deadline:66000}}:{})},6000+t*1000);
        frame.eye=[-3.10,1.46,8.66];frame.target=[-4.85,1.02,9.76];frame.photoMode=true;
      }
      if(shot!==prev){
        renderer.render(frame);
        await Promise.all([...renderer.people.values()].map(p=>p.loading));
        for(let j=0;j<6;j++){renderer.render(frame);await new Promise(r=>setTimeout(r,110))}
        prev=shot;
      }
      if (shot!=='dance') for(const item of renderer.people.values()){
        const clip=item.entries?.animationGroups.find(a=>a.isStarted);
        if(clip){clip.pause();clip.goToFrame(clip.from+(t*clip.targetedAnimations[0].animation.framePerSecond)%(clip.to-clip.from))}
      }
      renderer.render(frame);
      return canvas.toDataURL('image/jpeg',.96).split(',')[1];
    }
  });
  for(let i=0;i<504;i++){
    const data=await page.evaluate(i=>window.snap(i),i);
    await writeFile(join(destination,String(i).padStart(4,'0')+'.jpg'),Buffer.from(data,'base64'));
    if(i%48===0)console.log(i)
  }
}finally{await browser.close()}
