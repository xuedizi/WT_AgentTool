import { loadBabylon } from '../src/engine-loader.js';
import { BabylonRenderer } from '../src/babylon-renderer.js';
import { defaultLayout } from '../src/scene-layout.js';
import { createProps } from './scene-props.js';

function pickPerson(renderer, ray) {
  // Include the guide and seated guests so a tap cannot select through them.
  const owners = new Map();
  for (const item of renderer.people.values()) {
    if (item.offstage) continue;
    for (const root of [item.anchor, item.standin?.root]) {
      if (!root?.isEnabled()) continue;
      for (const mesh of root.getChildMeshes()) {
        if (!mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0) continue;
        const box = mesh.getBoundingInfo().boundingBox;
        // Allow for idle motion, then test the actual pose instead of outstretched bind-pose arms.
        if (!ray.intersectsBoxMinMax(box.minimumWorld, box.maximumWorld, .2)) continue;
        if (mesh.skeleton) mesh.refreshBoundingInfo({ applySkeleton: true, applyMorph: true });
        owners.set(mesh, item.id);
      }
    }
  }
  const hit = renderer.scene.pickWithRay(ray, mesh => owners.has(mesh));
  // Don't leave a single pose's bounds in place for later animations.
  for (const mesh of owners.keys()) if (mesh.skeleton) mesh.refreshBoundingInfo();
  return owners.get(hit?.pickedMesh) ?? null;
}

export async function createBabylonAdapter(canvas, { manifest, layout, streetStart, signal, onLost, onClink, onProgress = () => {}, onStatus, onCharacterFailures }) {
  const B = await loadBabylon();
  if (signal.aborted) throw new Error('场景已关闭');
  onProgress('WebGL');
  const renderer = new BabylonRenderer(canvas, { B, quality: { mobile: true }, manifest, layout, onStatus, onCharacterFailures,
    onVenueProgress: event => onProgress('场馆模型', event.loaded, event.total)
  });
  const lost = () => onLost(new Error('WebGL 上下文已丢失'));
  const cancel = () => renderer.destroy();
  signal.addEventListener('abort', cancel);
  canvas.addEventListener('webglcontextlost', lost);
  try {
    let venueReady;
    if (layout.hall) {
      onProgress('场馆模型');
      venueReady = renderer.manifestReady.then(() => {
        if (signal.aborted) return;
        if (!renderer.venueRoot) {
          onStatus('今夜有约场馆加载失败，已切换为默认包厢');
          renderer.world?.dispose();
          renderer.world = null;
          renderer.outsideOnly = false;
          layout = defaultLayout;
        }
        return layout;
      });
      if (!streetStart) {
        // Reloading inside the hall can coincide with an ongoing delivery.
        renderer.syncPeople({people:[], backstage:[{id:'waiter', asset:'suit', offstage:true}]});
        await venueReady;
        if (signal.aborted) throw Error('场景已关闭');
      }
    }
    const updateProps = createProps(renderer, layout);
    let currentFrame, clinkId;
    renderer.scene.onBeforeRenderObservable.add(() => { clinkId = updateProps(currentFrame, layout); });
    signal.removeEventListener('abort', cancel);
    return {
      layout, venueReady: streetStart && venueReady,
      resize(width, height) { renderer.resize(width, height); },
      render(frame) {
        currentFrame = frame;
        const rendered = renderer.render(frame);
        if (rendered && clinkId) onClink?.(clinkId);
        return rendered;
      },
      initialActors() {
        return Promise.allSettled([...renderer.people.values()].filter(item => !item.offstage).map(item => item.loading));
      },
      characterState(key) {
        const item = renderer.people.get(key);
        if (!item) return manifest.characters?.[key] || manifest.characters?.companion ? 'loading' : 'unavailable';
        if (item.model) return 'ready';
        if (!item.definition) return 'unavailable';
        return item.failed ? 'failed' : 'loading';
      },
      retryCharacter: key => renderer.retryCharacter(key),
      pick(x, y) {
        const { engine, scene } = renderer;
        const scale = engine.getHardwareScalingLevel();
        const px = x * engine.getRenderWidth() * scale, py = y * engine.getRenderHeight() * scale;
        return pickPerson(renderer, scene.createPickingRay(px, py, B.Matrix.Identity(), scene.activeCamera));
      },
      dispose() {
        canvas.removeEventListener('webglcontextlost', lost);
        renderer.destroy();
      }
    };
  } catch (error) {
    signal.removeEventListener('abort', cancel);
    canvas.removeEventListener('webglcontextlost', lost);
    renderer.destroy();
    throw error;
  }
}
