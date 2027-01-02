import test from 'node:test';
import assert from 'node:assert/strict';
import { createMusicLevel, mountBackgroundPlayer } from '../src/background-player.js';
import { backgroundTracks } from '../src/background-catalog.js';
import { backgroundAt, firstBackground } from '../src/background-timeline.js';

test('a late listener resolves the same song and offset across playlist boundaries', () => {
  const last = backgroundTracks.at(-1);
  const anchor = { trackId: last.id, startedAt: 1000 };
  const elapsed = last.durationMs + 1270;
  const cycle = backgroundTracks.reduce((sum, track) => sum + track.durationMs, 0);
  assert.equal(new Set(backgroundTracks.map(t => t.id)).size, 40);
  assert.deepEqual(backgroundAt(anchor, 1000 + elapsed + cycle * 4), { track: backgroundTracks[0], offsetMs: 1270 });
});

test('rooms start with all 20 energetic songs before the existing English playlist', () => {
  const opening = firstBackground(1000);
  assert.equal(opening.trackId, 'destroyer');
  const priority = backgroundTracks.slice(0, 20);
  assert.ok(priority.every(track => !['jamendo-112820', 'jamendo-158415'].includes(track.album)));
  const boundary = 1000 + priority.reduce((sum, track) => sum + track.durationMs, 0);
  assert.equal(backgroundAt(opening, boundary - 1).track.id, priority.at(-1).id);
  assert.equal(backgroundAt(opening, boundary).track.id, 'i-will-not-let-you-let-me-down');
  const selected = { trackId: 'crazy-glue', startedAt: 3500 };
  assert.equal(backgroundAt(selected, 5500).offsetMs, 2000);
});

function playerFixture(t, send = async () => {}, deferred = false) {
  const previous = globalThis.Audio;
  let audio;
  globalThis.Audio = class {
    constructor() { audio = this; }
    paused = true;
    readyState = 1;
    currentTime = 0;
    pause() { this.paused = true; }
    async play() { this.paused = false; }
  };
  t.after(() => { if (previous) globalThis.Audio = previous; else delete globalThis.Audio; });
  const nodes = {};
  const root = { classList:{add(){}}, querySelector:key=>nodes[key]??={dataset:{}} };
  const clock = {now:1000};
  const player = mountBackgroundPlayer(root, send, ()=>clock.now, deferred);
  return {player, audio, nodes, clock, root};
}

test('曲目信息默认收起，暂停中换曲同步完整歌名、作者和来源，离席后收起', t => {
  const {player, root, nodes} = playerFixture(t);
  assert.match(root.innerHTML, /<details class="track-info">[\s\S]*data-source[\s\S]*CC BY 3.0[\s\S]*<\/details>/);
  player.update(firstBackground(1000));
  assert.equal(nodes['[data-track]'].textContent, 'Destroyer');
  assert.equal(nodes['[data-source]'].textContent, 'Vitne');
  assert.equal(nodes['[data-scope]'].textContent, '');
  const info = nodes['.track-info'];
  info.open = true;
  player.update({trackId:'warmachine', startedAt:2000, pausedAt:2000, manualPaused:true});
  assert.equal(info.open, true);
  assert.equal(nodes['[data-track]'].textContent, 'Warmachine');
  assert.equal(nodes['[data-source]'].textContent, 'Shearer');
  assert.equal(nodes['[data-source]'].href, 'https://archive.org/details/jamendo-121486');
  player.update(null);
  assert.equal(info.open, false);
});

test('手动暂停等待快照，失败可重试，选人和演出继续独立控制播放', async t => {
  const commands = [];
  const request = Promise.withResolvers();
  const {player, audio, nodes, clock} = playerFixture(t, type => {
    commands.push(type);
    if (commands.length === 1) return request.promise;
  });
  const opening = firstBackground(clock.now);
  clock.now += 4300;
  player.update(opening);
  const button = nodes['[data-pause]'];
  const pending = button.onclick();
  button.onclick();
  assert.deepEqual(commands, ['background.pause']);
  assert.equal(audio.paused, false);
  request.reject(new Error('offline'));
  await pending;
  assert.equal(button.disabled, false);
  assert.match(nodes['[role=status]'].textContent, /重试/);
  await button.onclick();
  const frozen = {...opening, pausedAt:clock.now, manualPaused:true};
  player.update(frozen);
  assert.equal(button.textContent, '继续播放');
  assert.equal(audio.paused, true);
  clock.now += 12000;
  player.update({...frozen, castPaused:true});
  assert.equal(button.textContent, '选完续播');
  await button.onclick();
  player.update({...opening, pausedAt:frozen.pausedAt});
  assert.equal(button.disabled, true);
  assert.equal(audio.paused, true);
  assert.deepEqual(commands, ['background.pause','background.pause','background.resume']);
  const resumed = firstBackground(clock.now - 4300);
  player.update(resumed, true);
  assert.equal(audio.paused, true);
  player.update(resumed);
  assert.equal(audio.paused, false);
  assert.equal(audio.currentTime, 4.3);
  assert.equal(button.textContent, '暂停音乐');
});

for (const manual of [true,false]) {
  test('场景初始化时延后背景音乐，' + (manual ? '允许手动提前播放' : '按当前时间恢复'), t => {
    const {player, audio, nodes, clock, root} = playerFixture(t, undefined, true);
    assert.equal(root.hidden, true);
    player.update(firstBackground(clock.now));
    assert.equal(audio.src, undefined);
    assert.equal(root.hidden, false);
    assert.equal(nodes.progress.value, 0);
    nodes.input.oninput({target: {value: '37'}});
    assert.equal(audio.volume, 0.37);
    assert.equal(nodes['[data-level]'].textContent, '37%');
    clock.now += 4000;
    if (manual) nodes['[data-listen]'].onclick();
    else player.resume();
    assert.equal(audio.paused, false);
    assert.equal(audio.currentTime, 4);
    assert.equal(nodes.progress.value, 4000 / backgroundTracks[0].durationMs);
    const paused = {...firstBackground(1000), pausedAt:clock.now};
    player.update(paused);
    assert.equal(audio.paused, true);
    clock.now += 300000;
    player.update(paused);
    assert.equal(audio.paused, true);
    assert.equal(nodes.progress.value, 4000 / backgroundTracks[0].durationMs);
    assert.match(nodes['[data-scope]'].textContent, /选人中/);
    player.update(firstBackground(clock.now-4000), true);
    assert.equal(audio.paused, true, '演出中保持本机暂停');
    player.update(firstBackground(clock.now-4000));
    assert.equal(audio.paused, false);
    assert.equal(audio.currentTime, 4);
    nodes['[data-listen]'].onclick();
    player.update({...firstBackground(clock.now-4000), pausedAt:clock.now});
    player.update(firstBackground(clock.now-4000));
    player.resume();
    assert.equal(audio.paused, true);
    player.update(null);
    assert.equal(root.hidden, true);
  });
}

test('点名时仅压低本机背景音乐，结束后恢复用户指定音量和静音',t=>{
  const {player,audio,nodes}=playerFixture(t);
  const anchor=firstBackground(1000);
  player.update(anchor);
  nodes.input.oninput({target:{value:'40'}});
  player.update(anchor,false,true);
  assert.equal(audio.volume,.1);
  assert.equal(audio.paused,false);
  nodes.input.oninput({target:{value:'28'}});
  assert.equal(audio.volume,.07);
  player.update(anchor);
  assert.equal(audio.volume,.28);
  nodes.input.oninput({target:{value:'0'}});
  player.update(anchor,false,true);
  player.update(anchor);
  assert.equal(audio.volume,0);
});

test('设备忽略或拒绝媒体音量时，背景音乐只通过独立增益送到扬声器',()=>{
  for (const throws of [false,true]) {
    const audio={get volume(){return 1;},set volume(value){if (throws) throw Error('unsupported');}};
    const speakers={}, edges=[];
    const gain={gain:{},connect:target=>edges.push(target)};
    const context={
      destination:speakers,
      createGain:()=>gain,
      createMediaElementSource:element=>{assert.equal(element,audio);return {connect:target=>edges.push(target)};}
    };
    const level=createMusicLevel(audio,.4,()=>context);
    assert.equal(gain.gain.value,.4);
    level.duck(true);
    assert.equal(gain.gain.value,.1);
    level.setVolume(.28);
    assert.equal(gain.gain.value,.07);
    level.duck(false);
    assert.equal(gain.gain.value,.28);
    level.setVolume(0);
    level.duck(true);
    assert.equal(gain.gain.value,0);
    assert.deepEqual(edges,[gain,speakers]);
  }
});

test('无法调节媒体音量也没有 Web Audio 时，只在通话或零音量时静音',()=>{
  const audio={get volume(){return 1;}};
  const level=createMusicLevel(audio,.18);
  level.duck(true);
  assert.equal(audio.muted,true);
  level.setVolume(1);
  level.duck(false);
  assert.equal(audio.muted,false);
  level.setVolume(0);
  level.duck(true);
  level.duck(false);
  assert.equal(audio.muted,true);
});
