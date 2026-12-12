import { validateLayout } from './scene-layout.js';
const need=(ok,message)=>{if(!ok)throw new Error(message);};
function definition(d, id){
 const requireField = (ok, message) => need(ok, `${id} (${d?.url ?? '缺少 url'}): ${message}`);
 requireField(d&&typeof d==='object'&&typeof d.url==='string'&&/^\.\/assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.glb$/.test(d.url),'模型必须为 assets 内的同域 GLB 文件');
 requireField(d.scale===undefined||(Number.isFinite(d.scale)&&d.scale>0&&d.scale<=100),'模型比例必须大于 0 且不超过 100');
 requireField(d.rotation===undefined||Number.isFinite(d.rotation),'模型朝向无效');
 requireField(d.position===undefined||(Array.isArray(d.position)&&d.position.length===3&&d.position.every(Number.isFinite)),'模型位置无效');
 requireField(d.rig===undefined||d.rig==='rocketbox','角色骨架类型无效');
 if(d.animations !== undefined){
  requireField(d.animations && typeof d.animations==='object' && !Array.isArray(d.animations),'动画映射无效');
  for(const [action,clip] of Object.entries(d.animations)){
   requireField(['idle','walk','sit','talk','dance','selectSong','carry','shake','look','reveal'].includes(action)
    && typeof clip==='string' && clip.trim().length>0 && clip.length<=100,`动画映射无效：${action} → ${JSON.stringify(clip)}`);
  }
 }
 return d;
}
export function validateAssets(value){
 need(value?.version===1,'资产清单版本不支持');if(value.venue)definition(value.venue,'venue');
 if(value.layout !== undefined)validateLayout(value.layout);
 need(value.previews===undefined||(value.previews&&typeof value.previews==='object'&&!Array.isArray(value.previews)),'草稿清单无效');
 for(const [key,d] of Object.entries(value.previews||{})){need(/^[a-zA-Z0-9_-]{1,64}$/.test(key),'草稿角色标识无效');definition(d,key);}
 need(value.characters===undefined||(value.characters&&typeof value.characters==='object'&&!Array.isArray(value.characters)),'角色清单无效');
 for(const [key,d]of Object.entries(value.characters||{})){need(/^[a-zA-Z0-9_-]{1,64}$/.test(key),'角色标识无效');definition(d,key);}
 return value;
}
// One loaded container can instantiate multiple characters; disposal owns pending loads too.
export class SceneAssets{
 constructor({load,onError=()=>{}}){this.load=load;this.onError=onError;this.pending=new Map();this.containers=new Set();this.loaded=new Map();this.disposed=false;}
 get(key,definition){
  if(this.disposed)return Promise.resolve(null);
  if(!this.pending.has(key)){
   let promise;promise=(async()=>{
    try{const container=await this.load(definition);if(this.disposed||this.pending.get(key)!==promise){container.dispose();return null;}this.containers.add(container);this.loaded.set(key,container);return container;}
    catch(error){if(!this.disposed&&this.pending.get(key)===promise)this.onError(key,error);return null;}
   })();
   this.pending.set(key,promise);
  }
  return this.pending.get(key);
 }
 retain(keys){
  for(const key of this.pending.keys())if(!keys.has(key)){
   this.pending.delete(key);const container=this.loaded.get(key);
   if(container){container.dispose();this.loaded.delete(key);this.containers.delete(container);}
  }
 }
 destroy(){this.disposed=true;for(const container of this.containers)container.dispose();this.containers.clear();this.loaded.clear();this.pending.clear();}
}
// Use AbortController instead of AbortSignal.timeout for older mobile WebViews.
export async function readAssetManifest({fetch:request=globalThis.fetch,timeoutMs=10000}={}){
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),timeoutMs);
 try{const response=await request('./assets/scene.json',{signal:abort.signal});if(!response.ok)throw Error(`HTTP ${response.status}`);return validateAssets(await response.json());}
 finally{clearTimeout(timer);}
}
