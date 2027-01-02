import { loadBabylon, warmLoader } from '../src/engine-loader.js';
import { readAssetManifest } from '../src/scene-assets.js';

let prepared;
function preload(attempt, definition, priority) {
  const href = definition?.delivery ?? definition?.url;
  if (!href || attempt.cancelled || navigator.connection?.saveData || attempt.hints.has(href)) return;
  const hint = document.createElement('link');
  Object.assign(hint, {rel:'preload', as:'fetch', href, crossOrigin:'anonymous', fetchPriority:priority});
  attempt.hints.set(href, hint);
  document.head.append(hint);
  return hint;
}

export function prepareScene(loadManifest = readAssetManifest, {avatarId, preview} = {}) {
  if (prepared) {
    if (avatarId) prepared.warm(avatarId);
    return;
  }
  warmLoader();
  const engine = Promise.all([import('./babylon-adapter.js'), loadBabylon()]);
  const manifest = loadManifest();
  const attempt = { engine, manifest, hints:new Map() };
  prepared = attempt;
  attempt.warm = id => manifest.then(data => {
    // Leave the connection to the engine and the chosen outfit first. If
    // the guest stays on the picker, spend the remaining time on the hall.
    const outfit = id && data.characters?.[id];
    const hint = preload(attempt, outfit, 'high');
    if (hint) hint.onload = () => {
      if (prepared === attempt) preload(attempt, data.venue, 'low');
    };
    else if (!outfit) preload(attempt, data.venue, 'high');
  }).catch(() => {});
  if (preview) {
    // Avoid competing with a different selection when the guest quickly changes outfit.
    engine.then(() => {
      if (prepared === attempt && !attempt.hints.size) attempt.warm(preview);
    }).catch(() => {});
  } else attempt.warm(avatarId);
  // A speculative preparation may finish before the room opens or never be consumed.
  Promise.all([engine, manifest]).catch(() => {
    if (prepared === attempt) discard(attempt);
  });
  attempt.timer = setTimeout(() => discard(attempt), 30000);
}

function discard(attempt) {
  if (prepared === attempt) prepared = null;
  clearTimeout(attempt.timer);
  attempt.cancelled = true;
  for (const hint of attempt.hints.values()) {
    hint.onload = null;
    hint.remove();
  }
  attempt.hints.clear();
}

export function takeScene(loadManifest, avatarId) {
  if (!prepared) prepareScene(loadManifest, {avatarId});
  const attempt = prepared;
  prepared = null;
  clearTimeout(attempt.timer);
  return { ...attempt, dispose: () => discard(attempt) };
}

export async function createSceneAdapter(canvas, options) {
  const [{createBabylonAdapter}] = await options.engine;
  if (options.signal.aborted) throw Error('场景已关闭');
  return createBabylonAdapter(canvas, options);
}
