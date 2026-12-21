import {createMaterials,createWorld,geometryMeshes} from './babylon-world.js';
import {createAvatar} from './babylon-avatar.js';
import {Geometry} from './geometry.js';
import {drawDoors,roomSurfaceOffset} from './world.js';
import {SceneAssets,readAssetManifest} from './scene-assets.js';
import {loadGLTFLoader} from './engine-loader.js';
import {RocketboxRig} from './rocketbox-rig.js';
import {roomLighting} from './environment-style.js';
import {createHallEffects} from './changle-hall.js';
const venueAssetKey = 'scene:venue'; // Character IDs cannot contain a colon.
export function updateShadowCasters(shadow,root,enabled){
 if(!shadow||!root)return;
 const meshes=[root,...(root.getChildMeshes?.()||[])].filter(mesh=>typeof mesh.getTotalVertices==='function'&&mesh.getTotalVertices()>0);
 for(const mesh of meshes)if(enabled)shadow.addShadowCaster(mesh,false);else shadow.removeShadowCaster(mesh,false);
}
export function disposeCharacterModel(entries,model){
 const managers=new Set();
 for(const root of [model,...(entries?.rootNodes||[])])if(root)for(const mesh of [root,...(root.getChildMeshes?.()||[])])if(mesh.morphTargetManager)managers.add(mesh.morphTargetManager);
 try{entries?.dispose();model?.dispose();}finally{for(const manager of managers)manager.dispose();}
}
export class BabylonRenderer{
 constructor(canvas,{B,quality,manifest,layout,onStatus=()=>{}}){
  this.B=B;this.canvas=canvas;this.quality=quality;this.onStatus=onStatus;this.people=new Map();this.disposed=false;this.tableKey='';this.tableMeshes=[];this.dynamic=[];
  try{
   const options={antialias:true,stencil:true,preserveDrawingBuffer:true,powerPreference:quality.mobile?'default':'high-performance'};
   // Acquire WebGL first: Babylon registers an engine before its canvas constructor can reject it.
   this.gl=canvas.getContext('webgl2',options)||canvas.getContext('webgl',options)||canvas.getContext('experimental-webgl',options);
   if(!this.gl)throw new Error('浏览器无法创建 WebGL 上下文');
   this.engine=new B.Engine(this.gl,true,{...options,doNotHandleContextLost:true},false);
   const scene=this.scene=new B.Scene(this.engine);scene.useRightHandedSystem=true;scene.clearColor=new B.Color4(.025,.021,.03,1);
   scene.fogMode=B.Scene.FOGMODE_EXP2;scene.fogDensity=.012;scene.fogColor=new B.Color3(.045,.035,.06);
   scene.imageProcessingConfiguration.toneMappingEnabled=true;scene.imageProcessingConfiguration.toneMappingType=B.ImageProcessingConfiguration.TONEMAPPING_ACES;scene.imageProcessingConfiguration.exposure=1.3;scene.imageProcessingConfiguration.contrast=1.1;
   this.camera=new B.FreeCamera('first-person',new B.Vector3(0,0,0),scene);this.camera.minZ=.1;this.camera.maxZ=100;scene.activeCamera=this.camera;
   this.fill=new B.HemisphericLight('soft-fill',new B.Vector3(0,1,0),scene);this.fill.intensity=.7;this.fill.groundColor=new B.Color3(.22,.18,.2);
   this.key=new B.SpotLight('room-key',new B.Vector3(0,3.86,.4),new B.Vector3(0,-1,.05),2.4,1.5,scene);this.key.diffuse=new B.Color3(1,.85,.70);this.key.intensity=32;this.key.range=12;
   this.lobby=new B.PointLight('lobby',new B.Vector3(0,-.3,11),scene);this.lobby.diffuse=new B.Color3(1,.8,.61);this.lobby.intensity=24;this.lobby.range=15;
   this.accent=new B.PointLight('screen-fill',new B.Vector3(0,2,-2.8),scene);this.accent.diffuse=new B.Color3(.5,.56,1);this.accent.intensity=6;this.accent.range=8;
   // An authored local environment: no hidden remote HDR dependency.
   const faces=[];for(let face=0;face<6;face++){const data=new Uint8Array(16*16*4);for(let i=0;i<256;i++){const k=face===2?1:face===3?.16:.45;data.set([Math.round(190*k),Math.round(155*k),Math.round(130*k),255],i*4);}faces.push(data);}
   const environment=new B.RawCubeTexture(scene,faces,16,B.Engine.TEXTUREFORMAT_RGBA,B.Engine.TEXTURETYPE_UNSIGNED_BYTE,true,false,B.Texture.TRILINEAR_SAMPLINGMODE);environment.gammaSpace=false;scene.environmentTexture=environment;scene.environmentIntensity=.5;
   this.material=createMaterials(B,scene);this.world=createWorld(B,scene,this.material,layout?.hall ? undefined : layout);
   if(!quality.mobile){
    this.shadow=new B.ShadowGenerator(1024,this.key);this.shadow.usePercentageCloserFiltering=true;this.shadow.bias=.003;this.shadow.normalBias=.005;this.shadow.setDarkness(.22);
    for(const mesh of [...this.world.normal,...this.world.photo])if(!['glass','light'].includes(mesh.material?.metadata?.surface))updateShadowCasters(this.shadow,mesh,true);
   }
   this.assets=new SceneAssets({load:async def=>{await loadGLTFLoader();if(this.disposed)throw Error('场景已销毁');const slash=def.url.lastIndexOf('/');return B.SceneLoader.LoadAssetContainerAsync(def.url.slice(0,slash+1),def.url.slice(slash+1),scene);},onError:(key,error)=>onStatus(`模型 ${key} 加载失败，使用替身：${error.message}`)});
   this.manifest={version:1,characters:{}};this.manifestReady=this.loadManifest(manifest);
  }catch(error){this.scene?.dispose();this.engine?.dispose();throw error;}
 }
 async loadManifest(provided){
  try{
   const manifest=provided??await readAssetManifest();if(this.disposed)return;this.manifest=manifest;
   if(manifest.venue){const container=await this.assets.get(venueAssetKey,manifest.venue);if(!container||this.disposed)return;
    if(manifest.venue.preset==='changle-weiyang'){
     // Use the imported instances directly so shared GLB meshes batch together.
     const root=new this.B.TransformNode('changle-weiyang',this.scene);
     root.setEnabled(false);
     container.addAllToScene();
     for(const node of container.rootNodes)node.parent=root;
     for(const mesh of root.getChildMeshes()){
      mesh.computeWorldMatrix(true);
      mesh.isPickable=false;
     }
     this.hallEffects=createHallEffects(this.B,this.scene,root);
     this.venueRoot=root;
     this.onStatus('今夜有约 · 天字演艺厅');
     return;
    }
    const entries=container.instantiateModelsToScene(name=>`venue-${name}`,false,{doNotInstantiate:true});this.venueEntries=entries;
    const root=this.venueRoot=new this.B.TransformNode('loaded-venue',this.scene);for(const node of entries.rootNodes)node.parent=root;
    root.scaling.setAll(manifest.venue.scale??1);root.rotation.y=manifest.venue.rotation??0;root.position.set(...(manifest.venue.position||[0,0,0]));
    for(const mesh of root.getChildMeshes())mesh.receiveShadows=true;
    this.world.setEnabled(false);this.onStatus('Babylon.js · 已加载场景模型');
   }
  }catch(error){if(!this.disposed)this.onStatus(`场景资产清单不可用，使用程序化场景：${error.message}`);}
 }
 resize(width,height){this.engine.setSize(width,height);}
 async replaceAvatar(item,definition){
  const container=await this.assets.get(item.asset,definition);if(!container||this.disposed||this.people.get(item.id)!==item)return;
  let entries,model;
  try{
   entries=container.instantiateModelsToScene(name=>`${item.id}:${name}`,false,{doNotInstantiate:true});
   model=new this.B.TransformNode(`${item.id}:model`,this.scene);model.parent=item.anchor;model.scaling.setAll(definition.scale??1);model.rotation.y=definition.rotation??0;
   for(const node of entries.rootNodes)node.parent=model;
   const rig=definition.rig==='rocketbox'?new RocketboxRig(this.B,model,entries):null;
   item.entries=entries;item.model=model;item.definition=definition;item.rig=rig;item.standin.root.setEnabled(false);
   updateShadowCasters(this.shadow,item.standin.root,false);updateShadowCasters(this.shadow,model,true);
  }catch(error){disposeCharacterModel(entries,model);this.onStatus(`人物 ${item.asset} 无法实例化，使用替身：${error.message}`);}
 }
 syncPeople(frame){
  const B=this.B,visible=new Set();
  const venueFloor=this.venueRoot && (!this.hallEffects || frame.hall);
  for(const p of frame.people){
   visible.add(p.id);let item=this.people.get(p.id);
   if(!item){
    const standin=createAvatar(B,this.scene,p.id,this.material,p.color,p.female),anchor=new B.TransformNode(`${p.id}:anchor`,this.scene);
    item={id:p.id,asset:p.asset,standin,anchor};this.people.set(p.id,item);updateShadowCasters(this.shadow,standin.root,true);
   }
   const def=this.manifest.characters?.[p.asset]||this.manifest.characters?.[p.female?'companion':'guest'];
   if(def&&!item.requested){item.requested=true;item.loading=this.replaceAvatar(item,def);}
   item.standin.pose(p,frame.time);item.anchor.position.set(...p.position);item.anchor.rotation.y=-(p.angle||0);
   if(item.rig){item.rig.pose(p,frame.time);if(!venueFloor)item.model.position.y+=roomSurfaceOffset(p.position)+.001;}
   else if(item.entries){
    item.model.position.y = venueFloor ? 0 : roomSurfaceOffset(p.position) + .001;
    this.playClip(item, p);
   }
  }
  for(const [id,item]of this.people)if(!visible.has(id)){updateShadowCasters(this.shadow,item.standin.root,false);if(item.model)updateShadowCasters(this.shadow,item.model,false);disposeCharacterModel(item.entries,item.model);item.anchor.dispose();item.standin.dispose();this.people.delete(id);}
  // Instances share container materials; retire containers only after their last person leaves.
  this.assets.retain(new Set([venueAssetKey,...[...this.people.values()].map(item=>item.asset)]));
 }
 playClip(item, person) {
  const base = person.walking ? 'walk' : person.seated ? 'sit' : person.active ? 'talk' : 'idle';
  const action = person.action ?? base;
  if (item.state !== action || item.baseState !== base) {
   const groups = item.entries.animationGroups;
   const findClip = key => {
    const name = item.definition.animations?.[key] ?? key;
    return groups.find(group => group.name === name || group.name === item.id + ':' + name);
   };
   const requested = findClip(action);
   const group = requested ?? findClip(base) ?? findClip('idle') ??
    groups.find(group => group.name.toLowerCase().endsWith(':idle'));
   for (const existing of groups) existing.stop();
   group?.start(true);
   item.timedClip = action === 'dance' && requested && Number.isFinite(person.actionTime) ? requested : null;
   item.timedClip?.pause();
   item.state = action;
   item.baseState = base;
  }
  const group = item.timedClip;
  if (group) {
   const fps = group.targetedAnimations[0]?.animation.framePerSecond;
   const length = group.to - group.from;
   if (fps > 0 && length > 0) group.goToFrame(group.from + (person.actionTime * fps) % length);
  }
 }
 async preparePhoto(frame){
  await this.manifestReady;if(this.disposed)return;
  this.syncPeople(frame);await Promise.all([...this.people.values()].map(item=>item.loading));
  if(this.disposed)return;
  if(this.scene.whenReadyAsync){
   let timer;
   try{await Promise.race([this.scene.whenReadyAsync(true),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('环境材质仍在加载，请稍后重试合影')),10000);})]);}
   finally{clearTimeout(timer);}
  }
 }
 syncTable(table){
  const key=JSON.stringify(table);if(this.tableKey===key)return;this.tableKey=key;for(const m of this.tableMeshes)m.dispose();const g=new Geometry();
  g.cylinder(1.35,.87,.9,.09,.08,'#c2a170',16);
  if(table.fruit){g.cylinder(-.65,.86,.6,.38,.045,'#c3a877',24);for(let i=0;i<7;i++)g.orb(-.65+Math.cos(i*2.4)*.21,.95,.6+Math.sin(i*2.4)*.2,.085,.08,.075,i%2?'#b5746c':'#c9b775');}
  for(const [i,kind]of ['juice','tea','water'].entries())if(table[kind])g.cylinder(.1+i*.4,.96,.75,.09,.28,kind==='juice'?'#b59561':'#99a8b2',16);
  this.tableMeshes=geometryMeshes(this.B,this.scene,g.data,this.material,'table');
 }
 render(frame){
  if(this.disposed||this.gl?.isContextLost())return false;
  const active=!!this.venueRoot&&(!this.hallEffects||frame.hall);
  if(this.venueActive!==active){
   this.venueActive=active;
   this.venueRoot?.setEnabled(active);
   if(!active){
    this.key.diffuse.set(1,.85,.70);this.key.position.set(0,3.86,.4);this.accent.position.set(0,2,-2.8);
    this.lobby.position.set(0,-.3,11);this.lobby.intensity=24;
   }
   const hall=active && !!this.hallEffects;
   this.scene.fogDensity=hall ? .005 : .012;
   this.scene.imageProcessingConfiguration.toneMappingEnabled=!hall;
   this.scene.imageProcessingConfiguration.exposure=hall ? 1 : 1.3;
   this.scene.imageProcessingConfiguration.contrast=hall ? 1 : 1.1;
   if(active)this.world.setEnabled(false);
   for(const m of this.dynamic)m.setEnabled(!active);
  }
  this.camera.position.set(...frame.eye);this.camera.setTarget(new this.B.Vector3(...frame.target));this.camera.fov=frame.photoMode?.8:1.08;
  if(frame.presentationSeat){
   // Leave room for the full row even in the narrow mobile viewport.
   const aspect=this.engine.getAspectRatio(this.camera);
   this.camera.fov=Math.max(.67,2*Math.atan(.5/aspect));
  }
  if(frame.hall&&frame.viewable)this.camera.fov+=Math.max(0,1.38-this.engine.getAspectRatio(this.camera))*.42;
  const light=roomLighting({stage:frame.stage,theme:frame.theme,studio:this.studio});this.fill.intensity=light.fill;this.key.intensity=light.key;this.accent.intensity=light.screen;
  this.accent.diffuse=this.B.Color3.FromHexString(light.accent);
  if(this.coveLevel!==light.cove){this.coveLevel=light.cove;this.world.setLightLevel?.(light.cove);}
  this.scene.shadowsEnabled=frame.quality.shadows;
  if(active)this.hallEffects?.(frame,this);
  if(!active)this.world.setPhoto(frame.photoMode);
  // Only rebuild the small door geometry when its pose changes.
  const doorKey=`${frame.door.toFixed(3)}:${frame.frontDoor.toFixed(3)}:${frame.photoMode}`;
  if(this.doorKey!==doorKey){this.doorKey=doorKey;for(const m of this.dynamic)m.dispose();const g=new Geometry();drawDoors(g,frame.door,frame.frontDoor);this.dynamic=geometryMeshes(this.B,this.scene,g.data,this.material,'doors');for(const m of this.dynamic)m.setEnabled(!active);}
  this.syncPeople(frame);this.syncTable(frame.table);for(const m of this.tableMeshes)m.setEnabled(!frame.hall);this.scene.render();return !this.gl?.isContextLost();
 }
 destroy(){if(this.disposed)return;this.disposed=true;try{this.assets?.destroy();for(const item of this.people.values()){disposeCharacterModel(item.entries,item.model);item.anchor.dispose();item.standin.dispose();}this.people.clear();this.venueEntries?.dispose();this.scene?.dispose();}finally{this.engine?.dispose();}}
}
