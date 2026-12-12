import { bindScenePointers, createSceneCamera } from './scene-camera.js';
import { hallTour, sceneFrame } from './scene-frame.js';
import { createSceneAdapter } from './scene-engine.js';
import { readAssetManifest } from '../src/scene-assets.js';
import { resolveLayout } from '../src/scene-layout.js';

export function mountScene(container, { onViewChange = () => {}, onSceneTap = () => {}, onHallChange = () => {}, resolveShowSegment, now,
  createAdapter = createSceneAdapter, loadManifest = readAssetManifest } = {}) {
  const panel = document.createElement('div');
  panel.className = 'scene-status';
  const message = document.createElement('p');
  message.setAttribute('role', 'status');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = '重试 3D';
  panel.append(message, retry);
  container.append(panel);

  const frameInterval = matchMedia('(pointer: coarse)').matches ? 40 : 32;
  let view = '全厅', tourStart = null, warm = false;
  let active = null, snapshot = null, previousPresentation = null;
  let disposed = false, automaticRecoveryUsed = false, offset = 0, manual = false;
  const roomTime = now ?? (() => Date.now() + offset);
  const camera = createSceneCamera((value) => {
    manual = value;
    onViewChange(value && container.dataset.scene === 'ready');
  });

  function status(name, text = '') {
    container.dataset.scene = name;
    panel.hidden = name === 'ready';
    message.textContent = text;
    retry.hidden = retry.disabled = name !== 'failed';
    onViewChange(name === 'ready' && manual);
  }

  function resize() {
    if (!active?.adapter) return;
    const w = Math.max(2, container.clientWidth), h = Math.max(2, container.clientHeight);
    const scale = Math.min(devicePixelRatio || 1, 1.5, 1200 / w, 780 / h);
    active.adapter.resize(Math.round(w * scale), Math.round(h * scale));
  }

  function stopAttempt() {
    const old = active;
    if (!old) return;
    active = null;
    if (old.frame?.hall) onHallChange(false, false);
    cancelAnimationFrame(old.raf);
    old.input?.dispose();
    old.controller.abort();
    for (const link of old.hints.values()) link.remove();
    old.canvas.remove();
    old.adapter?.dispose();
  }

  function fail(run, error, recoverable) {
    if (active !== run) return;
    console.warn('3D 场景中断', error);
    stopAttempt();
    if (recoverable && !automaticRecoveryUsed) {
      automaticRecoveryUsed = true;
      void start(true);
    } else {
      status('failed', '3D 场景暂时无法显示。请检查浏览器图形加速设置，或更换浏览器后重试。');
    }
  }

  function tap(run, event) {
    onSceneTap();
    if (snapshot?.self?.journey !== 'taxi' || run.frame?.journey !== 'taxi') return;
    const rect = run.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const target = run.adapter.pick((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    if (target === 'taxi') container.dispatchEvent(new CustomEvent('ktv-board', { bubbles: true }));
  }

  function draw(run, time) {
    if (active !== run) return;
    if (!document.hidden && snapshot && time - run.last >= frameInterval) {
      run.last = time - (time - run.last) % frameInterval;
      try {
        const story = sceneFrame(snapshot, roomTime(), previousPresentation, resolveShowSegment, run.layout, view);
        if (story.viewable && view === '自动导览') {
          tourStart ??= time;
          Object.assign(story, hallTour((time - tourStart) / 1000));
          story.cameraSegment += '/tour';
        } else tourStart = null;
        story.warm = warm;
        if (!!story.hall !== !!run.frame?.hall || !!story.viewable !== !!run.frame?.viewable) {
          onHallChange(!!story.hall, !!story.viewable);
        }
        if (story.cameraSegment !== run.frame?.cameraSegment) run.input?.cancel();
        run.frame = camera.apply(story, time);
        const rendered = run.adapter.render(run.frame);
        if (active !== run) return;
        if (!rendered) throw new Error('3D 引擎无法绘制当前帧');
        if (!run.input) {
          run.input = bindScenePointers(run.canvas, {
            onDrag: (dx, dy) => camera.drag(dx, dy, run.canvas.clientWidth, run.canvas.clientHeight),
            onTap: (event) => tap(run, event)
          });
          status('ready');
        }
      } catch (error) {
        fail(run, error, true);
        return;
      }
    }
    run.raf = requestAnimationFrame(time => draw(run, time));
  }

  function warmAssets(run) {
    const journey = snapshot?.self?.journey;
    if (!run?.manifest || !journey || journey === 'taxi') return;
    const connection = navigator.connection;
    const prefetch = !connection?.saveData && !['slow-2g', '2g'].includes(connection?.effectiveType);
    for (const [id, model] of Object.entries(run.manifest.characters || {})) {
      const rel = journey === 'driving' && id === 'hostess' ? 'preload' : 'prefetch';
      if (rel === 'prefetch' && !prefetch) continue;
      const previous = run.hints.get(model.url);
      if (previous && (previous.rel === rel || previous.rel === 'preload')) continue;
      previous?.remove();
      const link = document.createElement('link');
      Object.assign(link, {rel, as: 'fetch', crossOrigin: 'anonymous', href: model.url});
      document.head.append(link);
      run.hints.set(model.url, link);
    }
  }

  async function start(recovering) {
    if (disposed || active) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'scene-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    const run = { canvas, controller: new AbortController(), hints: new Map(), adapter: null, input: null, frame: null, last: 0, raf: 0 };
    active = run;
    container.prepend(canvas);
    status(recovering ? 'recovering' : 'loading', recovering ? '正在恢复 3D 场景…' : '正在加载 3D 场景…');
    try {
      const onStatus = text => { if (active === run) container.dataset.sceneStatus = text; };
      try {
        run.manifest = await loadManifest();
      } catch (error) {
        run.manifest = {version: 1, characters: {}};
        onStatus('场景资产清单不可用，使用默认场景：' + error.message);
      }
      if (active !== run) return;
      run.layout = resolveLayout(run.manifest);
      warmAssets(run);
      const adapter = await createAdapter(canvas, {
        manifest: run.manifest, layout: run.layout, signal: run.controller.signal,
        onStatus, onLost: error => fail(run, error, true)
      });
      if (active !== run) { adapter.dispose(); return; }
      run.layout = adapter.layout ?? run.layout;
      run.adapter = adapter;
      resize();
      run.raf = requestAnimationFrame(time => draw(run, time));
    } catch (error) {
      fail(run, error, false);
    }
  }

  retry.onclick = () => {
    if (active || disposed) return;
    automaticRecoveryUsed = false;
    void start(false);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  const cancelGesture = () => active?.input?.cancel();
  document.addEventListener('visibilitychange', cancelGesture);
  void start(false);
  return {
    cancelGesture,
    setHallView(next) {
      view = next;
      cancelGesture();
      camera.clear();
    },
    setWarmLight(value) { warm = value; },
    resetView() {
      cancelGesture();
      camera.reset(performance.now(), matchMedia('(prefers-reduced-motion: reduce)').matches);
    },
    update(next) {
      if (!next || disposed) return;
      if (snapshot?.roomId !== next.roomId) {
        previousPresentation = null;
        camera.clear();
        cancelGesture();
      } else if (snapshot?.presentation) previousPresentation = snapshot.presentation;
      if (snapshot?.self?.journey !== next.self?.journey) cancelGesture();
      if (next.presentation) previousPresentation = next.presentation;
      snapshot = next;
      warmAssets(active);
      if (!now) offset = Number.isFinite(next.serverTime) ? next.serverTime - Date.now() : 0;
    },
    dispose() {
      disposed = true;
      stopAttempt();
      observer.disconnect();
      document.removeEventListener('visibilitychange', cancelGesture);
      panel.remove();
      delete container.dataset.scene;
      delete container.dataset.sceneStatus;
    }
  };
}
