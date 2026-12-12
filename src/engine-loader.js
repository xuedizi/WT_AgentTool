// Fixed versions; production should serve these files from the same origin.
export const ENGINE_VERSION='8.0.0';
const pendingScripts = new Map();
const failedDownloads = new Map();
export function loadScript(url) {
  if (pendingScripts.has(url)) return pendingScripts.get(url);
  // Browsers retain failed preloads for the lifetime of the document.
  const failures = failedDownloads.get(url) || 0;
  const source = failures ? url + (url.includes('?') ? '&' : '?') + 'retry=' + failures : url;
  const pending = new Promise((resolve, reject) => {
    // Removing a script tag cannot cancel its eventual execution. Time out the download
    // while it is still a preload, then attach exactly one executable script.
    const preload = document.createElement('link');
    Object.assign(preload, { rel: 'preload', as: 'script', href: source, crossOrigin: 'anonymous' });
    let downloading = true;
    function finishDownload() {
      downloading = false;
      clearTimeout(timer);
      preload.onload = preload.onerror = null;
    }
    function fail(message) {
      failedDownloads.set(url, failures + 1);
      finishDownload();
      preload.remove();
      reject(new Error(message));
    }
    const timer = setTimeout(() => fail('脚本加载超时'), 20000);
    preload.onerror = () => fail('脚本加载失败');
    preload.onload = () => {
      if (!downloading) return;
      finishDownload();
      const script = document.createElement('script');
      Object.assign(script, { src: source, async: true, crossOrigin: 'anonymous' });
      script.onerror = () => { script.remove(); fail('脚本加载失败'); };
      script.onload = () => { failedDownloads.delete(url); preload.remove(); script.onload = script.onerror = null; resolve(); };
      document.head.append(script);
    };
    document.head.append(preload);
  }).finally(() => pendingScripts.delete(url));
  pendingScripts.set(url, pending);
  return pending;
}
let pendingEngine, pendingGLTF;

export function loadBabylon(options) {
  if (options) return fetchEngine(options);
  return pendingEngine ??= fetchEngine().finally(() => { pendingEngine = null; });
}

async function fetchEngine({loadScript:load=loadScript,namespace=()=>globalThis.BABYLON}={}){
 if(namespace()?.Engine&&namespace()?.Scene)return namespace();
 for(const url of [`./vendor/babylon-${ENGINE_VERSION}.js`,`https://cdn.jsdelivr.net/npm/babylonjs@${ENGINE_VERSION}/babylon.js`]){
  try{await load(url);if(namespace()?.Engine&&namespace()?.Scene)return namespace();}catch{/* The caller exposes fallback status. */}
 }
 throw new Error('3D 引擎暂时无法加载，已尝试本地与固定版本 CDN');
}
export function loadGLTFLoader() {
  return pendingGLTF ??= fetchGLTF().finally(() => { pendingGLTF = null; });
}

async function fetchGLTF(){
 if(globalThis.BABYLON?.SceneLoader?.IsPluginForExtensionAvailable('.glb'))return;
 for(const url of [`./vendor/babylon-loaders-${ENGINE_VERSION}.js`,`https://cdn.jsdelivr.net/npm/babylonjs-loaders@${ENGINE_VERSION}/babylonjs.loaders.min.js`]){
  try{await loadScript(url);if(globalThis.BABYLON?.SceneLoader?.IsPluginForExtensionAvailable('.glb'))return;}catch{}
 }
 throw new Error('GLB 加载组件暂不可用');
}
