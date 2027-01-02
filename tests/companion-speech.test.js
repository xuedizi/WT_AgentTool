import test from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { diceClip } from '../v2/companion-speech.js';
import { hostessLines, introductions } from '../src/lounge-program.js';
import { ROOM_CAPACITY } from '../src/room-capacity.js';
import { publicAsset } from '../scripts/public-assets.mjs';

test('安姐、原四位佳丽、98 个以内叫骰使用录音，其余用本机朗读', async () => {
  const ids = Object.keys(introductions).filter(id=>!introductions[id].localSpeech);
  assert.equal(ids.length,4);
  const clips = [...Object.keys(hostessLines), ...ids.map(id => 'intro-' + id)];
  for (const type of ['open', 'roll']) clips.push(diceClip({ type }));
  const maxCount = 7 * (ROOM_CAPACITY + ids.length);
  for (let count = 1; count <= maxCount; count++) {
    for (let face = 1; face <= 6; face++) {
      const clip = diceClip({ type: 'bid', subtitle: count + ' 个 ' + face });
      assert.equal(clip, 'bid-' + count + '-' + face);
      clips.push(clip);
    }
  }
  for (const clip of clips) {
    const path = '/assets/voices/iris/' + clip + '.mp3';
    assert.ok(publicAsset(path), path);
    assert.ok((await stat(new URL('..' + path, import.meta.url))).size > 200, path);
  }
  assert.equal(publicAsset('/voice-temp/艾莉.wav'), false);
  for (let count=99;count<=14*ROOM_CAPACITY;count++)
    assert.equal(diceClip({type:'bid',subtitle:count+' 个 6'}),null);
});

test('一至十位佳丽都有可用问好录音，预取后只播放一次，过晚、静音或已取消时跳过', async t => {
  const {createCompanionSpeech, greetingClip} = await import('../v2/companion-speech.js');
  const requests = [], plays = [];
  for (let n=1;n<=10;n++) {
    const url = '/assets/voices/' + greetingClip(n) + '.mp3';
    assert.ok(publicAsset(url));
    assert.ok((await stat(new URL('..'+url,import.meta.url))).size>1000);
  }
  assert.ok(!publicAsset('/assets/voices/greeting/5.mp3'));
  const context = {
    state:'running',
    createGain: () => ({gain:{},connect(){}}),
    decodeAudioData: async () => ({duration:1.45}),
    createBufferSource: () => ({connect(){}, start(...args){ plays.push(args); },stop(){},disconnect(){}}),
    close:async()=>{}
  };
  globalThis.window = {AudioContext:class { constructor(){ return context; } }};
  globalThis.document = {hidden:false};
  t.after(() => {delete globalThis.window; delete globalThis.document;});
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return {ok:!url.endsWith('/3.mp3'),arrayBuffer:async()=>new ArrayBuffer(10)};
  });
  const speech = createCompanionSpeech();
  speech.unlock();
  speech.prepareGreeting(10);
  speech.prepareGreeting(10);
  const clip = greetingClip(10);
  await speech.play(clip,()=>1.5);
  assert.deepEqual(requests,['/assets/voices/greeting/4.mp3']);
  assert.deepEqual(plays,[[0,0,1.45]]);
  await speech.play(clip,()=>.5);
  const cancelled = speech.play(clip,()=>1.5);
  speech.stop();
  await cancelled;
  speech.prepareGreeting(3);
  await speech.play(greetingClip(3),()=>1.5);
  document.hidden = true;
  await speech.play(clip,()=>1.5);
  document.hidden = false;
  speech.setVolume(0);
  await speech.play(clip,()=>1.5);
  assert.equal(plays.length,1);
  speech.dispose();
});

test('碰杯音效只播放一次，独立于祝词，静音、后台和未解锁的碰杯不补播', async t => {
  const {createCompanionSpeech, glassClink} = await import('../v2/companion-speech.js');
  const samples = glassClink(48000);
  assert.equal(samples.length, 39360);
  assert.ok(samples.every(value => Math.abs(value) < 1));
  assert.ok(samples.some(value => Math.abs(value) > .25));
  assert.ok(samples.slice(-2000).every(value => Math.abs(value) < .002));
  const sounds = [], gain = {gain:{},connect(){}};
  const context = {
    state:'running', sampleRate:48000,
    createGain: () => gain,
    createBuffer: () => ({ copyToChannel(data) { assert.deepEqual(data, samples); } }),
    createBufferSource: () => ({
      connect(node) { assert.equal(node, gain); },
      start() { sounds.push(this); },
      stop() { this.stopped = true; },
      disconnect() {}
    }),
    close:async()=>{}
  };
  globalThis.window = {AudioContext:class {constructor(){return context;}}};
  globalThis.document = {hidden:false};
  t.after(() => {delete globalThis.window;delete globalThis.document;});
  const speech = createCompanionSpeech();
  speech.clink('locked');
  speech.unlock();
  speech.clink('locked');
  speech.setVolume(.4);
  speech.clink('first');
  speech.clink('first');
  assert.equal(sounds.length, 1);
  assert.equal(gain.gain.value, .4);
  speech.setVolume(0);
  assert.ok(sounds[0].stopped);
  speech.clink('muted');
  speech.setVolume(.8);
  speech.clink('muted');
  document.hidden = true;
  speech.clink('hidden');
  document.hidden = false;
  speech.clink('hidden');
  context.state = 'suspended';
  speech.clink('suspended');
  context.state = 'running';
  speech.clink('next');
  assert.equal(sounds.length, 2);
  assert.equal(sounds[0].buffer, sounds[1].buffer);
  speech.dispose();
  assert.ok(sounds[1].stopped);
});

test('点名只避开实际台词和短暂回声，字幕、已停止或结束的长场景不再挡住呼叫',async t=>{
  const {createCompanionSpeech}=await import('../v2/companion-speech.js');
  t.mock.timers.enable({apis:['Date'],now:1000});
  let current,line;
  globalThis.window={AudioContext:class {
    state='running';
    createGain(){return {gain:{},connect(){}};}
    createBufferSource(){return current={connect(){},disconnect(){},start(){},stop(){}};}
    async decodeAudioData(){return {duration:2};}
    async close(){}
  }};
  globalThis.document={hidden:false};
  t.mock.method(globalThis,'fetch',async()=>new Response('mp3'));
  const speech=createCompanionSpeech();
  t.after(()=>{speech.dispose(); delete globalThis.window; delete globalThis.document;});
  speech.unlock();
  await speech.play(null,()=>60,'贝贝');
  assert.equal(speech.echo,false);
  await speech.play('intro-beibei',()=>60);
  t.mock.timers.tick(1900);
  assert.ok(speech.echo);
  current.onended();
  assert.ok(speech.echo);
  t.mock.timers.tick(500);
  assert.equal(speech.echo,false);
  window.SpeechSynthesisUtterance=class {};
  window.speechSynthesis={getVoices:()=>[{lang:'zh-CN',localService:true}],speak:l=>{line=l;},cancel(){}};
  const spoken=speech.play(null,()=>60,'请贝贝入座');
  assert.ok(speech.echo);
  line.onend({type:'end'});
  await spoken;
  t.mock.timers.tick(500);
  assert.equal(speech.echo,false);
  await speech.play('intro-beibei',()=>60);
  speech.stop();
  t.mock.timers.tick(500);
  assert.equal(speech.echo,false);
});

test('敬酒问候支持带文字体系的中文音色，称呼只交给本机朗读', async t => {
  const {createCompanionSpeech} = await import('../v2/companion-speech.js');
  const calls = [];
  const voices = [{lang:'zh-CN',localService:false},{lang:'zh-Hans-CN',localService:true}];
  globalThis.window = {
    AudioContext:class {
      state = 'running';
      createGain() { return {gain:{},connect(){}}; }
      async close() {}
    },
    SpeechSynthesisUtterance:class {constructor(text){this.text = text;}},
    speechSynthesis:{getVoices:()=>voices,speak(line){calls.push(line);line.onend({type:'end'});}}
  };
  globalThis.document = {hidden:false};
  const speech = createCompanionSpeech();
  t.after(()=>{speech.dispose();delete globalThis.window;delete globalThis.document;});
  speech.unlock();
  const line = '欧阳总，晚上好，今晚玩得开心！';
  assert.equal(await speech.play(null,()=>4,line),true);
  assert.equal(calls[0].voice,voices[1]);
  assert.equal(calls[0].text,line);
  voices.pop();
  await speech.play(null,()=>4,line);
  assert.equal(calls.length,1);
});
