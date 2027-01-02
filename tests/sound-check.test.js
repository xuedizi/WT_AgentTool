import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { mountSoundCheck } from '../v2/sound-check.js';

function setup(t, capture) {
  const nodes = [], contexts = [];
  const createElement = () => {
    const node = {append() {}, setAttribute() {}};
    nodes.push(node);
    return node;
  };
  class Context {
    constructor() { contexts.push(this); }
    resume() {}
    createAnalyser() { return {getByteTimeDomainData(bytes) { bytes.fill(150); }}; }
    createMediaStreamSource() { return {connect: target => { this.target = target; }}; }
    createOscillator() { return {connect() {},start() {},stop() {}}; }
    createGain() { return {connect() {},gain:{value:0}}; }
    close() { this.closed = true; }
  }
  for (const [key,value] of Object.entries({
    AudioContext:Context, document:{createElement}, navigator:{mediaDevices:{getUserMedia:capture}}
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>old ? Object.defineProperty(globalThis,key,old) : delete globalThis[key]);
  }
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  const check = mountSoundCheck(createElement());
  return {contexts, check, find: text => nodes.find(n => n.textContent?.includes(text)), nodes};
}

function stream() {
  const track = Object.assign(new EventTarget(), {stop() { this.stopped = true; }});
  return {track, getTracks:()=>[track], getAudioTracks:()=>[track]};
}

test('扬声器测试不采集，麦克风测试只连分析器，五秒后释放设备', async t => {
  const local = stream();
  let requests = 0;
  const {contexts, find, nodes} = setup(t, async () => { requests++; return local; });
  find('测试扬声器').onclick();
  await setImmediate();
  t.mock.timers.tick(1200);
  assert.ok(contexts[0].closed);
  assert.equal(requests, 0);
  find('测试麦克风').onclick();
  await setImmediate();
  t.mock.timers.tick(100);
  assert.ok(contexts[1].target.getByteTimeDomainData);
  assert.ok(nodes.some(n => n.value > 0));
  t.mock.timers.tick(5000);
  assert.ok(local.track.stopped && contexts[1].closed);
  assert.ok(find('检测到声音'));
});

test('取消后才授权也会停轨，权限拒绝可重试，已有通话不重复申请或误关麦', async t => {
  const late = stream(), live = stream();
  let resolve, requests = 0;
  const {check, contexts, find} = setup(t, async () => {
    if (++requests === 1) return new Promise(r => { resolve = r; });
    throw new DOMException('blocked', 'NotAllowedError');
  });
  find('测试麦克风').onclick();
  await setImmediate();
  check.stop();
  resolve(late);
  await setImmediate();
  assert.ok(late.track.stopped && contexts[0].closed);
  find('测试麦克风').onclick();
  await setImmediate();
  assert.ok(find('权限'));
  check.setStream(live);
  find('查看电平').onclick();
  await setImmediate();
  check.stop();
  assert.equal(requests, 2);
  assert.ok(!live.track.stopped && contexts.at(-1).closed);
});

test('设备中断和测试超时释放采集，迟到的授权不启动测试', async t => {
  const local = stream(), late = stream();
  let resolve, requests = 0;
  const {contexts, find} = setup(t, () => ++requests === 1 ? local : new Promise(r => { resolve = r; }));
  find('测试麦克风').onclick();
  await setImmediate();
  local.track.dispatchEvent(new Event('ended'));
  assert.ok(find('麦克风已断开'));
  assert.ok(local.track.stopped && contexts[0].closed);
  find('测试麦克风').onclick();
  await setImmediate();
  t.mock.timers.tick(15000);
  assert.ok(find('测试超时'));
  resolve(late);
  await setImmediate();
  assert.ok(late.track.stopped && contexts[1].closed);
});

test('设备无法启动时给出排查与重试提示，不误报拒绝授权', async t => {
  const {contexts,find} = setup(t,async () => { throw new DOMException('busy','NotReadableError'); });
  await find('测试麦克风').onclick();
  assert.ok(find('设备占用'));
  assert.ok(find('重试'));
  assert.ok(!find('权限'));
  assert.ok(contexts[0].closed);
});
