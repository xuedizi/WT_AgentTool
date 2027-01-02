import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { mountScene } from '../v2/scene.js';

class Element extends EventTarget {
  dataset = {};
  clientWidth = 320;
  clientHeight = 240;
  children = [];
  append(...children) { this.children.push(...children); }
  prepend(child) { this.children.unshift(child); }
  setAttribute() {}
  remove() { this.removed = true; }
  getBoundingClientRect() { return {left:0, top:0, width:320, height:240, right:320, bottom:240}; }
  setPointerCapture() {}
  hasPointerCapture() { return false; }
}

function mockSceneHost(t) {
  const head = new Element();
  const doc = Object.assign(new Element(), {head, createElement: () => new Element()});
  let draw, resize;
  const globals = {document:doc, devicePixelRatio:1, matchMedia:()=>({matches:false}),
    ResizeObserver:class {constructor(fn) { resize = fn; } observe() {} disconnect() {}},
    requestAnimationFrame:fn=>{draw=fn;return 1;}, cancelAnimationFrame:()=>{}};
  for (const [key,value] of Object.entries(globals)) {
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>previous ? Object.defineProperty(globalThis,key,previous) : delete globalThis[key]);
  }
  return {head, draw:time=>draw(time), resize:()=>resize()};
}

test('画布跟随视口、横竖屏和跨屏像素比变化，大屏等比限制绘制开销', async t => {
  const {draw, resize} = mockSceneHost(t);
  const container = new Element();
  const sizes = [];
  const host = mountScene(container, {
    loadManifest: async () => ({version:1, characters:{}}),
    createAdapter: async () => ({
      resize: (w,h) => sizes.push([w,h]), render: () => true, dispose() {}
    })
  });
  host.update({self:{memberId:'me',journey:'taxi'},members:[]});
  await setImmediate();
  function changeSize(clientWidth, clientHeight) {
    Object.assign(container, {clientWidth, clientHeight});
    resize();
    return sizes.at(-1);
  }
  assert.deepEqual(changeSize(1920,1080), [1920,1080]);
  assert.deepEqual(changeSize(390,844), [390,844]);
  Object.defineProperty(globalThis, 'devicePixelRatio', {value:3});
  draw(100);
  assert.deepEqual(sizes.at(-1), [780,1688]);
  assert.deepEqual(changeSize(844,390), [1688,780]);
  assert.deepEqual(changeSize(3840,2160), [2560,1440]);
  const [w,h] = changeSize(3440,1440);
  assert.ok(Math.abs(w - h * 3440 / 1440) < 2);
  assert.ok(w > 2560 && w < 3440);
  host.dispose();
});

test('手机选人镜头忽略控件两侧留白，转屏后恢复相应的取景范围', async t => {
  const {draw,resize} = mockSceneHost(t);
  const container = new Element();
  const self = {memberId:'me',slot:1,journey:'seated'};
  const presentation = {id:'choice',ownerId:'me',candidates:['luna','iris','coco','beibei'],
    startsAt:0,readyAt:49300,expiresAt:109300,greeting:{startsAt:7000,endsAt:8500},lines:[]};
  let frame;
  const host = mountScene(container, {
    now: () => 52000,
    loadManifest: async () => ({version:1,characters:{},venue:{preset:'changle-weiyang'}}),
    createAdapter: async () => ({
      resize() {}, dispose() {}, render(next) { frame = next; return true; }
    })
  });
  host.update({roomId:'room',self,members:[self],presentation});
  await setImmediate();
  let time = 0;
  function camera(width,height) {
    Object.assign(container,{clientWidth:width,clientHeight:height,parentElement:{clientWidth:width-24}});
    resize();
    draw(time += 100);
    return frame.eye;
  }
  const portrait = camera(390,844);
  assert.ok(Math.abs(portrait[0]+2.93) < .01);
  assert.ok(Math.abs(camera(844,390)[0]+3.48) < .01);
  assert.deepEqual(camera(390,844),portrait);
  host.dispose();
});

test('只有当前批次的发起人可以轻点候选，拖动、收起抽屉和跨阶段按压无效', async t => {
  const {draw} = mockSceneHost(t);
  const container = new Element();
  const self = {memberId:'me', slot:1, journey:'seated'};
  const batch = {id:'a', ownerId:'me', candidates:['iris'], startsAt:0, readyAt:5000, expiresAt:65000,
    greeting:{startsAt:2000, endsAt:3500}, lines:[]};
  let now = 3499, hit = 'iris', closing = false, picks = 0;
  const sent = [];
  const host = mountScene(container, {
    now: () => now,
    loadManifest: async () => ({version:1, characters:{}}),
    createAdapter: async () => ({
      resize() {}, dispose() {}, render: () => true,
      pick(x,y) {
        assert.deepEqual([x,y], [.5,.5]);
        picks++;
        return hit;
      }
    }),
    onSceneTap: () => closing,
    onCompanionTap: (...args) => sent.push(args)
  });
  const update = presentation => host.update({roomId:'r', self, members:[self], presentation});
  update(batch);
  await setImmediate();
  const canvas = container.children[0];
  const pointer = (name,x=160) => canvas.dispatchEvent(Object.assign(new Event(name),
    {pointerId:1,pointerType:'touch',isPrimary:true,button:0,clientX:x,clientY:120}));
  const tap = () => { pointer('pointerdown'); pointer('pointerup'); };
  draw(100);
  tap();
  pointer('pointerdown');
  now = batch.greeting.endsAt;
  draw(200);
  pointer('pointerup');
  closing = true;
  tap();
  closing = false;
  pointer('pointerdown',125);
  pointer('pointerup');
  assert.equal(picks,0);
  for (hit of [null,'hostess','luna','iris']) tap();
  assert.equal(picks,4);
  update({...batch,id:'b'});
  tap();
  update({...batch,ownerId:'other'});
  draw(300);
  tap();
  update(batch);
  draw(400);
  now = batch.expiresAt;
  tap();
  assert.equal(picks,4);
  assert.deepEqual(sent,[['a','iris']]);
  update({...batch,id:'legacy',greeting:undefined});
  now = batch.readyAt - 1;
  draw(500);
  tap();
  assert.equal(picks,4);
  now = batch.readyAt;
  draw(600);
  tap();
  assert.deepEqual(sent.at(-1),['legacy','iris']);
  host.dispose();
});

test('mount, pick, recover and retire an asynchronously created replacement engine', async t => {
  const {head, draw} = mockSceneHost(t);
  const manifest = {version:1,characters:{hostess:{url:'./assets/cast/host-next.glb'}}};
  const calls = [];
  const frameTimes = [];
  let backstage;
  let roomTime = 1000;
  let lose, finishSecond;
  const container = new Element();
  const host = mountScene(container, {
    now: () => roomTime,
    loadManifest:async()=>manifest,
    createAdapter:async(canvas, options)=>{
      assert.equal(options.manifest,manifest);
      lose=options.onLost;
      if (calls.length) await new Promise(resolve=>{finishSecond=resolve;});
      return {resize:(w,h)=>calls.push([w,h]), render:frame=>{backstage=frame.backstage;frameTimes.push(frame.time);calls.push(frame.journey);return true;},
        characterState:key=>key==='member-me' && roomTime >= 5000 ? 'ready' : 'loading',
        pick:()=>assert.fail('车门不参与拾取'), dispose:()=>calls.push('disposed')};
    }
  });
  host.update({self:{memberId:'me',journey:'taxi'},members:[]});
  await setImmediate();
  assert.deepEqual(calls, [[320,240]]);
  draw(100);
  assert.equal(host.canDepart(),false);
  roomTime = 5000;
  draw(150);
  assert.deepEqual(frameTimes, [1, 5], 'the next frame uses a room clock correction without another scene update');
  assert.equal(container.dataset.scene,'ready');
  let boards=0;
  container.addEventListener('ktv-board',()=>boards++);
  const canvas=container.children[0];
  for(const name of ['pointerdown','pointerup']) canvas.dispatchEvent(Object.assign(new Event(name),
    {pointerId:1,pointerType:'mouse',isPrimary:true,button:0,clientX:20,clientY:10}));
  assert.equal(boards,0);
  assert.equal(host.canDepart(),true);
  host.update({self:{journey:'driving'},members:[]});
  draw(200);
  assert.equal(host.canDepart(),false);
  assert.deepEqual(backstage.map(p=>p.asset), ['hostess','suit']);
  assert.equal(head.children.length,0);
  lose(Error('device lost'));
  await setImmediate();
  host.dispose();
  finishSecond();
  await setImmediate();
  assert.deepEqual(calls, [[320,240],'taxi','taxi','driving','disposed','disposed']);
  assert.ok(head.children.every(link=>link.removed));
});

test('hall lighting can switch during introductions without moving the seated camera', async t => {
  const {draw} = mockSceneHost(t);
  const changes = [];
  const guest = {memberId:'me', slot:1, journey:'seated', avatarId:'suit'};
  const room = {roomId:'hall', members:[guest], self:guest};
  let frame;
  const viewport = new Element();
  viewport.parentElement = {clientWidth:192};
  const host = mountScene(viewport, {
    now: () => 6500,
    loadManifest: async () => ({version:1, characters:{}, venue:{preset:'changle-weiyang'}}),
    onHallChange: (inHall, viewable) => changes.push([inHall, viewable]),
    createAdapter: async () => ({
      resize() {}, dispose() {}, render(next) { frame = next; return true; }
    })
  });
  await setImmediate();
  host.update(room);
  draw(100);
  assert.equal(frame.warm, false);
  host.update({...room, presentation:{
    id:'intro', ownerId:'me', startsAt:1000, expiresAt:80000,
    candidates:['luna','iris'], lines:[{companionId:'iris', startsAt:2000, endsAt:5000}]
  }});
  draw(150);
  const before = frame;
  assert.ok(before.presentationSeat);
  assert.equal(before.visibleFraction,.6);
  host.setWarmLight(true);
  draw(200);
  assert.equal(frame.warm, true);
  assert.deepEqual(frame.eye, before.eye);
  assert.deepEqual(frame.target, before.target);
  host.setWarmLight(false);
  draw(250);
  assert.equal(frame.warm, false);
  host.dispose();
  assert.deepEqual(changes, [[true,true], [true,false], [false,false]]);
});

test('角色重试按钮按失败资源独立更新，丢失上下文后旧回调无效', async t => {
  const {draw} = mockSceneHost(t);
  const container = new Element(), attempts = [], callbacks = [];
  const host = mountScene(container, {
    loadManifest: async () => ({version:1}),
    createAdapter: async (_, options) => {
      callbacks.push(options);
      return {
        resize() {}, render: () => true, dispose() {},
        retryCharacter(key) {
          attempts.push(key);
          options.onCharacterFailures(['iris'], new Set([key]));
        }
      };
    }
  });
  host.update({self:{memberId:'me',journey:'taxi'},members:[]});
  await setImmediate();
  draw(100);
  const panel = container.children.find(node => node.className === 'character-retries');
  const old = callbacks[0];
  old.onCharacterFailures(['luna','iris']);
  const [luna, iris] = panel.children;
  luna.onclick();
  luna.onclick();
  assert.deepEqual(attempts, ['luna']);
  assert.ok(luna.disabled && !iris.disabled);
  old.onCharacterFailures(['iris']);
  assert.ok(luna.removed && !iris.removed);
  old.onLost(Error('lost'));
  await setImmediate();
  old.onCharacterFailures(['luna']);
  iris.onclick();
  assert.ok(iris.removed);
  assert.equal(panel.children.length, 2);
  assert.deepEqual(attempts, ['luna']);
  host.dispose();
});

test('场馆加载卡住时提示所在阶段，终止旧场景并允许重试', async t => {
  mockSceneHost(t);
  const container = new Element();
  const attempts = [];
  let expire;
  t.mock.method(globalThis, 'setTimeout', fn => { expire = fn; return 1; });
  const host = mountScene(container, {
    loadManifest: async () => ({version:1,characters:{}}),
    createAdapter: async (_, options) => {
      attempts.push(options);
      options.onProgress('场馆模型');
      return new Promise(() => {});
    }
  });
  await setImmediate();
  const [message, retry] = container.children[1].children;
  assert.match(message.textContent, /场馆模型/);
  expire();
  assert.equal(attempts[0].signal.aborted, true);
  assert.match(message.textContent, /场馆模型.*超时/);
  assert.equal(retry.disabled, false);
  retry.onclick();
  await setImmediate();
  assert.equal(attempts.length, 2);
  attempts[0].onProgress('过期进度');
  assert.doesNotMatch(message.textContent, /过期/);
  host.dispose();
});

test('场馆优先加载，只有新增下载字节才能延长等待', async t => {
  const { head } = mockSceneHost(t);
  const container = new Element();
  const manifest = {version: 1, characters: {hostess: {url:'./assets/host.glb'}, iris: {url:'./assets/iris.glb'}}};
  let progress;
  let timers = 0;
  t.mock.method(globalThis, 'setTimeout', () => ++timers);
  t.mock.method(globalThis, 'clearTimeout', () => {});
  const host = mountScene(container, {
    loadManifest: async () => manifest,
    createAdapter: async (_, options) => {
      progress = options.onProgress;
      progress('场馆模型');
      return new Promise(() => {});
    }
  });
  host.update({self:{journey:'driving'},members:[]});
  await setImmediate();
  assert.equal(head.children.length, 0);
  const before = timers;
  progress('场馆模型', 50, 100);
  assert.match(container.children[1].children[0].textContent, /50%/);
  progress('场馆模型', 50, 100);
  progress('场馆模型', 10, 100);
  assert.equal(timers, before + 1);
  host.update({self:{journey:'seated'},members:[]});
  assert.equal(head.children.length, 0);
  host.dispose();
});

test('预热只请求一次场馆和清单，挂载接管请求，离场清理提示', async t => {
  const {head} = mockSceneHost(t);
  const {prepareScene,takeScene} = await import('../v2/scene-engine.js');
  const old = globalThis.BABYLON;
  globalThis.BABYLON = { Engine: class {}, Scene: class {} };
  t.after(() => { if (old) globalThis.BABYLON = old; else delete globalThis.BABYLON; });
  let reads = 0;
  const delivery = './assets/hall-v0123456789abcdef1234.glb';
  const load = async () => {
    reads++;
    return {venue:{url:'./assets/hall.glb',delivery}};
  };
  prepareScene(load);
  prepareScene(load);
  await setImmediate();
  const hints = head.children.filter(node => node.as === 'fetch');
  assert.deepEqual(hints.map(node => node.href), [delivery]);
  const attempt = takeScene(load);
  await attempt.engine;
  assert.equal(reads,1);
  attempt.dispose();
  assert.ok(hints[0].removed);
});

test('选装先预取当前造型，完成后才预热场馆，挂载复用请求并清理', async t => {
  const {head} = mockSceneHost(t);
  const {prepareScene,takeScene} = await import('../v2/scene-engine.js');
  const old = globalThis.BABYLON;
  globalThis.BABYLON = {Engine:class {}, Scene:class {}};
  t.after(() => { if (old) globalThis.BABYLON = old; else delete globalThis.BABYLON; });
  let reads = 0;
  const load = async () => {
    reads++;
    return {venue:{url:'hall'},characters:{suit:{url:'suit',delivery:'fast-suit'},casual:{url:'casual'},iris:{url:'iris'}}};
  };
  prepareScene(load, {preview:'casual'});
  prepareScene(load, {avatarId:'suit'});
  prepareScene(load, {avatarId:'suit'});
  const hints = () => head.children.filter(h => h.as === 'fetch');
  await setImmediate();
  assert.deepEqual(hints().map(h=>h.href), ['fast-suit']);
  prepareScene(load, {avatarId:'casual'});
  await setImmediate();
  hints()[1].onload();
  hints()[0].onload();
  const attempt = takeScene(load);
  assert.deepEqual(hints().map(h=>h.href), ['fast-suit','casual','hall']);
  assert.equal(reads,1);
  attempt.dispose();
  assert.ok(hints().every(h=>h.removed && !h.onload));
});

test('场馆下载不挡造型上车，提前入座等场馆完成才画室内，旧进度不能重启超时', async t => {
  const {draw} = mockSceneHost(t);
  const container = new Element(), frames = [];
  let finish, progress, timers = 0;
  t.mock.method(globalThis, 'setTimeout', () => ++timers);
  t.mock.method(globalThis, 'clearTimeout', () => {});
  const host = mountScene(container, {
    loadManifest:async()=>({version:1,venue:{preset:'changle-weiyang'}}),
    createAdapter:async (_, options) => {
      assert.equal(options.streetStart, true);
      progress = options.onProgress;
      progress('场馆模型');
      return {venueReady:new Promise(resolve=>{finish=resolve;}), resize(){}, dispose(){},
        characterState:()=> 'ready', render:frame=>{frames.push(frame.hall);return true;}};
    }
  });
  const update = journey => host.update({self:{memberId:'me',avatarId:'suit',slot:1,journey},members:[]});
  update('taxi');
  await setImmediate();
  draw(100);
  assert.ok(host.canDepart() && host.venuePending());
  const before = timers;
  progress('场馆模型',25,100);
  assert.equal(timers,before+1);
  update('seated');
  draw(200);
  assert.equal(container.dataset.scene,'loading');
  assert.deepEqual(frames,[false]);
  finish();
  await setImmediate();
  progress('场馆模型',100,100);
  assert.equal(timers,before+1);
  draw(300);
  assert.deepEqual(frames,[false,true]);
  assert.equal(container.dataset.scene,'ready');
  assert.equal(host.venuePending(),false);
  host.dispose();
});

test('本地缺少整套模型时，替身就绪后可参加选人，其他角色仍按实际加载状态处理', async t => {
  mockSceneHost(t);
  const host = mountScene(new Element(), {
    loadManifest: async () => ({version:1, characters:{}, standins:['mila']}),
    createAdapter: async () => ({
      resize() {}, render: () => true, dispose() {}, characterState: () => 'failed'
    })
  });
  host.update({self:{memberId:'me',journey:'taxi'},members:[]});
  await setImmediate();
  assert.equal(host.characterState('mila'), 'ready');
  assert.equal(host.usesStandin('mila'), true);
  assert.equal(host.characterState('iris'), 'failed');
  assert.equal(host.usesStandin('iris'), false);
  host.dispose();
});
