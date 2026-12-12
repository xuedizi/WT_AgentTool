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
  let draw;
  const globals = {document:doc, devicePixelRatio:1, matchMedia:()=>({matches:false}),
    ResizeObserver:class {observe() {} disconnect() {}},
    requestAnimationFrame:fn=>{draw=fn;return 1;}, cancelAnimationFrame:()=>{}};
  for (const [key,value] of Object.entries(globals)) {
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>previous ? Object.defineProperty(globalThis,key,previous) : delete globalThis[key]);
  }
  return {head, draw:time=>draw(time)};
}

test('mount, pick, recover and retire an asynchronously created replacement engine', async t => {
  const {head, draw} = mockSceneHost(t);
  const manifest = {version:1,characters:{hostess:{url:'./assets/cast/host-next.glb'}}};
  const calls = [];
  const frameTimes = [];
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
      return {resize:(w,h)=>calls.push([w,h]), render:frame=>{frameTimes.push(frame.time);calls.push(frame.journey);return true;},
        pick:()=> 'taxi', dispose:()=>calls.push('disposed')};
    }
  });
  host.update({self:{memberId:'me',journey:'taxi'},members:[]});
  await setImmediate();
  assert.deepEqual(calls, [[320,240]]);
  draw(100);
  roomTime = 5000;
  draw(150);
  assert.deepEqual(frameTimes, [1, 5], 'the next frame uses a room clock correction without another scene update');
  assert.equal(container.dataset.scene,'ready');
  let boards=0;
  container.addEventListener('ktv-board',()=>boards++);
  const canvas=container.children[0];
  for(const name of ['pointerdown','pointerup']) canvas.dispatchEvent(Object.assign(new Event(name),
    {pointerId:1,pointerType:'mouse',isPrimary:true,button:0,clientX:20,clientY:10}));
  assert.equal(boards,1);
  host.update({self:{journey:'driving'},members:[]});
  assert.ok(head.children.some(link=>link.rel==='preload' && link.href===manifest.characters.hostess.url));
  lose(Error('device lost'));
  await setImmediate();
  host.dispose();
  finishSecond();
  await setImmediate();
  assert.deepEqual(calls, [[320,240],'taxi','taxi','disposed','disposed']);
  assert.ok(head.children.every(link=>link.removed));
});

test('hall lighting can switch during introductions without moving the seated camera', async t => {
  const {draw} = mockSceneHost(t);
  const changes = [];
  const guest = {memberId:'me', slot:1, journey:'seated', avatarId:'suit'};
  const room = {roomId:'hall', members:[guest], self:guest};
  let frame;
  const host = mountScene(new Element(), {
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
