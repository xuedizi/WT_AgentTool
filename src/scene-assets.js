import { validateLayout } from './scene-layout.js';
const need=(ok,message)=>{if(!ok)throw new Error(message);};
function definition(d, id){
 const requireField = (ok, message) => need(ok, `${id} (${d?.url ?? '缺少 url'}): ${message}`);
 requireField(d&&typeof d==='object'&&typeof d.url==='string'&&/^\.\/assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.glb$/.test(d.url),'模型必须为 assets 内的同域 GLB 文件');
 if(d.delivery!==undefined){
  const base=d.url.slice(0,-4)+'-v';
  requireField(typeof d.delivery==='string'&&d.delivery.startsWith(base)&&/^[a-f0-9]{20}\.glb$/.test(d.delivery.slice(base.length)),'无效的模型分发地址');
 }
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
export class SceneAssets {
  constructor({ load, onError = () => {} }) {
    this.load = load;
    this.onError = onError;
    this.requests = new Map();
    this.disposed = false;
  }

  get containers() {
    return new Set([...this.requests.values()].map(entry => entry.container).filter(Boolean));
  }

  get(key, definition) {
    if (this.disposed) return Promise.resolve(null);
    const existing = this.requests.get(key);
    if (existing) return existing.promise;
    const request = {controller:new AbortController()};
    this.requests.set(key, request);
    request.promise = this.loadContainer(key, definition, request);
    return request.promise;
  }

  async loadContainer(key, definition, request) {
    try {
      const container = await this.load(definition, request.controller.signal);
      if (this.requests.get(key) !== request) {
        container.dispose();
        return null;
      }
      request.container = container;
      return container;
    } catch (error) {
      if (this.requests.get(key) === request) {
        request.failed = true;
        this.onError(key, error);
      }
      return null;
    }
  }

  retry(key, definition) {
    // Do not evict a good container when just one of its instances failed.
    if (this.requests.get(key)?.failed) {
      this.requests.delete(key);
      return this.get(key, { ...definition, url: definition.url + '?retry=' + Date.now() });
    }
    return this.get(key, definition);
  }

  retain(keys) {
    for (const [key, request] of this.requests) {
      if (keys.has(key)) continue;
      this.requests.delete(key);
      request.controller.abort();
      request.container?.dispose();
    }
  }

  destroy() {
    this.disposed = true;
    this.retain(new Set());
  }
}
// Use AbortController instead of AbortSignal.timeout for older mobile WebViews.
export async function readAssetManifest({fetch:request=globalThis.fetch,timeoutMs=10000}={}){
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),timeoutMs);
 try{const response=await request('./assets/scene.json',{signal:abort.signal});if(!response.ok)throw Error(`HTTP ${response.status}`);return validateAssets(await response.json());}
 finally{clearTimeout(timer);}
}


// Babylon may complete a timed-out import later. Never attach or cache that container.
export function loadCharacterContainer(start, signal, idleMs = 25000) {
  return new Promise((resolve, reject) => {
    let bytes = 0, timer, done = false;
    const finish = () => {
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    };
    const fail = error => {
      if (done) return;
      finish();
      reject(error);
    };
    const cancel = () => fail(Error('角色已离场'));
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail(Error('角色模型加载超时')), idleMs);
    };
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel);
    reset();
    try {
      start(event => {
        if (done || !(event.loaded > bytes)) return;
        bytes = event.loaded;
        reset();
      }).then(container => {
        if (done) return container.dispose();
        finish();
        resolve(container);
      }, fail);
    } catch (error) {
      fail(error);
    }
  });
}
