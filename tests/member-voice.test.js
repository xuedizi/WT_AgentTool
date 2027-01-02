import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { VoiceSession } from '../src/voice.js';

function setup(t) {
  const original = globalThis.document;
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
  globalThis.document = {
    body: { append() {} },
    createElement: () => Object.assign(new EventTarget(), {
      setAttribute() {}, remove() {}, play: async () => {}, paused: false
    })
  };
  const events = [];
  const media = new VoiceSession({onStatus() {}, onSpeaking: (id, active) => events.push([id, active])});
  media.PeerConnection = class { connectionState = 'connected'; close() {} };
  const attach = (peer, getStats) => {
    const track = Object.assign(new EventTarget(), { kind:'audio', muted:false, readyState:'live' });
    peer.pc.ontrack({streams:[{}], track, receiver: {getStats}});
    return track;
  };
  function create(id, getStats) {
    const peer = media.makePeer(id, 'session', true);
    attach(peer, getStats);
    return peer;
  }
  t.mock.timers.enable({apis:['setTimeout']});
  t.after(() => media.setMonitoring(false));
  const tick = async ms => { t.mock.timers.tick(ms); await setImmediate(); };
  return {media, events, create, attach, tick};
}

function report(audioLevel, packetsReceived = 1) {
  return new Map([
    ['local', {type:'media-source',kind:'audio',audioLevel:1}],
    ['video', {type:'inbound-rtp',kind:'video',audioLevel:1}],
    ['remote', {type:'inbound-rtp',kind:'audio',audioLevel,packetsReceived}]
  ]);
}

test('本机总音量与单成员音量相乘，静音独立，换轨与语音重连保留，离席清除', t => {
  const {media, create, attach} = setup(t);
  media.setMemberMix('a', {volume:.25, muted:true});
  const a = create('a'), b = create('b');
  assert.equal(a.audio.volume, .2);
  assert.equal(a.audio.muted, true);
  assert.equal(b.audio.volume, .8);
  assert.equal(b.audio.muted, false);
  media.setVolume(.4);
  assert.equal(a.audio.volume, .1);
  assert.equal(a.audio.muted, true);
  assert.equal(b.audio.volume, .4);
  media.setMemberMix('a', {muted:false});
  assert.equal(a.audio.volume, .1);
  assert.equal(a.audio.muted, false);
  media.setMemberMix('a', {volume:0});
  assert.equal(a.audio.muted, true);
  media.setMemberMix('a', {volume:2});
  assert.equal(a.audio.volume, .4);
  assert.equal(a.audio.muted, false);
  media.setMemberMix('a', {volume:.5, muted:true});
  attach(a);
  assert.equal(a.audio.muted, true);
  media.closePeer('a');
  const restored = create('a');
  assert.equal(restored.audio.volume, .2);
  assert.equal(restored.audio.muted, true);
  media.retainMembers(new Set(['b']));
  assert.ok(!media.peers.has('a'));
  const fresh = create('a');
  assert.equal(fresh.audio.volume, .4);
  assert.equal(fresh.audio.muted, false);
});

test('展示接收中的真人发言，低音量与冻结统计不持续点亮，允许多人同时发言', async t => {
  const {media, events, create, tick} = setup(t);
  let packets = 0, level = .1;
  const a = create('a', async () => report(level, ++packets));
  create('b', async () => report(.2));
  await tick(1000);
  assert.equal(packets, 0);
  media.setMonitoring(true);
  await tick(250);
  assert.deepEqual(events, [['a',true],['b',true]]);
  level = .001;
  await tick(100);
  assert.equal(events.length, 2);
  for (let i = 0; i < 6; i++) await tick(100);
  assert.deepEqual(events.slice(2), [['a',false],['b',false]]);
  level = .15;
  await tick(250);
  assert.deepEqual(events.at(-1), ['a',true]);
  media.setMemberMix('a', {muted:true});
  assert.deepEqual(events.at(-1), ['a',false]);
  const before = packets;
  await tick(500);
  assert.equal(packets, before);
  media.setMemberMix('a', {muted:false});
  await tick(250);
  assert.deepEqual(events.at(-1), ['a',true]);
  a.track.muted = true;
  a.track.dispatchEvent(new Event('mute'));
  assert.deepEqual(events.at(-1), ['a',false]);
  a.track.muted = false;
  a.track.dispatchEvent(new Event('unmute'));
  await tick(250);
  assert.deepEqual(events.at(-1), ['a',true]);
  media.setVolume(0);
  assert.deepEqual(events.at(-1), ['a',false]);
});

test('阻止播放和旧统计都不能触发发言提示，关面板和离场清理定时器', async t => {
  const {media, events, create, attach, tick} = setup(t);
  let resolve, calls = 0;
  const peer = create('a', () => new Promise(r => { resolve = r; }));
  media.setMonitoring(true);
  await tick(250);
  peer.audio.play = async () => { throw Error('blocked'); };
  attach(peer, async () => { calls++; return report(1); });
  resolve(report(1));
  await tick(500);
  assert.deepEqual(events, []);
  assert.equal(calls, 0);
  peer.audio.play = async () => {};
  await media.resume();
  await tick(250);
  assert.deepEqual(events, [['a',true]]);
  media.setMonitoring(false);
  assert.deepEqual(events.at(-1), ['a',false]);
  const before = calls;
  await tick(3000);
  assert.equal(calls, before);
  media.setMonitoring(true);
  await tick(250);
  media.closePeer('a');
  assert.deepEqual(events.at(-1), ['a',false]);
  const after = calls;
  await tick(3000);
  assert.equal(calls, after);
});

test('只读远端音频能量，缺失统计或临时异常不影响播放与静音', async t => {
  const {media, events, create, tick} = setup(t);
  let i = 0;
  const a = create('a', async () => {
    if (++i === 1) throw Error('stats unavailable');
    const rows = report(undefined, i);
    Object.assign(rows.get('remote'), {totalSamplesDuration:i, totalAudioEnergy:i * .04});
    return rows;
  });
  const b = create('b', async () => report(undefined));
  media.setMonitoring(true);
  await tick(0);
  await tick(200);
  assert.deepEqual(events, []);
  await tick(200);
  assert.deepEqual(events, [['a',true]]);
  assert.equal(a.audio.muted, false);
  assert.equal(b.audio.muted, false);
  media.setMemberMix('b', {muted:true});
  assert.ok(b.audio.muted);
  a.track.dispatchEvent(new Event('ended'));
  assert.deepEqual(events.at(-1), ['a',false]);
});

test('收起后过期统计无法点亮新一轮提示，断连立即清除', async t => {
  const {media, events, create, tick} = setup(t);
  let resolve, calls = 0;
  const a = create('a', () => ++calls === 1 ? new Promise(r => {resolve=r;}) : report(calls === 2 ? 0 : .3, calls));
  media.setMonitoring(true);
  await tick(0);
  media.setMonitoring(false);
  media.setMonitoring(true);
  resolve(report(.25));
  await tick(0);
  assert.deepEqual(events, []);
  await tick(200);
  assert.deepEqual(events, [['a',true]]);
  a.pc.connectionState = 'disconnected';
  media.syncMonitor(a);
  assert.deepEqual(events.at(-1), ['a',false]);
  await tick(500);
  assert.equal(calls, 3);
});

test('浏览器拒绝设置音量时仍可静音，独立于总音量控件', async t => {
  const {media, create} = setup(t);
  let limited = 0;
  media.onVolumeLimited = () => limited++;
  const a = create('a');
  Object.defineProperty(a.audio, 'volume', {get: () => 1, set() { throw Error('read-only'); }});
  media.setMemberMix('a', {volume:.35, muted:true});
  assert.equal(a.audio.muted, true);
  media.setMemberMix('a', {muted:false});
  assert.equal(a.audio.muted, false);
  assert.equal(limited, 1);
});
