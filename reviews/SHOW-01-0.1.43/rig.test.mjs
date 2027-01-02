import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { BabylonRenderer } from '../src/babylon-renderer.js';
import { dressCue, poseDress } from '../v2/beibei-dance.js';
import { stageDressToss } from '../v2/dress-toss.js';
import { SceneAssets } from '../src/scene-assets.js';

async function loadCast(memberIds=false) {
  const context=vm.createContext({console,setTimeout,clearTimeout,setInterval,clearInterval,
    performance,URL,TextEncoder,TextDecoder,AbortController,fetch,atob,btoa});
  for(const file of ['vendor/babylon-8.0.0.js','vendor/babylon-loaders-8.0.0.js'])
    vm.runInContext(await readFile(file,'utf8'),context,{filename:file});
  const B=context.BABYLON, engine=new B.NullEngine(), scene=new B.Scene(engine);
  scene.useRightHandedSystem=true;
  B.SceneLoader.OnPluginActivatedObservable.add(loader=>{loader.skipMaterials=true;});
  const manifest=JSON.parse(await readFile('assets/scene.json'));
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
