import test from 'node:test';
import assert from 'node:assert/strict';
import { createShowPlayer } from '../v2/show-player.js';

function fixture(performerReady) {
  let time = 0;
  const reports = [];
  const audio = { paused: true, currentTime: 0, readyState: 0, load() {}, pause() { this.paused = true; },
    removeAttribute() {}, async play() { this.paused = false; } };
  const player = createShowPlayer(audio, { performerReady, now: () => time, reportReady: async data => reports.push(data) });
  const segment = { startsAt: 0, kioskAt: 2800, walkAt: null, danceAt: 34600, endsAt: 60000,
    trackId: 'night', audioAsset: '/night.mp3', durationMs: 24000, audioOffsetMs: 40000 };
  const tick = t => { time = t; player.update('show', segment, time); };
  return { player, audio, reports, segment, tick };
}

test('loads during the walk, confirms the sought cue, and waits until the return walk ends to play', async () => {
  const {player,audio,reports,segment,tick} = fixture();
  tick(0);
  assert.equal(audio.src, '/night.mp3');
  tick(5000);
  assert.equal(player.view(segment,5000).walkAt,null);
  audio.readyState = 1; tick(5100);
  assert.equal(audio.currentTime,40);
  audio.seeking = true; audio.readyState = 3; tick(5200);
  assert.deepEqual(reports,[]);
  audio.seeking = false; tick(5300); tick(5400);
  assert.deepEqual(reports,[{showId:'show',trackId:'night'}]);
  Object.assign(segment, {walkAt:5500,danceAt:7300,endsAt:32500});
  tick(6000); assert.equal(audio.paused,true);
  tick(7300); await Promise.resolve();
  assert.equal(audio.paused,false);
  assert.equal(player.view(segment,7350).waitingForPlayback,false);
});

test('a slower device stays at the kiosk, walks back, then joins the current beat', async () => {
  const {player,audio,reports,segment,tick} = fixture();
  tick(0); Object.assign(segment,{walkAt:3500,danceAt:5300,endsAt:30500});
  tick(6200); assert.equal(player.view(segment,6200).walkAt,null);
  audio.readyState=3; tick(6400); tick(6450);
  const leaving = player.view(segment,6500);
  assert.ok(leaving.walkAt>=6400 && leaving.danceAt>=8200);
  assert.equal(audio.paused,true); assert.equal(reports.length,0);
  tick(8300); await Promise.resolve(); tick(8350);
  assert.equal(audio.paused,false); assert.ok(Math.abs(audio.currentTime-43)<0.2);
  assert.equal(player.view(segment,8350).danceAt,5300);
});

test('a skipped track never plays and leaving releases its media', () => {
  const {player,audio,segment,tick} = fixture();
  tick(0); audio.readyState=4; segment.skipped=true; tick(33000);
  assert.equal(audio.paused,true);
  player.dispose();
  assert.equal(audio.oncanplay,null);
});

test('a device that never buffered follows the exit from the kiosk when peers finish', () => {
  const {player,segment,tick} = fixture();
  tick(0); Object.assign(segment,{walkAt:3500,danceAt:5300,endsAt:30500});
  tick(29400);
  const exit = player.view(segment,29400);
  assert.equal(exit.skipped,true);
  assert.equal(exit.returnAt,29300);
});

test('refresh during the dance joins the current excerpt and permission denial holds the dancer', async () => {
  const {player,audio,reports,segment,tick} = fixture();
  Object.assign(segment,{walkAt:3500,danceAt:5300,endsAt:30500});
  let deny = true;
  audio.play = async () => {
    if (deny) throw Object.assign(new Error(),{name:'NotAllowedError'});
    audio.paused = false;
  };
  tick(8800); audio.readyState = 3; tick(8900); tick(8950);
  assert.equal(player.view(segment,8950).walkAt,8950);
  assert.equal(audio.paused,true);
  tick(10800);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(player.error,'permission');
  assert.equal(player.view(segment,10800).waitingForPlayback,true);
  assert.equal(audio.currentTime,45.5);
  deny = false; player.retry();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(player.view(segment,10800).waitingForPlayback,false);
  assert.deepEqual(reports,[]);
});

test('older room snapshots cannot send uninvited performers to the foreground player', async () => {
  const { invitedShow } = await import('../src/lounge-program.js');
  const iris = { companionId: 'iris', startsAt: 1000, endsAt: 2000 };
  const legacy = { id: 'evening', segments: [{companionId:'luna',startsAt:0,endsAt:1000},iris] };
  const members = [{ journey:'seated', companionId:'iris' }];
  assert.deepEqual(invitedShow(legacy,members).segments,[iris]);
  assert.equal(invitedShow(legacy,[]),null);
  const current = { ...legacy, segments:[iris] };
  assert.equal(invitedShow(current,members),current);
});

test('audio stops on the return boundary even when a restored segment has no excerpt duration', async () => {
  const { player, audio, segment, tick } = fixture();
  delete segment.kioskAt;
  delete segment.durationMs;
  Object.assign(segment, { danceAt: 3000, returnAt: 6500, endsAt: 7800 });
  audio.readyState = 4;
  tick(0);
  tick(50);
  tick(3000);
  await Promise.resolve();
  assert.equal(audio.paused, false);
  tick(6499);
  assert.equal(audio.paused, false);
  tick(6500);
  assert.equal(audio.paused, true);
  player.dispose();
});

test('slow media uses a full local walk, then the room beat until the shared exit', async () => {
  const { player, audio, segment, tick } = fixture();
  Object.assign(segment, { walkAt: 3500, danceAt: 5300, endsAt: 30500, bpm: 120 });
  tick(0);
  const at = t => player.phaseAt(segment, t);
  assert.equal(at(2799).phase, 'approach-console');
  assert.equal(at(2800).phase, 'select-song');
  audio.readyState = 3;
  tick(6400);
  tick(6450);
  assert.equal(at(6450).phase, 'walk-to-stage');
  assert.equal(at(7350).progress, 0.5);
  assert.equal(at(8249).phase, 'walk-to-stage');
  assert.equal(at(8250).phase, 'wait-for-playback');
  tick(8250);
  await Promise.resolve();
  assert.equal(at(8250).phase, 'dance');
  assert.equal(at(8250).danceElapsedMs, 2950);
  assert.equal(audio.currentTime, 42.95);
  assert.equal(at(29300).phase, 'exit-stage');
  assert.equal(at(29900).progress, 0.5);
  assert.equal(at(30500).phase, 'ended');
  player.dispose();
});

test('a late listener sees the local wait and walk without announcing an act already in progress', async () => {
  const { songCaption } = await import('../v2/show-phase.js');
  const { sceneFrame } = await import('../v2/scene-frame.js');
  const { player, audio, segment, tick } = fixture();
  Object.assign(segment, { companionId: 'iris', walkAt: 3500, danceAt: 5300, endsAt: 30500,
    title: '晚场', announcement: '表演开始', bpm: 120 });
  const singer = { memberId: 'owner', slot: 1, journey: 'seated', companionId: 'iris' };
  const room = { self: singer, members: [singer], show: { id: 'show', segments: [segment] } };
  const at = t => {
    const phase = player.phaseAt(segment, t);
    const frame = sceneFrame(room, t, null, player.phaseAt);
    return { phase, caption: songCaption(phase, '阿梨'), actor: frame.people.find(p => p.id === 'iris') };
  };
  tick(6000);
  assert.equal(at(6000).phase.announcing, false);
  assert.match(at(6000).caption, /点播/);
  assert.equal(at(6000).actor.action, 'selectSong');
  audio.readyState = 3;
  tick(6410);
  tick(6450);
  assert.match(at(7350).caption, /走向舞区/);
  assert.equal(at(7350).actor.action, 'walk');
  assert.match(at(8250).caption, /等待音乐/);
  assert.equal(at(8250).actor.action, 'idle');
  tick(8250);
  await Promise.resolve();
  assert.equal(at(8250).caption, segment.announcement);
  assert.equal(at(8250).actor.actionTime, 2.95);
  assert.equal(at(8250).actor.choreo.beat, 11.8 * Math.PI);
  assert.match(at(29300).caption, /表演已结束/);
  assert.equal(at(29300).actor.action, 'walk');
});

test('舞者未就绪只预缓冲，其他端开始后按本机就绪时间离台并追上房间节拍', async () => {
  let ready = false;
  const {audio, reports, segment, tick, player} = fixture(id => id === 'iris' && ready);
  segment.companionId = 'iris';
  tick(0);
  audio.readyState = 4;
  tick(1000);
  tick(3200);
  assert.equal(audio.currentTime,40);
  assert.deepEqual(reports,[]);
  Object.assign(segment,{walkAt:3500,danceAt:5300,endsAt:30500});
  tick(6400);
  assert.equal(audio.paused,true);
  ready = true;
  tick(6500);
  assert.equal(player.view(segment,6500).walkAt,6500);
  tick(8400);
  await Promise.resolve();
  assert.equal(audio.paused,false);
  assert.ok(Math.abs(audio.currentTime - 43.1) < .1);
  assert.deepEqual(reports,[]);
});

test('首次定位被忽略后重试，直到片段可播才让独舞离开点歌台', async () => {
  const { player, audio, segment, reports, tick } = fixture();
  tick(0);
  audio.readyState = 1;
  tick(100);
  // The initial metadata exposed a duration but no usable seek range.
  audio.currentTime = 0;
  audio.readyState = 3;
  tick(200);
  assert.equal(audio.currentTime, 0, 'do not seek on every event');
  tick(2800);
  assert.equal(audio.currentTime, 40);
  assert.deepEqual(reports, []);
  audio.seeking = true;
  tick(3000);
  assert.deepEqual(reports, []);
  audio.seeking = false;
  audio.onseeked();
  assert.deepEqual(reports, [{ showId:'show', trackId:'night' }]);
  Object.assign(segment, {walkAt:3450, danceAt:5250, endsAt:30450});
  tick(3450);
  assert.equal(player.phaseAt(segment,3450).phase, 'walk-to-stage');
  assert.equal(audio.paused, true);
  tick(5250);
  await Promise.resolve();
  assert.equal(player.phaseAt(segment,5250).phase, 'dance');
});

test('手机停在元数据时静音唤醒加载，收到可播事件后暂停并校准，抵达舞区才出声', async () => {
  const { player, audio, segment, reports, tick } = fixture();
  const starts = [];
  audio.muted = false;
  audio.play = async () => { starts.push(audio.muted); audio.paused = false; };
  tick(0);
  audio.readyState = 1;
  audio.networkState = 1;
  tick(100);
  tick(2800);
  tick(3000);
  assert.deepEqual(starts, [true]);
  assert.deepEqual(reports, []);
  audio.readyState = 3;
  audio.currentTime = 40;
  audio.oncanplay();
  assert.equal(audio.paused, true);
  assert.equal(audio.muted, false);
  assert.equal(reports.length, 1);
  Object.assign(segment, {walkAt:3450, danceAt:5250, endsAt:30450});
  tick(5000);
  assert.equal(audio.paused, true);
  tick(5250);
  await Promise.resolve();
  assert.deepEqual(starts, [true, false]);
  assert.equal(player.phaseAt(segment,5250).phase, 'dance');
});

test('预加载需要手势时可在点歌台恢复，跳段后迟到的播放回调不能影响下一首', async () => {
  const { player, audio, segment, reports, tick } = fixture();
  const pending = Promise.withResolvers();
  let attempts = 0;
  audio.muted = false;
  audio.networkState = 1;
  audio.play = async () => {
    assert.equal(audio.muted,true);
    if (++attempts === 1) throw Object.assign(new Error(), {name:'NotAllowedError'});
    return pending.promise;
  };
  tick(0);
  tick(3000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(player.error,'permission');
  assert.equal(audio.muted,false);
  assert.deepEqual(reports,[]);
  player.retry();
  assert.equal(attempts,2);
  segment.skipped = true;
  tick(32800);
  assert.equal(audio.muted,false);
  player.update('next',{...segment,skipped:false,trackId:'other'},34000);
  pending.reject(new Error('old media'));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!player.error);
  assert.deepEqual(reports,[]);
});

test('网络缓冲过久可手动重试，未点击时仍能自行就绪，等待模型不提示歌曲故障', () => {
  let ready = false;
  const { player, audio, reports, tick } = fixture(() => ready);
  audio.networkState = 2;
  tick(0);
  tick(7500);
  assert.equal(player.error, 'stalled');
  assert.equal(audio.paused, true);
  audio.readyState = 4;
  tick(8000);
  tick(8100);
  assert.ok(!player.error);
  assert.equal(reports.length, 0);
  ready = true;
  tick(8400);
  assert.equal(reports.length, 1);
});

test('手动重载取消挂起的静音请求，原曲重新定位后才确认一次', async () => {
  const { player, audio, reports, tick } = fixture();
  let loads = 0;
  const pending = Promise.withResolvers();
  audio.muted = false;
  audio.networkState = 1;
  audio.load = () => { loads++; audio.readyState = 0; audio.currentTime = 0; };
  audio.play = () => pending.promise;
  tick(0);
  tick(1600);
  assert.equal(audio.muted,true);
  tick(6200);
  player.retry();
  assert.equal(loads,2);
  assert.equal(audio.muted,false);
  pending.reject(new Error('interrupted'));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!player.error);
  audio.readyState = 4;
  tick(6300);
  assert.equal(audio.currentTime,40);
  assert.deepEqual(reports,[]);
  tick(6500);
  tick(6600);
  assert.deepEqual(reports,[{showId:'show',trackId:'night'}]);
});

test('无法调节音量时，演出静音预加载期间开关麦只改变加载结束后的静音状态',()=>{
  for (const muted of [true,false]) {
    const {player,audio,tick}=fixture();
    player.setMuted(!muted);
    tick(0);
    audio.readyState=audio.networkState=1;
    tick(2800);
    player.setMuted(muted);
    assert.equal(audio.muted,true);
    audio.readyState=3;
    audio.currentTime=40;
    audio.oncanplay();
    assert.equal(audio.muted,muted);
  }
});
