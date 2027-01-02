// The CDN and same-origin copies must be the same pinned build.
export const ENGINE_VERSION='8.0.0';
const engine = [`./vendor/babylon-${ENGINE_VERSION}.js`, `https://cdn.jsdelivr.net/npm/babylonjs@${ENGINE_VERSION}/babylon.js`];
const loader = [`./vendor/babylon-loaders-${ENGINE_VERSION}.js`, `https://cdn.jsdelivr.net/npm/babylonjs-loaders@${ENGINE_VERSION}/babylonjs.loaders.min.js`];
const integrity = new Map([
  [engine[1], 'sha384-5+GQdZVwANqNpIvODsADTro3OQ4q5p8LZlD30dGMXnKis3wC5rY9yQDKj2NmKJRa'],
  [loader[1], 'sha384-b9zl02kti8vyxM7jz32JEszTE9aEwFycXbHWM+kIcm5qcv3MTa0+WeVxX+ywpRNA']
]);

function preferCDN() {
  return globalThis.location?.protocol === 'https:' &&
    !!document.createElement('link').relList?.supports?.('preload') &&
    'integrity' in document.createElement('script');
}
function sources(pair, remoteFirst = preferCDN()) {
  return remoteFirst ? [pair[1], pair[0]] : pair;
}
let loaderHint;
export function warmLoader() {
  if (loaderHint || globalThis.BABYLON?.SceneLoader?.IsPluginForExtensionAvailable('.glb')) return;
  const [href] = sources(loader);
  loaderHint = document.createElement('link');
  Object.assign(loaderHint, {rel:'preload', as:'script', crossOrigin:'anonymous', href});
  if (integrity.has(href)) loaderHint.integrity = integrity.get(href);
  document.head.append(loaderHint);
}
const pendingScripts = new Map();
const failedDownloads = new Map();
export function loadScript(url, {timeoutMs} = {}) {
  if (pendingScripts.has(url)) return pendingScripts.get(url);
  // Browsers retain failed preloads for the lifetime of the document.
  const failures = failedDownloads.get(url) || 0;
  const source = failures ? url + (url.includes('?') ? '&' : '?') + 'retry=' + failures : url;
  const pending = new Promise((resolve, reject) => {
    // Removing a script tag cannot cancel its eventual execution. Time out the download
    // while it is still a preload, then attach exactly one executable script.
    const preload = document.createElement('link');
    Object.assign(preload, { rel: 'preload', as: 'script', href: source, crossOrigin: 'anonymous' });
    const digest = integrity.get(url);
    if (digest) preload.integrity = digest;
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
    let timer;
    preload.onerror = () => fail('脚本加载失败');
    function execute() {
      if (!downloading) return;
      finishDownload();
      const script = document.createElement('script');
      Object.assign(script, { src: source, async: true, crossOrigin: 'anonymous' });
      if (digest) script.integrity = digest;
      script.onerror = () => { script.remove(); fail('脚本加载失败'); };
      script.onload = () => { failedDownloads.delete(url); preload.remove(); script.onload = script.onerror = null; resolve(); };
      document.head.append(script);
    }
    // Some mobile engines ignore preload links entirely. Let the script's
    // native load/error events settle before allowing another executable.
    if (!preload.relList?.supports?.('preload')) {
      execute();
      return;
    }
    timer = setTimeout(() => fail('脚本加载超时'), timeoutMs ?? (digest && preferCDN() ? 3500 : 20000));
    preload.onload = execute;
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

async function fetchEngine({loadScript:load=loadScript,namespace=()=>globalThis.BABYLON,remoteFirst=preferCDN()}={}){
 if(namespace()?.Engine&&namespace()?.Scene)return namespace();
 for(const url of sources(engine,remoteFirst)){
  try{await load(url);if(namespace()?.Engine&&namespace()?.Scene)return namespace();}catch{/* The caller exposes fallback status. */}
 }
 throw new Error('3D 引擎暂时无法加载，已尝试本地与固定版本 CDN');
}
export function loadGLTFLoader() {
  return pendingGLTF ??= fetchGLTF().finally(() => { pendingGLTF = null; });
}

async function fetchGLTF(){
 if(globalThis.BABYLON?.SceneLoader?.IsPluginForExtensionAvailable('.glb'))return;
 for(const url of sources(loader)){
  try{await loadScript(url);if(globalThis.BABYLON?.SceneLoader?.IsPluginForExtensionAvailable('.glb'))return;}catch{}
 }
 throw new Error('GLB 加载组件暂不可用');
}
