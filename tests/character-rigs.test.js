import {parseGLB} from '../scripts/glb-tools.mjs';
import {activeCompanionIds} from '../src/companion-profiles.js';
import {aiGirls} from '../src/aigirl.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { BabylonRenderer } from '../src/babylon-renderer.js';
import { duetPose, poseDuet } from '../v2/duet-motion.js';
import { dressCue, poseDress } from '../v2/beibei-dance.js';
import { stageDressToss } from '../v2/dress-toss.js';
import { armJoints } from '../v2/toast-motion.js';
import { SceneAssets } from '../src/scene-assets.js';

import {readRuntimeManifest} from '../scripts/public-assets.mjs';
const manifest = await readRuntimeManifest('.');
const publicCopy = Boolean(manifest.standins?.length);

async function loadCast(memberIds=false) {
  const context=vm.createContext({console,setTimeout,clearTimeout,setInterval,clearInterval,
    performance,URL,TextEncoder,TextDecoder,AbortController,fetch,atob,btoa});
  for(const file of ['vendor/babylon-8.0.0.js','vendor/babylon-loaders-8.0.0.js'])
    vm.runInContext(await readFile(file,'utf8'),context,{filename:file});
  const B=context.BABYLON, engine=new B.NullEngine(), scene=new B.Scene(engine);
  scene.useRightHandedSystem=true;
  B.SceneLoader.OnPluginActivatedObservable.add(loader=>{loader.skipMaterials=true;});
  const mat=new B.StandardMaterial('mat',scene);
  const assets=new SceneAssets({
    load:async d=>B.SceneLoader.LoadAssetContainerAsync('',new Uint8Array(await readFile(d.url)),scene,undefined,'.glb')
  });
  const renderer=Object.assign(Object.create(BabylonRenderer.prototype),{
    B,engine,scene,manifest,assets,people:new Map(),material:()=>mat,venueRoot:{}
  });
  const cast=Object.keys(manifest.characters).map(id=>({
    id:memberIds && ['suit','casual','street'].includes(id) ? 'member-'+id : id,asset:id,position:[0,0,0],angle:0,color:'#ababab'}));
  const draw=(time,getPose)=>renderer.syncPeople({
    time,hall:true,people:cast.map(actor=>({...actor,...getPose(actor.id)}))
  });
  draw(0,()=>({}));
  const items=[...renderer.people.values()];
  await Promise.all(items.map(item=>item.loading));
  return {renderer,items,draw};
}

test('贝贝原吊带裙分侧滑落后保留分体内衣，材质未就绪保持原装，回座及重播恢复原网格',async t=>{
  const {renderer}=await loadCast();
  t.after(()=>renderer.destroy());
  const item=renderer.people.get('beibei');
  const parts=['Cocktail','Binding','Straps'].map(name=>
    item.model.getChildMeshes().find(mesh=>mesh.name==='beibei:'+name));
  const keys=['position','normal','matricesIndices','matricesWeights'];
  const buffers=()=>parts.map(mesh=>keys.map(key=>Array.from(mesh.getVerticesData(key))));
  const original=buffers();
  const indices=parts[0].subMeshes[0].indexCount;
  const person={id:'beibei',asset:'beibei',action:'dance',position:[2,.1,-1],angle:1.31};
  function sample(time) {
    person.actionTime=time;
    person.choreo={style:3,beat:time*4*Math.PI};
    person.dressMotion=dressCue({phase:'dance',danceElapsedMs:time*1000,bpm:120});
    renderer.syncPeople({people:[person],hall:true,time});
    poseDress(renderer.B,item,person);
  }
  sample(0);
  const {pieces}=item.costume;
  assert.ok(pieces.every(m=>!m.isEnabled()));
  pieces[0].isReady=()=>false;
  item.costume.ready=false;
  sample(22);
  assert.ok(parts.every(m=>m.isEnabled()));
  assert.deepEqual(buffers(),original);
  // NullEngine does not compile the PBR shaders. Simulate readiness after the delayed frame.
  for (const piece of pieces) piece.isReady=()=>true;
  sample(7);
  assert.ok(pieces.every(m=>m.isEnabled()));
  const shoulder=side=>{
    const p=parts[2].getVerticesData('position');
    let top=0;
    for(let i=0;i<p.length;i+=3) if(p[i]*side>0) top=Math.max(top,p[i+1]);
    return top;
  };
  assert.ok(shoulder(1)<1.23 && shoulder(-1)>1.4);
  sample(12);
  assert.ok(shoulder(-1)<1.23);
  const mid=buffers();
  for (let i=0;i<3;i++) assert.notDeepEqual(mid[i][0],original[i][0]);
  sample(18.8);
  assert.ok(shoulder(1)<1 && shoulder(-1)<1);
  sample(19.5);
  assert.ok(parts[0].subMeshes[0].indexCount<indices);
  sample(22);
  assert.ok(parts.every(m=>!m.isEnabled()));
  assert.ok(pieces.every(m=>m.isEnabled()));
  const find=name=>pieces.find(mesh=>mesh.name==='beibei:'+name);
  const bra=find('Bra'), briefs=find('Briefs'), waist=find('Waist');
  assert.ok(bra && briefs && waist);
  assert.equal(bra.material,briefs.material);
  assert.equal(bra.material.alpha,1);
  assert.ok(bra.material.albedoTexture);
  for (const mesh of [bra,briefs])
    assert.equal(mesh.getVerticesData('uv').length,mesh.getTotalVertices()*2);
  assert.equal(waist.material,item.model.getChildMeshes().find(m=>m.name==='beibei:Skin').material);
  const bounds=mesh=>mesh.getBoundingInfo().boundingBox;
  assert.ok(bounds(bra).minimum.y-bounds(briefs).maximum.y>.13);
  assert.ok(bounds(waist).maximum.y>=bounds(bra).minimum.y);
  assert.ok(bounds(waist).minimum.y<=bounds(briefs).maximum.y);
  sample(12);
  assert.deepEqual(buffers(),mid);
  poseDress(renderer.B,item,undefined);
  assert.deepEqual(buffers(),original);
  assert.equal(parts[0].subMeshes[0].indexCount,indices);
  assert.ok(parts.every(m=>m.isEnabled()));
  assert.ok(pieces.every(m=>!m.isEnabled()));
});

test('原裙离手后在空中翻转，落到三种顾客模型的肩上，跳回舞段或撤场不会残留',async t=>{
  const {renderer}=await loadCast(true);
  t.after(()=>renderer.destroy());
  const item=renderer.people.get('beibei');
  const {B}=renderer;
  const dancer={id:'beibei',asset:'beibei',action:'dance',position:[0,0,1.96],angle:1};
  const people=[dancer,...['suit','casual','street'].map((asset,i)=>({
    id:'member-'+asset,asset,seated:true,position:[-5,.23,10-i*4],angle:-Math.PI/2
  }))];
  const sample=(time,owner)=>{
    dancer.actionTime=time;
    dancer.choreo={style:3,beat:time*4*Math.PI};
    const cue=dancer.dressMotion=dressCue({phase:'dance',danceElapsedMs:time*1000,bpm:120});
    if (owner) {
      cue.ownerId=owner.id;
      cue.toss=stageDressToss(dancer.position,owner,cue.fall);
    }
    renderer.syncPeople({people,hall:true,time});
    poseDress(B,item,dancer,renderer.people);
  };
  sample(0);
  const {pieces,cloth,bones,joints}=item.costume;
  for (const piece of pieces) piece.isReady=()=>true;
  const neckline=()=>{
    const hip=bones[joints[0]];
    const matrix=hip.getAbsoluteInverseBindMatrix().multiply(hip.getTransformNode().computeWorldMatrix(true));
    return B.Vector3.TransformCoordinates(B.Vector3.FromArray(cloth[2].live.position),matrix);
  };
  for (const guest of people.slice(1)) {
    sample(20.88,guest);
    assert.ok(neckline().y>2.65);
    sample(22,guest);
    const shoulder=renderer.people.get(guest.id).rig.nodes.get('Bip01 L UpperArm').node;
    assert.ok(B.Vector3.Distance(neckline(),shoulder.computeWorldMatrix(true).getTranslation())<.24);
    assert.ok(cloth.every(part=>part.mesh.isEnabled()));
    const landed=neckline();
    sample(29,guest);
    assert.ok(B.Vector3.Distance(neckline(),landed)<.06);
  }
  sample(0);
  assert.ok(cloth.every(part=>!part.mesh.alwaysSelectAsActiveMesh && part.mesh.isEnabled()));
  assert.ok(pieces.every(mesh=>!mesh.isEnabled()));
});

test('已安装的场景 GLB 按步幅接地，切换动作不跳回绑定姿势，舞蹈循环无累积偏转',async t=>{
  const {renderer,items,draw}=await loadCast();
  t.after(()=>renderer.destroy());
  assert.equal(items.length,publicCopy ? 8 : 15);
  for(const item of items) assert.ok(item.mixer?.feet.every(Boolean),item.id);
  const shoes=renderer.people.get('iris').model.getChildMeshes().find(m=>m.getTotalVertices()===37338);
  assert.equal(shoes.getTotalIndices(),164988-96*3);
  const skirt=renderer.people.get('coco').model.getChildMeshes().find(m=>m.getTotalVertices()===41377);
  assert.ok(skirt.getTotalIndices()<164979 && skirt.getTotalIndices()>160000);
  const samples=items.map(()=>[]);
  for(let i=0;i<=30;i++){
    const time=i/60;
    draw(time,id=>({walking:true,position:[0,0,time*(id==='beibei'?.748:1.12)]}));
    items.forEach(({id,mixer},k)=>{
      const [left,right]=mixer.feet.map(n=>n.computeWorldMatrix(true).getTranslation());
      assert.ok(Math.abs(Math.min(left.y,right.y)-mixer.ankleHeight)<.001,id);
      samples[k].push(left.z);
    });
  }
  samples.forEach((z,k)=>assert.ok(Math.max(...z)-Math.min(...z)<.025,items[k].id));
  const pose=()=>items.flatMap(item=>item.mixer.channels.map(c=>c.node[c.path].clone()));
  const samePose=before=>{
    pose().forEach((v,i)=>v.asArray().forEach((n,j)=>assert.ok(Math.abs(n-before[i].asArray()[j])<1e-5)));
  };
  const midStep=pose();
  draw(.52,()=>({}));
  samePose(midStep);
  draw(.58,()=>({}));
  const stopping=pose();
  draw(.6,()=>({seated:true}));
  samePose(stopping);
  const dance=beat=>({action:'dance',choreo:{beat,style:1,lean:.2}});
  const jointNames=items.flatMap(item=>item.mixer.channels.map(c=>c.node.name));
  let last;
  for(let i=0;i<=123;i++){
    draw(10+i/30,()=>dance(i*Math.PI*4/30));
    const current=pose();
    current.forEach((q,j)=>{
      assert.ok(q.asArray().every(Number.isFinite));
      if(last && q.w!=null) assert.ok(Math.abs(renderer.B.Quaternion.Dot(q,last[j]))>.98,
        jointNames[j]+' frame '+i);
    });
    last=current;
  }
  draw(20,()=>dance(0));
  const start=pose();
  for(let i=0;i<5;i++) draw(20,()=>dance(0));
  samePose(start);
});

test('已安装角色的双人舞交替抬手、搭肩与打开身位，转身时膝盖错位，缺少舞伴时不求解',async t=>{
  const {renderer,draw}=await loadCast(true);
  t.after(()=>renderer.destroy());
  const {B,people}=renderer;
  const position=node=>node.computeWorldMatrix(true).getTranslation();
  const distance=(a,b)=>B.Vector3.Distance(position(a),position(b));
  const knees=m=>m.rig ? ['Bip01 L Calf','Bip01 R Calf'] : m.shortRig ? ['LShin','RShin'] : ['LeftLeg','RightLeg'];
  const companions=activeCompanionIds.filter(id=>manifest.characters[id]);
  assert.equal(companions.length,publicCopy ? 4 : 11);
  for(const asset of ['suit','casual','street']) for(const [style,id] of companions.entries()){
    const guestId='member-'+asset;
    const lead=people.get(guestId), follow=people.get(id);
    let touches=0,raised=0,open=0;
    for(let ms=3400;ms<11500;ms+=180) {
      const pair=duetPose([0,0,1.96],{bpm:112,danceElapsedMs:ms,danceAt:0,returnAt:14000},aiGirls[id]?.styleId ?? style);
      const cast=[{...pair.guest,id:guestId,action:'dance'},{...pair.companion,id,action:'dance'}];
      draw(ms/1000,key=>cast.find(p=>p.id===key) ?? {offstage:true});
      const arm=armJoints(follow,cast[1],-1);
      const old=arm[2].rotationQuaternion.clone();
      poseDuet(B,people,[cast[1]]);
      assert.ok(arm[2].rotationQuaternion.equals(old));
      poseDuet(B,people,cast);
      const shoulder=armJoints(lead,cast[0],1)[0];
      const {duet,groove}=pair.companion.choreo;
      if(duet.embrace===1){
        touches++;
        assert.ok(distance(arm[2],shoulder)<.143,asset+' / '+id+' shoulder');
      }
      if(groove.lift===1) {
        raised++;
        assert.ok(position(arm[2]).y>position(arm[0]).y+.12,asset+' / '+id+' raised hand');
      }
      if(duet.open===1){
        open++;
        assert.ok(distance(arm[2],shoulder)>.3,asset+' / '+id+' release');
      }
      for(const l of knees(lead.mixer))for(const r of knees(follow.mixer))
        assert.ok(distance(lead.mixer.bones.get(l),follow.mixer.bones.get(r))>.12,asset+' / '+id+' knees');
    }
    assert.ok(touches && raised && open);
  }
});

test('抬手转向和松手连贯，强拍换重心，动作不会固定在同一个舞架上',async t=>{
  const {renderer,draw}=await loadCast(true);
  t.after(()=>renderer.destroy());
  const prev=new Map();
  const heights=[];
  for(let i=0;i<600;i++){
    const pair=duetPose([0,0,1.96],{danceElapsedMs:i*1000/30,bpm:120,danceAt:0,returnAt:20000},1);
    const cast=[{...pair.guest,id:'member-street',action:'dance'},{...pair.companion,id:'iris',action:'dance'}];
    draw(i/30,key=>cast.find(p=>p.id===key) ?? {offstage:true});
    poseDuet(renderer.B,renderer.people,cast);
    for(const person of cast) {
      const item=renderer.people.get(person.id);
      for(const sign of [1,-1]) for(const bone of armJoints(item,person,sign).slice(0,3)){
        const rot=bone.rotationQuaternion;
        if(prev.has(bone)) assert.ok(Math.abs(renderer.B.Quaternion.Dot(prev.get(bone),rot))>.94,bone.name+' frame '+i);
        prev.set(bone,rot.clone());
      }
      if(person.id==='iris' && i>=200 && i<224)
        heights.push(item.mixer.hips.computeWorldMatrix(true).getTranslation().y);
    }
  }
  assert.ok(Math.max(...heights)-Math.min(...heights)>.018);
});

test('少爷托盘、落箱、取酒、开瓶和摆桌时双脚接地，手跟随道具',async t=>{
  const {sceneFrame}=await import('../v2/scene-frame.js');
  const {poseWaiter}=await import('../v2/table-service.js');
  const {changleLayout}=await import('../src/scene-layout.js');
  const {welcomeTable}=await import('../src/lounge-program.js');
  const {renderer}=await loadCast(true);
  t.after(()=>renderer.destroy());
  const {Vector3}=renderer.B;
  const self={memberId:'a',avatarId:'suit',slot:1,journey:'seated'};
  const snap={self,members:[self],table:welcomeTable(0),
    beerCases:[{slot:1,startsAt:16150,placedAt:24150,openedAt:27200,servedAt:31400,endsAt:39650}]};
  const frame=ms=>sceneFrame(snap,ms,null,undefined,changleLayout);
  renderer.syncPeople(frame(0));
  const item=renderer.people.get('waiter');
  await item.loading;
  const pos=n=>n.computeWorldMatrix(true).getTranslation();
  const group=id=>new renderer.B.TransformNode(id,renderer.scene);
  for(const ms of [4200,5800,6150,6700,7000,7200,19500,22900,23500,24150,25400,26800,27800,28180,28500,29400,29920,30200,31000,31400]){
    const shot=frame(ms), person=shot.people.find(p=>p.id==='waiter');
    renderer.syncPeople(shot);
    poseWaiter(renderer.B,item,person,shot,group);
    if(!person.walking)
      for(const foot of item.mixer.feet) assert.ok(Math.abs(pos(foot).y-item.mixer.ankleHeight)<.025,ms+' feet');
    for(const side of [-1,1]){
      const finger=pos(armJoints(item,person,side)[3]);
      const box=person.box, a=box?.angle ?? shot.trayAngle;
      const relative=finger.subtract(Vector3.FromArray(box?.position ?? shot.tray));
      const lateral=side*(relative.x*Math.cos(a)+relative.z*Math.sin(a));
      if(ms<=24150){
        assert.ok(Math.abs(lateral-(box ? .219 : .306))<.045,ms+' grip '+lateral);
        assert.ok(Math.abs(relative.y-(box ? .082 : .02))<.055,ms+' height '+relative.y);
      } else if (ms<27800) assert.ok(relative.y>.24,ms+' hands above beer');
      else {
        const object=side<0 ? box.bottle : box.opener;
        if(!object) continue;
        const contact=Vector3.FromArray(object.position);
        if (side<0) contact.y+=.151;
        assert.ok(Vector3.Distance(finger,contact)<(side<0 ? .055 : .11),ms+' grip '+side);
      }
    }
  }
});

test('静态佳丽的肩部网格连续，入座、行走和抬臂时衣摆不被手臂拉伸', {skip:publicCopy && '公开副本不含受邀模型'}, async t => {
  const {renderer, draw} = await loadCast();
  t.after(()=>renderer.destroy());
  const surfaces = [];
  for (const id of ['mila','qingtian','xiaotang','ruoxi','ningning']) {
    const item = renderer.people.get(id);
    const {json} = parseGLB(await readFile(item.definition.url));
    for (const primitive of json.meshes[0].primitives) {
      const label = json.materials[primitive.material].name;
      if (label !== 'Shoulders' && label !== 'Skirt') continue;
      const mesh = item.model.getChildMeshes().find(m=>
        m.getTotalIndices() === json.accessors[primitive.indices].count &&
        m.getTotalVertices() === json.accessors[primitive.attributes.POSITION].count);
      assert.ok(mesh?.skeleton, id+' '+label);
      const rest = mesh.getVerticesData('position'), indices = mesh.getIndices();
      const edges = new Map();
      for (let i=0; i<indices.length; i++) {
        const a = indices[i], b = indices[i%3===2 ? i-2 : i+1];
        const key = Math.min(a,b)*rest.length+Math.max(a,b);
        if (edges.has(key)) edges.get(key).count++;
        else edges.set(key,{a:3*a,b:3*b,count:1});
      }
      const check = [];
      for (const {a,b,count} of edges.values()) {
        if (label==='Shoulders') {
          // Check the shared armhole and collar, above the overlapping elbow.
          const y=(rest[a+1]+rest[b+1])/2;
          if (y<1.20) continue;
          assert.equal(count,2,id+' 肩部断边');
        } else {
          // The underside is lined with a fan, separate from the outer seams.
          if (Math.hypot(rest[a],rest[a+2])<.01 || Math.hypot(rest[b],rest[b+2])<.01) continue;
        }
        check.push([a,b]);
      }
      assert.ok(check.length>1000);
      surfaces.push({id,label,mesh,check});
    }
  }
  assert.equal(surfaces.length,9);
  let time=0;
  for (const pose of ['idle','sit','walk','dance']) {
    for (let frame=0; frame<=24; frame++) {
      time+=1/30;
      draw(time,()=>({action:pose,actionTime:time,seated:pose==='sit',walking:pose==='walk',
        ...(pose==='dance' && {choreo:{style:1,beat:frame*Math.PI/3}})}));
      for (const {id,label,mesh,check} of surfaces) {
        mesh.skeleton.prepare(true);
        const xyz=mesh.getPositionData(true);
        let longest=0;
        for (const [a,b] of check) {
          const dx=xyz[a]-xyz[b],dy=xyz[a+1]-xyz[b+1],dz=xyz[a+2]-xyz[b+2];
          longest=Math.max(longest,dx*dx+dy*dy+dz*dz);
        }
        assert.ok(Math.sqrt(longest)<.09, [id,label,pose,frame,Math.sqrt(longest)].join(' '));
      }
    }
  }
});
