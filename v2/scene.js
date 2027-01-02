import { outfits } from './portraits.js';
import { introductions, selectablePresentation } from '../src/lounge-program.js';
import { bindScenePointers, createSceneCamera } from './scene-camera.js';
import { hallTour, sceneFrame } from './scene-frame.js';
import { createSceneAdapter, takeScene } from './scene-engine.js';
import { readAssetManifest } from '../src/scene-assets.js';
import { choiceFraming, resolveLayout } from '../src/scene-layout.js';

export function mountScene(container, { onViewChange = () => {}, onSceneTap = () => {}, onCompanionTap = () => {},
  onHallChange = () => {}, onInitialAssets = () => {}, onClink, conversation, resolveShowSegment, now,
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

  const loading = document.createElement('div');
  loading.className = 'character-loading';
  loading.setAttribute('role', 'status');
  loading.hidden = true;
  const failures = document.createElement('div');
  failures.className = 'character-retries';
  failures.setAttribute('aria-live', 'polite');
  container.append(loading, failures);

  function showFailures(run, failed, retrying = new Set()) {
    if (active !== run) return;
    const keys = new Set([...failed, ...retrying]);
    for (const [key, button] of run.buttons) {
      if (keys.has(key)) continue;
      button.remove();
      run.buttons.delete(key);
    }
    for (const key of keys) {
      let button = run.buttons.get(key);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.onclick = () => {
          if (button.disabled || active !== run || run.buttons.get(key) !== button) return;
          run.adapter.retryCharacter(key);
        };
        failures.append(button);
        run.buttons.set(key, button);
      }
      const attendant = key === 'suit' && ['failed','loading'].includes(run.adapter.characterState?.('waiter'));
      const name = attendant ? '少爷' : key === 'hostess' ? '安姐' : introductions[key]?.name || outfits[key] || '角色';
      button.disabled = retrying.has(key);
      button.textContent = button.disabled ? '正在加载' + name + '…' : name + (attendant ? '模型未就绪' : '暂用替身') + ' · 重新加载';
    }
  }

  const touch = matchMedia('(pointer: coarse)').matches;
  const frameInterval = 1000 / 60;
  const pixelBudget = touch ? 1920 * 1080 : 2560 * 1440;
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
    if (name === 'failed') onInitialAssets();
    message.textContent = text;
    retry.hidden = retry.disabled = name !== 'failed';
    onViewChange(name === 'ready' && manual);
  }

  function resize() {
    if (!active?.adapter) return;
    const w = container.clientWidth, h = container.clientHeight;
    active.dpr = devicePixelRatio || 1;
    if (!w || !h) return;
    // The canvas runs behind both rails. The parent is the unobscured middle column.
    active.centerFraction = Math.min(1, (container.parentElement?.clientWidth || w) / w);
    active.framing = choiceFraming(w / h, active.centerFraction, w <= 760);
    // A single scale preserves the camera aspect ratio even on portrait and ultrawide screens.
    const scale = Math.min(active.dpr, 2, Math.sqrt(pixelBudget / (w * h)));
    active.adapter.resize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  }

  function stopAttempt() {
    const old = active;
    if (!old) return;
    showFailures(old, []);
    active = null;
    if (old.frame?.hall) onHallChange(false, false);
    clearTimeout(old.deadline);
    cancelAnimationFrame(old.raf);
    old.input?.dispose();
    old.controller.abort();
    old.prepared?.dispose();
    loading.hidden = true;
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
      const hint = run.stage === 'WebGL' || !run.stage
        ? '请检查浏览器图形加速设置，或更换浏览器后重试。'
        : '请检查网络连接后重试。';
      status('failed', '3D 场景暂时无法显示。' + (run.stage ? run.stage + (run.timedOut ? '加载超时。' : '初始化失败。') : '') + hint);
    }
  }

  function tap(run, event) {
    const dismissed = onSceneTap();
    const batch = snapshot && selectablePresentation(snapshot, roomTime());
    if (dismissed || !batch || run.choiceId !== batch.id) return;
    const rect = run.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const target = run.adapter.pick((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    if (batch.candidates.includes(target)) onCompanionTap(batch.id, target);
  }

  function draw(run, time) {
    if (active !== run) return;
    if (!document.hidden && snapshot && time - run.last >= frameInterval - .5) {
      run.last = time - (time - run.last + .5) % frameInterval + .5;
      try {
        // Moving the window to another display can leave its CSS size unchanged.
        if (run.dpr !== (devicePixelRatio || 1)) resize();
        const now = roomTime();
        const story = sceneFrame(snapshot, now, previousPresentation, resolveShowSegment, run.layout, view,
          key => key === 'waiter' ? run.adapter.characterState?.(key) === 'ready'
            : run.adapter.characterState?.(key) !== 'loading', run.framing, conversation);
        // A skip or a remote show may put us inside before the hall is ready.
        if (story.hall && run.venuePending) {
          run.canDepart = false;
          if (container.dataset.scene === 'ready') status('loading', '正在加载场馆模型…');
          run.raf = requestAnimationFrame(time => draw(run, time));
          return;
        }
        if (story.viewable && view === '自动导览') {
          tourStart ??= time;
          Object.assign(story, hallTour((time - tourStart) / 1000));
          story.cameraSegment += '/tour';
        } else tourStart = null;
        story.warm = warm;
        if (story.presentationSeat) {
          story.visibleFraction = 1 - (1 - run.centerFraction) * (story.lineupAmount ?? 1);
        }
        if (!!story.hall !== !!run.frame?.hall || !!story.viewable !== !!run.frame?.viewable) {
          onHallChange(!!story.hall, !!story.viewable);
        }
        const choiceId = selectablePresentation(snapshot, now)?.id;
        if (story.cameraSegment !== run.frame?.cameraSegment || choiceId !== run.choiceId) run.input?.cancel();
        run.choiceId = choiceId;
        run.frame = camera.apply(story, time);
        const rendered = run.adapter.render(run.frame);
        if (active !== run) return;
        if (!rendered) throw new Error('3D 引擎无法绘制当前帧');
        // Wait for the local outfit (or its fallback) to be drawn, including after a context restore.
        run.canDepart = story.journey === 'taxi' && story.people.some(person =>
          person.id === 'member-' + snapshot.self.memberId && run.adapter.characterState?.(person.id) !== 'loading');
        const pending = story.people.filter(p => p.id !== 'waiter' && !run.buttons.has(p.asset) &&
          run.adapter.characterState?.(p.id) === 'loading');
        const hideLoading = pending.length === 0;
        if (loading.hidden !== hideLoading) loading.hidden = hideLoading;
        if (pending.length) {
          const names = pending.map(p => p.asset === 'hostess' ? '安姐' : introductions[p.asset]?.name || outfits[p.asset] || '角色');
          const label = '正在准备' + names.join('、') + '…';
          if (loading.textContent !== label) loading.textContent = label;
        }
        if (!run.input) {
          run.input = bindScenePointers(run.canvas, {
            onDrag: (dx, dy) => camera.drag(dx, dy, run.canvas.clientWidth, run.canvas.clientHeight),
            onTap: (event) => tap(run, event)
          });
          status('ready');
          run.adapter.initialActors?.().then(() => {
            if (active === run) onInitialAssets();
          });
        }
      } catch (error) {
        fail(run, error, true);
        return;
      }
    }
    run.raf = requestAnimationFrame(time => draw(run, time));
  }

  async function start(recovering) {
    if (disposed || active) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'scene-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    const run = { canvas, controller: new AbortController(), buttons: new Map(), adapter: null, input: null, frame: null, last: 0, raf: 0 };
    active = run;
    container.prepend(canvas);
    status(recovering ? 'recovering' : 'loading', recovering ? '正在恢复 3D 场景…' : '正在加载 3D 场景…');
    try {
      const onStatus = text => { if (active === run) container.dataset.sceneStatus = text; };
      try {
        if (createAdapter === createSceneAdapter) run.prepared = takeScene(loadManifest, snapshot?.self?.avatarId);
        run.manifest = await (run.prepared?.manifest ?? loadManifest());
      } catch (error) {
        run.manifest = {version: 1, characters: {}};
        onStatus('场景资产清单不可用，使用默认场景：' + error.message);
      }
      if (active !== run) return;
      run.layout = resolveLayout(run.manifest);
      let venueBytes = 0;
      const onProgress = (stage, loaded, total) => {
        if (active !== run || (run.adapter && !run.venuePending)) return;
        if (loaded !== undefined) {
          if (run.stage !== '场馆模型' || loaded <= venueBytes) return;
          venueBytes = loaded;
        }
        run.stage = stage;
        const progress = loaded && total ? ' ' + Math.min(100, Math.floor(100 * loaded / total)) + '%' : '';
        message.textContent = '正在加载 ' + stage + progress + '…';
        clearTimeout(run.deadline);
        run.deadline = setTimeout(() => {
          run.timedOut = true;
          fail(run, new Error(stage + '加载超时'), false);
        }, 60000);
      };
      onProgress('3D 引擎');
      const adapter = await createAdapter(canvas, {
        streetStart: ['taxi','driving'].includes(snapshot?.self?.journey),
        onProgress, onClink, engine: run.prepared?.engine,
        manifest: run.manifest, layout: run.layout, signal: run.controller.signal,
        onCharacterFailures: (keys, retrying) => {
          if (run.adapter) showFailures(run, keys, retrying);
          else run.pendingFailures = [keys, retrying];
        },
        onStatus, onLost: error => fail(run, error, true)
      });
      if (active !== run) { adapter.dispose(); return; }
      run.layout = adapter.layout ?? run.layout;
      run.adapter = adapter;
      if (run.pendingFailures) showFailures(run, ...run.pendingFailures);
      run.venuePending = !!adapter.venueReady;
      const ready = layout => {
        if (active !== run) return;
        clearTimeout(run.deadline);
        run.stage = null;
        run.venuePending = false;
        run.layout = layout ?? run.layout;
        if (run.input) status('ready');
      };
      if (run.venuePending) adapter.venueReady.then(ready, error => fail(run, error, false));
      else ready();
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
    venuePending() { return !!active?.venuePending; },
    canDepart() { return !!active?.canDepart && snapshot?.self?.journey === 'taxi'; },
    usesStandin(key) { return active?.manifest?.standins?.includes(key) ?? false; },
    characterState(key) {
      if (container.dataset.scene === 'failed') return 'unavailable';
      if (active?.adapter && active.manifest.standins?.includes(key)) return 'ready';
      return active?.adapter?.characterState(key) ?? 'loading';
    },
    retryCharacter(key) { return active?.adapter?.retryCharacter(key); },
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
      if (next.preparation) previousPresentation = null;
      if (next.presentation) previousPresentation = next.presentation;
      snapshot = next;
      if (!now) offset = Number.isFinite(next.serverTime) ? next.serverTime - Date.now() : 0;
    },
    dispose() {
      disposed = true;
      stopAttempt();
      observer.disconnect();
      document.removeEventListener('visibilitychange', cancelGesture);
      panel.remove();
      loading.remove();
      failures.remove();
      delete container.dataset.scene;
      delete container.dataset.sceneStatus;
    }
  };
}
