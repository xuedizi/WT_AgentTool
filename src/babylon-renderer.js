import {motionFrame, PoseMixer, repairCostume, danceCycle} from './character-motion.js';
import {createMaterials,createWorld,geometryMeshes} from './babylon-world.js';
import {createAvatar} from './babylon-avatar.js';
import {Geometry} from './geometry.js';
import {drawDoors,roomSurfaceOffset} from './world.js';
import {SceneAssets,readAssetManifest,loadCharacterContainer} from './scene-assets.js';
import {loadGLTFLoader} from './engine-loader.js';
import {RocketboxRig} from './rocketbox-rig.js';
import {roomLighting} from './environment-style.js';
import {createHallEffects} from './changle-hall.js';
import {choiceFraming} from './scene-layout.js';
const venueAssetKey = 'scene:venue'; // Character IDs cannot contain a colon.
// Keep a minimum horizontal span in portrait and a vertical floor on wide screens.
export function presentationFov(aspect, choiceView = 0, visibleFraction = 1, framing = choiceFraming(aspect, visibleFraction)) {
  const visibleAspect = aspect * visibleFraction;
  const rowHalfWidth = framing.halfWidth / framing.distance;
  const introWidth = Math.max(.5, framing.introWidth ?? 0);
  const halfWidth = introWidth + (rowHalfWidth - introWidth) * choiceView;
  return Math.max(.67 + .35 * choiceView, 2 * Math.atan(halfWidth / visibleAspect));
}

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
 constructor(canvas,{B,quality,manifest,layout,onStatus=()=>{},onVenueProgress,onCharacterFailures}){
  this.onCharacterFailures=onCharacterFailures;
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
   this.material=createMaterials(B,scene);
   // A returning guest can render the authored hall without building the street or backup room.
   this.outsideOnly = !!layout?.hall && quality.mobile;
   if (!this.outsideOnly) this.world=createWorld(B,scene,this.material,layout?.hall ? undefined : layout);
   if(!quality.mobile){
    this.shadow=new B.ShadowGenerator(1024,this.key);this.shadow.usePercentageCloserFiltering=true;this.shadow.bias=.003;this.shadow.normalBias=.005;this.shadow.setDarkness(.22);
    for(const mesh of [...this.world.normal,...this.world.photo])if(!['glass','light'].includes(mesh.material?.metadata?.surface))updateShadowCasters(this.shadow,mesh,true);
   }
   this.assets=new SceneAssets({
    load: async (def, signal) => {
     await loadGLTFLoader();
     if(this.disposed) throw Error('场景已销毁');
     const load = url => {
      const slash=url.lastIndexOf('/');
      const start = progress => B.SceneLoader.LoadAssetContainerAsync(url.slice(0,slash+1),url.slice(slash+1),scene,progress);
      return def === (manifest ?? this.manifest).venue ? start(onVenueProgress) : loadCharacterContainer(start, signal);
     };
     if(def.delivery) {
      try { return await load(def.delivery); }
      catch (error) {
       if(this.disposed || signal.aborted) throw error;
       onStatus('优化模型不可用，正在加载原版');
      }
     }
     return load(def.url);
    },
    onError:(key,error)=>onStatus(`模型 ${key} 加载失败：${error.message}`)
   });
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
    this.world?.setEnabled(false);this.onStatus('Babylon.js · 已加载场景模型');
   }
  }catch(error){if(!this.disposed)this.onStatus(`场景资产清单不可用，使用程序化场景：${error.message}`);}
 }
 resize(width,height){this.engine.setSize(width,height);}
 reportCharacterFailures() {
  if (!this.onCharacterFailures || this.disposed) return;
  const failed = new Set(), retrying = new Set();
  for (const item of this.people.values()) {
   if (item.offstage && item.id !== 'waiter') continue;
   if (item.failed) failed.add(item.asset);
   if (item.retrying) retrying.add(item.asset);
  }
  this.onCharacterFailures([...failed], retrying);
 }
 retryCharacter(key) {
  if (this.disposed) return;
  const items = [...this.people.values()].filter(item => item.asset === key && item.failed);
  if (!items.length) return;
  const request = this.assets.retry(key, items[0].definition);
  for (const item of items) {
   item.failed = false;
   item.retrying = true;
   item.loading = this.replaceAvatar(item, request);
  }
  this.reportCharacterFailures();
  return Promise.all(items.map(item => item.loading));
 }
 async replaceAvatar(item, request) {
  item.request = request;
  const container = await request;
  if (this.disposed || this.people.get(item.id) !== item || item.request !== request) return;
  const retrying = item.retrying;
  item.retrying = false;
  if (!container) {
   item.failed = true;
   item.standin?.root.setEnabled(!item.offstage);
   this.reportCharacterFailures();
   return;
  }
  const definition = item.definition;
  let entries, model;
  try {
   entries = container.instantiateModelsToScene(name => item.id + ':' + name, false, {doNotInstantiate:true});
   model = new this.B.TransformNode(item.id + ':model', this.scene);
   model.parent = item.anchor;
   model.scaling.setAll(definition.scale ?? 1);
   model.rotation.y = definition.rotation ?? 0;
   for (const node of entries.rootNodes) node.parent = model;
   if(/\/Girl0[23]\.glb$/.test(definition.url)) repairCostume(model,definition.url);
   const rig = definition.rig === 'rocketbox' ? new RocketboxRig(this.B, model, entries) : null;
   updateShadowCasters(this.shadow, model, true);
   updateShadowCasters(this.shadow, item.standin?.root, false);
   item.standin?.root.setEnabled(false);
   Object.assign(item, {entries, model, rig, mixer:new PoseMixer(this.B,model,entries,rig)});
  } catch (error) {
   updateShadowCasters(this.shadow, model, false);
   disposeCharacterModel(entries, model);
   item.failed = true;
   item.standin?.root.setEnabled(!item.offstage);
   this.onStatus('人物 ' + item.asset + ' 无法实例化：' + error.message);
  }
  if (retrying || item.failed) this.reportCharacterFailures();
 }
 syncPeople(frame){
  const B=this.B,visible=new Set();
  const venueFloor=this.venueRoot && (!this.hallEffects || frame.hall);
  for(let p of frame.backstage ? frame.people.concat(frame.backstage) : frame.people){
   let item=this.people.get(p.id);
   const def=this.manifest.characters?.[p.asset] ?? (p.id === 'waiter' ? null : this.manifest.characters?.[p.female?'companion':'guest']);
   if (!item && (p.retainOnly || (p.offstage && !def))) continue;
   visible.add(p.id);
   if(!item){
    const standin=p.id==='waiter' ? null : createAvatar(B,this.scene,p.id,this.material,p.color,p.female),anchor=new B.TransformNode(`${p.id}:anchor`,this.scene);
    item={id:p.id,asset:p.asset,standin,anchor};this.people.set(p.id,item);updateShadowCasters(this.shadow,standin?.root,true);
   }
   if (def && !item.loading) {
    item.standin?.root.setEnabled(false);
    item.definition = def;
    item.loading = this.replaceAvatar(item, this.assets.get(item.asset, def));
   }
   // Keep both roots invisible during loading. The same instances walk onstage.
   if (!!item.offstage !== !!p.offstage) {
    item.offstage = !!p.offstage;
    item.anchor.setEnabled(!item.offstage);
    item.standin?.root.setEnabled(!item.offstage && (!def || !!item.failed || !!item.retrying));
    if (item.failed || item.retrying) this.reportCharacterFailures();
   }
   if (item.offstage) { item.motion = null; continue; }
   p=motionFrame(item.motion ??= {},p,frame.time);
   item.standin?.pose(p,frame.time);item.anchor.position.set(...p.position);item.anchor.rotation.y=-Math.atan2(Math.sin(p.angle),Math.cos(p.angle));
   const surface = venueFloor ? 0 : roomSurfaceOffset(p.position) + .001;
   if(item.rig){item.rig.pose(p,frame.time);item.model.position.y+=surface;}
   else if(item.entries){
    item.model.position.y = surface;
    this.playClip(item, p, frame.time);
   }
   item.mixer?.pose(p,frame.time,surface);
  }
  for (const [id, item] of this.people) {
   if (visible.has(id)) continue;
   updateShadowCasters(this.shadow, item.standin?.root, false);
   if (item.model) updateShadowCasters(this.shadow, item.model, false);
   disposeCharacterModel(item.entries, item.model);
   item.anchor.dispose();
   item.standin?.dispose();
   this.people.delete(id);
   if (item.failed || item.retrying) this.reportCharacterFailures();
  }
  // Instances share container materials; retire containers only after their last person leaves.
  this.assets.retain(new Set([venueAssetKey,...[...this.people.values()].map(item=>item.asset)]));
 }
 playClip(item, person, time) {
  const base = person.walking ? 'walk' : person.seated ? 'sit' : person.active ? 'talk' : 'idle';
  // Paired arms are solved together. Start from the neutral clip so
  // solo arm sweeps and the long performance root motion cannot collide.
  const action = person.choreo?.duet ? 'idle' : person.action ?? base;
  const timed = person.walkPhase != null || person.backStep != null || ((action === 'dance' || person.bow != null) && Number.isFinite(person.actionTime));
  if (item.state !== action || item.baseState !== base || item.timed !== timed) {
   const groups = item.entries.animationGroups;
   const findClip = key => {
    const name = item.definition.animations?.[key] ?? key;
    return groups.find(group => group.name === name || group.name === item.id + ':' + name);
   };
   // The solo talk clips include individual waves. Keep arms at rest in the group bow.
   const requested = person.bow == null ? findClip(action) : findClip('idle') ?? findClip(action);
   const group = requested ?? findClip(base) ?? findClip('idle') ??
    groups.find(group => group.name.toLowerCase().endsWith(':idle'));
   for (const existing of groups) existing.stop();
   group?.start(true);
   item.timed = timed;
   item.timedClip = timed ? requested : null;
   // Sample the production rigs before applying secondary motion and prop IK.
   item.sampledClip = item.mixer?.hips ? group : item.timedClip;
   item.spine = person.bow == null ? null : requested?.targetedAnimations.find(
     track => track.target.name === item.id + ':Spine')?.target;
   item.sampledClip?.pause();
   item.state = action;
   item.baseState = base;
  }
  const group = item.sampledClip;
  if (group) {
   const fps = group.targetedAnimations[0]?.animation.framePerSecond;
   const length = group.to - group.from;
   if (person.walkPhase != null) group.goToFrame(group.from + person.walkPhase * length);
   else if (person.backStep != null) group.goToFrame(group.to - person.backStep * length);
   else if (item.mixer?.authoredDance && action === 'dance' && !person.choreo?.duet && fps > 0 && length > 0) {
    group.goToFrame(group.from + ((person.actionTime ?? time) * fps) % length);
   } else if (item.mixer?.hips && person.choreo) {
    const beats = item.mixer.shortRig ? 4 : 16;
    group.goToFrame(group.from + danceCycle(person.choreo.beat, beats) * length);
   } else if (item.mixer?.hips && person.walking) {
    // The short rigs start mid-stride, Beibei starts at heel strike.
    const step = person.motion.cycle + (item.mixer.shortRig ? .75 : 0);
    group.goToFrame(group.from + (step % 1) * length);
   } else if (fps > 0 && length > 0) {
    const elapsed = timed ? person.actionTime : time + person.motion.offset;
    group.goToFrame(group.from + (elapsed * fps) % length);
   }
   // Bend the torso over the planted feet without tilting the model root.
   if (item.spine) item.spine.rotationQuaternion = this.B.Quaternion.FromEulerAngles(person.bow, 0, 0);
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
  if(!active && !this.world) {
   this.world=createWorld(this.B,this.scene,this.material,undefined,{outsideOnly:this.outsideOnly});
   this.coveLevel=undefined;
  }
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
   if(active)this.world?.setEnabled(false);
   for(const m of this.dynamic)m.setEnabled(!active);
  }
  this.camera.position.set(...frame.eye);this.camera.setTarget(new this.B.Vector3(...frame.target));this.camera.fov=frame.photoMode?.8:1.08;
  if(frame.taxi?.wide)this.camera.fov+=frame.taxi.wide*Math.max(0,1-this.engine.getAspectRatio(this.camera))*1.1;
  if(frame.presentationSeat){
   // Leave room for the full row even in the narrow mobile viewport.
   const aspect=this.engine.getAspectRatio(this.camera);
   const seatedFov = Math.max(.72, 2 * Math.atan(.435 / (aspect * (frame.visibleFraction ?? 1))));
   this.camera.fov = frame.exitView ? .92 : frame.toastView || frame.pairView
     ? seatedFov
     : presentationFov(aspect,frame.choiceView,frame.visibleFraction,frame.choiceFraming);
   if (frame.guideView) {
    const guideFov = Math.max(1.06, 2 * Math.atan(.56 / (aspect * (frame.visibleFraction ?? 1))));
    this.camera.fov += (guideFov - this.camera.fov) * frame.guideView;
   }
  }
  if(frame.hall&&frame.viewable)this.camera.fov+=Math.max(0,1.38-this.engine.getAspectRatio(this.camera))*.42;
  const light=roomLighting({stage:frame.stage,theme:frame.theme,studio:this.studio});this.fill.intensity=light.fill;this.key.intensity=light.key;this.accent.intensity=light.screen;
  this.accent.diffuse=this.B.Color3.FromHexString(light.accent);
  if(this.coveLevel!==light.cove){this.coveLevel=light.cove;this.world?.setLightLevel?.(light.cove);}
  this.scene.shadowsEnabled=frame.quality.shadows;
  if(active)this.hallEffects?.(frame,this);
  if(!active)this.world.setPhoto(frame.photoMode);
  // Only rebuild the small door geometry when its pose changes.
  const doorKey=`${frame.door.toFixed(3)}:${frame.frontDoor.toFixed(3)}:${frame.photoMode}`;
  if(this.doorKey!==doorKey){this.doorKey=doorKey;for(const m of this.dynamic)m.dispose();const g=new Geometry();drawDoors(g,frame.door,frame.frontDoor);this.dynamic=geometryMeshes(this.B,this.scene,g.data,this.material,'doors');for(const m of this.dynamic)m.setEnabled(!active);}
  this.syncPeople(frame);this.syncTable(frame.table);for(const m of this.tableMeshes)m.setEnabled(!frame.hall);this.scene.render();return !this.gl?.isContextLost();
 }
 destroy(){if(this.disposed)return;this.disposed=true;try{this.assets?.destroy();for(const item of this.people.values()){disposeCharacterModel(item.entries,item.model);item.anchor.dispose();item.standin?.dispose();}this.people.clear();this.venueEntries?.dispose();this.scene?.dispose();}finally{this.engine?.dispose();}}
}
