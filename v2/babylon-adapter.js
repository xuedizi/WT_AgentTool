import { loadBabylon } from '../src/engine-loader.js';
import { BabylonRenderer } from '../src/babylon-renderer.js';
import { defaultLayout } from '../src/scene-layout.js';
import { createProps } from './scene-props.js';

export async function createBabylonAdapter(canvas, { manifest, layout, signal, onLost, onStatus }) {
  const B = await loadBabylon();
  if (signal.aborted) throw new Error('场景已关闭');
  const renderer = new BabylonRenderer(canvas, { B, quality: { mobile: true }, manifest, layout, onStatus });
  const lost = () => onLost(new Error('WebGL 上下文已丢失'));
  try {
    if (layout.hall) {
      await renderer.manifestReady;
      if (signal.aborted) throw Error('场景已关闭');
      if (!renderer.venueRoot) {
        onStatus('今夜有约场馆加载失败，已切换为默认包厢');
        layout = defaultLayout;
      }
    }
    const updateProps = createProps(renderer, layout);
    let currentFrame;
    renderer.scene.onBeforeRenderObservable.add(() => updateProps(currentFrame));
    canvas.addEventListener('webglcontextlost', lost);
    return {
      layout,
      resize(width, height) { renderer.resize(width, height); },
      render(frame) {
        currentFrame = frame;
        return renderer.render(frame);
      },
      pick(x, y) {
        const { engine, scene } = renderer;
        const scale = engine.getHardwareScalingLevel();
        const hit = scene.pick(x * engine.getRenderWidth() * scale, y * engine.getRenderHeight() * scale,
          mesh => mesh.isEnabled() && mesh.isVisible &&
            (mesh.name.startsWith('taxi-door') || mesh.name.startsWith('city-taxi')));
        return hit?.hit ? 'taxi' : null;
      },
      dispose() {
        canvas.removeEventListener('webglcontextlost', lost);
        renderer.destroy();
      }
    };
  } catch (error) {
    renderer.destroy();
    throw error;
  }
}
