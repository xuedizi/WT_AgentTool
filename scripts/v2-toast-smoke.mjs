// Two local Chrome contexts, a private in-memory server and a real-time toast.
// Advance only the pre-toast travel and introduction waits.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createRoomService } from '../server/api.js';
import { createSofaService } from '../server/sofa-service.js';
import { attachRealtime } from '../server/realtime.js';
import { handleRequest } from './server-handler.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
let offset = 0, browser;
const rooms = createRoomService({
  sofaAvailable: () => sofaService && !sofaService.status().blocked,
  secureCookies:false, now: () => Date.now() + offset,
  onRoomChanged: id => realtime.publish(id)
});
const server = createServer((req, res) =>
  req.url.startsWith('/api/') ? rooms.handle(req, res) : handleRequest(req, res));
// The optional local fake never opens an external connection.
const solo = process.argv.includes('--mock-solo');
const wake = process.argv.includes('--mock-wake');
const simulate = wake || solo || process.argv.includes('--mock-chat');
const streams = [];
const sofaService = simulate && createSofaService(({speaker,title,recentSolo}, emit, fail) => {
  const stream = {
    speaker, fail, recentSolo, frames:0,
    requestDance(target) {
      return this.request('dance_solo',{target});
    },
    request(name,args) {
      emit('speaking');
      emit('thinking');
      emit('reply');
      return emit('tool',{name,arguments:JSON.stringify(args)});
    },
    resumeActions(skipped) {
      assert.equal(skipped,false);
      this.returnFrames = this.frames;
      emit('reply');
      emit('text',title + '，刚才说到老歌，您喜欢哪一首？');
      emit('done');
    },
    confirmDance() {
      emit('reply');
      emit('text','好呀，我这就去！');
      emit('done');
    },
    greet(line) {
      if (speaker==='hostess') {
        assert.equal(line,'hostess');
        emit('text','我在呢，有什么需要？');
        emit('audio',Buffer.alloc(4800,15).toString('base64'));
        emit('done');
        return;
      }
      assert.equal(line,'林总，晚上好，今晚玩得开心！');
      emit('reply');
      emit('text','林总，平常喜欢我怎么叫您呀？');
      const tone = Int16Array.from({length:4800}, (_,i)=>3000*Math.sin(i*.12));
      for (let i=0;i<5;i++) emit('audio',Buffer.from(tone.buffer).toString('base64'));
      emit('done');
    },
    prompt(opening) {
      if (this !== streams[0]) return;
      emit('reply');
      emit('text',title + '，' + (opening ? '我先聊聊老歌' : '想起一件有趣的事'));
      const tone = Int16Array.from({length:7200}, (_,i)=>3000*Math.sin(i*.12));
      emit('audio',Buffer.from(tone.buffer).toString('base64'));
      emit('done');
    },
    push(audio) {
      if (++this.frames !== 5 || speaker==='hostess') return;
      emit('speaking');
      emit('thinking');
      if (this === streams[0]) return this.prompt(true);
      emit('reply');
      emit('text','收到这段声音了');
      emit('audio',audio);
      emit('done');
    },
    close() { this.closed = true; }
  };
  streams.push(stream);
  queueMicrotask(() => emit('ready'));
  return stream;
});
const realtime = attachRealtime(server, rooms, {sofaService:sofaService || null});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const errors = [];
async function enter(path, surname, width) {
  const page = await browser.newPage({ viewport:{width,height:820}, baseURL:origin });
  page.setDefaultTimeout(16000);
  page.on('pageerror', error => errors.push(error.message));
  // Exercise the show clock without loading music in the browser.
  if (solo) await page.addInitScript(mobile => {
    let tapped = false;
    document.addEventListener('click', event => {
      if (event.isTrusted && event.target.closest('.show-retry')) tapped = true;
    }, true);
    window.Audio = class {
      readyState = 4;
      networkState = 1;
      paused = true;
      position = 0;
      get currentTime() { return this.position; }
      set currentTime(value) {
        if (this.show && !mobile && !window.missedSeek) {
          window.missedSeek = true;
          return;
        }
        this.position = value;
      }
      load() {
        this.show = this.src?.startsWith('/assets/music/');
        if (this.show && mobile) this.readyState = 1;
      }
      removeAttribute() {}
      pause() { this.paused = true; }
      async play() {
        if (this.show && mobile && this.readyState < 3) {
          if (!this.muted || !tapped)
            throw new DOMException('Tap required', 'NotAllowedError');
          this.readyState = 4;
          queueMicrotask(() => this.oncanplay?.());
        }
        this.paused = false;
        if (this.show && !this.muted) window.dancing = true;
      }
    };
  }, width < 500);
  await page.addInitScript(mockSpeech => {
    window.glassHits = window.voiceChunks = window.toastChunks = 0;
    window.localLines = [];
    if (mockSpeech) {
      // Capture requests to local TTS without sending a name to any voice provider.
      Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class {
        constructor(text) { this.text = text; }
      }});
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{localService:true,lang:'zh-CN'}],
        speak(line) {
          window.localLines.push(line.text);
          queueMicrotask(()=>line.onend?.({type:'end'}));
        },
        cancel(){}
      }});
    }
    const connect = AudioBufferSourceNode.prototype.connect;
    AudioBufferSourceNode.prototype.connect = function(dest,...args) {
      if (this.buffer?.sampleRate === 24000 && this.buffer.length === 7200 && !window.chatContext) {
        window.chatContext = this.context;
        const meter = this.context.createAnalyser();
        dest.connect(meter);
        const samples = new Float32Array(meter.fftSize);
        const timer = setInterval(() => {
          meter.getFloatTimeDomainData(samples);
          if (Math.max(...samples) > .02) {
            window.audible = true;
            clearInterval(timer);
          } else if (this.context.state === 'closed') clearInterval(timer);
        },20);
      }
      return connect.call(this,dest,...args);
    };
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.micRequests = 0;
    navigator.mediaDevices.getUserMedia = async options => {
      window.micRequests++;
      const stream = await get(options);
      window.testMic = stream.getAudioTracks()[0];
      return stream;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(...args) {
      const result = start.apply(this, args);
      if (this.buffer?.sampleRate === 24000 && this.buffer.length === 4800) {
        window.toastChunks++;
        window.toastContext = this.context;
      }
      if (this.buffer?.sampleRate === 24000 && [640,7200].includes(this.buffer.length)) window.voiceChunks++;
      if (Math.abs(this.buffer?.duration - .82) < .001 && this.context.state === 'running')
        window.glassHits++;
      return result;
    };
  },simulate);
  await page.goto(path);
  await page.getByLabel('贵姓').fill(surname);
  await page.getByLabel('邮箱地址').fill('toast@example.org');
  assert.equal(await page.evaluate(()=>window.micRequests),0);
  await page.getByRole('button', {name:simulate && width >= 500 ? '进入包间并开麦' : '仅文字进入',exact:true}).click();
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll('.cards img.portrait')];
    return cards.length === 3 && cards.every(card => card.naturalWidth > 0);
  });
  assert.deepEqual(await page.evaluate(()=>[window.micRequests,window.testMic?.enabled]),
    simulate && width > 500 ? [1,false] : [0,undefined]);
  if (width < 500) await page.getByText('都市休闲', { exact:true }).click();
  await page.getByRole('button', {name:'开始体验',exact:true}).click();
  await page.locator('.lounge-viewport').waitFor();
  await page.locator('.lounge-viewport').click({position:{x:12,y:90}});
  return page;
}
try {
  browser = await chromium.launch({channel:'chrome', args:['--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const a = await enter('/', '林', 1160);
  const {roomId} = await (await a.request.get('/api/me')).json();
  const path = '/api/rooms/' + roomId;
  const invitation = await (await a.request.post(path + '/invite')).json();
  const b = await enter(invitation.url, '欧阳', 390);
  async function send(page, type, payload = {}) {
    const response = await page.request.post(path + '/command', {data:{id:randomUUID(),type,payload}});
    const snapshot = await response.json();
    assert.ok(response.ok(), type + ' ' + snapshot.code);
    return snapshot;
  }
  for (const page of [a,b]) {
    await page.getByRole('button',{name:'跳过行车',includeHidden:true}).waitFor({state:'attached'});
    await send(page,'journey.skip',{from:'driving'});
    await send(page,'journey.skip',{from:'driving',to:'seated'});
  }
  const seated = await (await a.request.get(path)).json();
  offset += seated.table.endsAt - seated.serverTime;
  for (const [page, companionId] of [[b,'beibei'], [a,'luna']]) {
    const { presentation, serverTime } = await send(page, 'presentation.start');
    offset += presentation.readyAt - serverTime;
    const chosen = await send(page, 'companion.choose', {presentationId:presentation.id, companionId});
    if (page === b) assert.equal(chosen.toast, null);
    else assert.equal(chosen.toast.turns.length, 4);
  }
  // Arrival may already have spoken the guest's title. Check only toast speech here.
  const beforeToast = await a.evaluate(() => window.localLines.length);
  let count = 0;
  for (const [speaker, target] of [['安姐',a], ['安姐',b], ['露娜',a], ['贝贝',b]]) {
    if (simulate && speaker === '贝贝') {
      await a.getByText('露娜 · 林总，我先聊聊老歌').waitFor({timeout:4500});
      assert.ok((await (await a.request.get(path)).json()).toast);
      assert.deepEqual(await a.evaluate(()=>[window.micRequests,window.testMic.enabled]),[1,true]);
      await a.waitForFunction(() => window.audible);
      assert.ok(await a.evaluate(start => window.toastChunks === 5 && window.toastContext === window.chatContext &&
        !window.localLines.slice(start).some(line => line === '林总' || line === '林总，晚上好，今晚玩得开心！'), beforeToast));
      await a.evaluate(() => window.chatContext.suspend());
      await a.getByRole('button',{name:'恢复佳丽声音'}).click();
      await a.waitForFunction(() => window.chatContext.state === 'running');
    }
    await Promise.all([a,b].map(async page => {
      if (simulate && speaker === '贝贝' && page === a) return;
      const mine = target === page;
      const role = mine ? speaker : speaker + '（敬 ' + (target === a ? 1 : 2) + ' 号座）';
      const prefix = role + ' · ' + (mine ? (page === a ? '林总，' : '欧阳总，') : '');
      const cue = page.locator('.scene-subtitle').filter({hasText:prefix});
      const partner = speaker !== '安姐';
      const line = '晚上好，今晚玩得开心！';
      const spoken = () => page.evaluate(text => window.localLines.filter(s=>s.endsWith(text)),line);
      const before = await spoken();
      if (partner) {
        const recipient = mine ? '您' : (target === a ? 1 : 2) + ' 号座的客人';
        // The room panel collapses during the toast.
        await page.locator('.room-intro h2').filter({hasText:speaker + '向' + recipient + '敬酒'}).waitFor({state:'attached'});
      } else await cue.waitFor();
      for (const phase of ['clink', 'sip']) {
        await page.waitForFunction(phase => {
          const B = window.BABYLON, scene = B?.Engine.LastCreatedScene;
          const glasses = ['toast-glass', 'toast-guest-glass'].map(id => scene?.getTransformNodeByName(id));
          if (!glasses.every(glass => glass?.isEnabled())) return false;
          const rims = glasses.map(glass => B.Vector3.TransformCoordinates(
            new B.Vector3(0, .147, 0), glass.getWorldMatrix()));
          const distance = B.Vector3.Distance(...rims);
          const upright = glasses.map(glass => glass.getDirection(B.Axis.Y).y);
          return phase === 'clink' ? Math.abs(distance - .088) < .003 && upright.every(y => y > .98)
            : distance > .18 && upright.every(y => y < .69);
        }, phase, { timeout: 4800 });
        assert.equal(await cue.isVisible(), !partner, speaker + ' ' + phase);
        if (partner) assert.deepEqual(await spoken(),before);
        if (process.env.KTV_SCREENSHOTS) {
          const device = page === a ? 'desktop' : 'mobile';
          await page.screenshot({path:process.env.KTV_SCREENSHOTS + '/' + speaker + '-' +
            (target === a ? 1 : 2) + '-' + device + '-' + phase + '.png'});
        }
      }
      await cue.waitFor();
      assert.doesNotMatch(await cue.innerText(), page === a ? /欧阳总/ : /林总/);
      if (partner) {
        assert.equal(await cue.innerText(),prefix + (simulate && speaker === '露娜' && mine ? '平常喜欢我怎么叫您呀？' : line));
        if (simulate && speaker === '露娜' && mine) {
          assert.deepEqual(await spoken(),before);
          assert.equal(await a.evaluate(()=>window.testMic.enabled),false);
          assert.ok(streams.every(stream=>stream.frames === 0));
        } else if (simulate) assert.deepEqual(await spoken(),[...before,(mine ? '欧阳总，' : '') + line]);
      }
      const stats = await page.evaluate(() => {
        const scene = BABYLON.Engine.LastCreatedScene;
        const guests = scene.transformNodes.filter(n => /^member-.*:model$/.test(n.name) && n.isEnabled());
        return [guests.length, window.glassHits];
      });
      assert.deepEqual(stats, [2, count + 1 - (page === b && count >= 2 ? 2 : 0)], speaker + ' ' + prefix);
    }));
    count++;
    if (speaker === '安姐' && target === b) {
      await b.reload();
      await b.locator('.lounge-viewport').click({position:{x:12,y:90}});
    }
  }
  await a.getByRole('button',{name:'房间操作', exact:true}).click();
  await a.getByRole('button',{name:'娱乐中心', exact:true}).waitFor();
  const after = await (await b.request.get(path)).json();
  assert.equal(after.toast, null);
  assert.equal(after.sofa.slot, 2);
  if (!simulate) await a.getByText('安姐起身离席', {exact:true}).waitFor();
  await a.getByRole('button',{name:'房间操作', exact:true}).click();
  if (process.env.KTV_SCREENSHOTS) {
    for (const [i,delay] of [300, 1700, 2150, 1100].entries()) {
      await a.waitForTimeout(delay);
      await a.screenshot({path:process.env.KTV_SCREENSHOTS + '/exit-' + i + '.png'});
    }
  }
  await Promise.all([a,b].map(async (page, i) => {
    const chat = page.getByRole('region',{name:'沙发聊天'});
    await chat.waitFor();
    assert.match(await chat.innerText(), i ? /贝贝 · 欧阳总/ : /露娜 · 林总/);
    assert.doesNotMatch(await chat.innerText(), i ? /林总/ : /欧阳总/);
    await page.waitForFunction(() => {
      const guide = window.BABYLON.Engine.LastCreatedScene.getTransformNodeByName('hostess:anchor');
      return !guide?.isEnabled();
    });
    if (process.env.KTV_SCREENSHOTS)
      await page.screenshot({path:process.env.KTV_SCREENSHOTS + '/chat-' + i + '.png'});
  }));
  if (wake) {
    const button = (page,name) => page.getByRole('button',{name,exact:true});
    const greeted = async (page,other) => {
      const offer = page.getByRole('region',{name:'安姐问候'});
      await offer.filter({hasText:'我在呢，有什么需要？'}).waitFor();
      await page.waitForFunction(()=>window.BABYLON.Engine.LastCreatedScene.getTransformNodeByName('hostess:anchor')?.isEnabled());
      assert.equal(await other.getByRole('region',{name:'安姐问候'}).count(),0);
      assert.equal(streams.at(-1).speaker,'hostess');
      await page.waitForFunction(()=>window.testMic.enabled);
      assert.equal(await page.evaluate(()=>window.micRequests),1);
    };
    await a.getByText(/喊「安姐」转接管家/).waitFor();
    streams[0].request('call_hostess',{words:'安姐！'});
    await greeted(a,b);
    assert.ok(streams[0].closed);
    await button(a,'结束管家语音').click();
    await a.waitForFunction(()=>window.testMic.readyState==='ended');
    // Isolated local pulses exercise the real worklet without recording a person.
    await b.evaluate(()=>{
      window.sentChat=[];
      const send=WebSocket.prototype.send;
      WebSocket.prototype.send=function(data) {
        if (typeof data==='string' && data.includes('chat.')) window.sentChat.push(JSON.parse(data).type);
        return send.call(this,data);
      };
      navigator.mediaDevices.getUserMedia=async ()=>{
        window.micRequests++;
        const ctx=new AudioContext();
        const dest=ctx.createMediaStreamDestination();
        window.testMic=dest.stream.getAudioTracks()[0];
        window.pulse=(reverse=false)=>{
          const tone=ctx.createOscillator();
          tone.frequency.setValueAtTime(reverse ? 2500 : 330,ctx.currentTime);
          tone.frequency.linearRampToValueAtTime(reverse ? 330 : 2500,ctx.currentTime+.6);
          tone.connect(dest);
          tone.start();
          tone.stop(ctx.currentTime+.6);
        };
        return dest.stream;
      };
    });
    await button(b,'设置「安姐」语音唤醒').click();
    const check=b.getByRole('checkbox',{name:/同意本机待命/});
    assert.equal(await check.isChecked(),false);
    assert.ok(await button(b,'开始设置').isDisabled());
    assert.equal(await b.evaluate(()=>window.micRequests),0);
    if (process.env.KTV_SCREENSHOTS) await b.screenshot({path:process.env.KTV_SCREENSHOTS+'/wake-terms.png'});
    await check.check();
    await button(b,'开始设置').click();
    await b.getByText(/请喊一声/).waitFor();
    await b.evaluate(()=>window.pulse());
    await b.getByText(/请再喊/).waitFor();
    await b.evaluate(()=>window.pulse());
    await b.getByText(/本机待命，喊/).waitFor();
    await b.evaluate(()=>window.pulse(true));
    await b.waitForTimeout(1200);
    assert.deepEqual(await b.evaluate(()=>window.sentChat),[]);
    assert.equal(streams.length,2);
    if (process.env.KTV_SCREENSHOTS) await b.screenshot({path:process.env.KTV_SCREENSHOTS+'/wake-idle.png'});
    await b.evaluate(()=>window.pulse());
    await greeted(b,a);
    assert.deepEqual(await b.evaluate(()=>window.sentChat.slice(0,2)),['chat.start','chat.listen']);
    await b.getByText(/本机待命，喊/).waitFor();
    await b.evaluate(()=>window.pulse());
    await greeted(b,a);
    await button(b,'结束管家语音').click();
    await b.waitForFunction(()=>window.testMic.readyState==='ended');
    assert.ok(streams.every(stream=>stream.closed));
    assert.equal((await (await b.request.get(path)).json()).revision,after.revision);
    assert.deepEqual(errors,[]);
    console.log('PASS private transfer, local opt-in, no standby frames, wake, timeout, second wake and hangup');
  } else if (solo) {
    const button = (page,name) => page.getByRole('button',{name,exact:true});
    const command = (page,type) => page.request.post(path + '/command',{data:{id:randomUUID(),type}});
    for (const type of ['show.solo','show.duet','show.rotation','companion.visit']) assert.equal((await command(a,type)).status(),400);
    await button(b,'开启语音').click();
    await b.getByText(/收到这段声音了/).waitFor();
    assert.equal(streams[0].requestDance('可可'),undefined);
    assert.equal(streams[0].requestDance('贝贝').status,'reserved');
    assert.equal(streams[1].requestDance(),undefined);
    assert.equal((await command(b,'show.request')).status(),409);
    assert.equal((await command(b,'dice.start')).status(),409);
    streams[0].confirmDance();
    await button(b,'播放演出声音').click();
    assert.equal(await a.evaluate(()=>window.missedSeek),true);
    for (const page of [a,b]) {
      await page.waitForFunction(own => own ? window.testMic.readyState === 'live' && !window.testMic.enabled
        : window.testMic.readyState === 'ended',page === a);
      const room = await (await page.request.get(path)).json();
      assert.equal(room.show.solo,true);
      assert.equal(room.show.facingSlot,1);
      assert.deepEqual(room.show.segments.map(s=>s.companionId),['beibei']);
      await page.waitForFunction(() => {
        const scene = BABYLON.Engine.LastCreatedScene;
        const node = scene.getTransformNodeByName('beibei:anchor');
        const dancer = node?.getAbsolutePosition();
        const spot = scene.getLightByName('stage-spot');
        return window.dancing && spot?.isEnabled() && dancer && Math.abs(dancer.x) < .5 &&
          Math.abs(dancer.y) < .01 && Math.abs(dancer.z - 1.96) < .25 && Math.abs(spot.position.z - 3.41) < .01 &&
          Math.abs(node.rotation.y + Math.atan2(5.03,10.68-1.96)) < .2;
      });
      if (process.env.KTV_SCREENSHOTS)
        await page.screenshot({path:process.env.KTV_SCREENSHOTS + '/aisle-' + (page === a ? 'desktop' : 'mobile') + '.png'});
    }
    assert.ok(!streams[0].closed && streams[1].closed);
    assert.equal(await b.getByText(/好呀，我这就去/).count(),0);
    const frozen = streams[0].frames;
    await button(a,'已静音，回座后自动开麦 · 结束语音').waitFor();
    await a.getByText(/刚才说到老歌/).waitFor({timeout:33000});
    assert.equal(await b.getByText(/刚才说到老歌/).count(),0);
    assert.equal(streams[0].returnFrames,frozen);
    assert.equal(streams.length,2);
    assert.equal(await button(a,'继续语音').count(),0);
    await a.waitForFunction(()=>window.testMic.enabled);
    assert.equal(await a.evaluate(()=>window.micRequests),1);
    assert.equal(await b.evaluate(()=>window.micRequests),1);
    assert.equal(await button(b,'继续语音').count(),0);
    assert.equal(await button(b,'开启语音').count(),1);
    const observer = await (await b.request.get(path)).json();
    assert.equal(observer.self.soloReturn,undefined);
    assert.equal(observer.self.actionReturn,undefined);
    assert.equal((await (await a.request.get(path)).json()).self.actionReturn.activity,'贝贝的独舞');
    await a.waitForTimeout(400);
    assert.ok(streams[0].frames>frozen);
    const before = (await (await a.request.get(path)).json()).background;
    assert.equal(streams[0].request('change_music',{song:'下一首'}).status,'reserved');
    streams[0].confirmDance();
    await a.waitForTimeout(850);
    const changed = (await (await b.request.get(path)).json()).background;
    assert.notEqual(changed.startedAt,before.startedAt);
    assert.equal(streams[0].request('visit',{target:'贝贝',activity:'敬酒'}).status,'reserved');
    streams[0].confirmDance();
    await a.waitForFunction(()=>!window.testMic.enabled);
    const visit = await (await a.request.get(path)).json();
    assert.equal(visit.toast.turns[0].memberId,visit.self.memberId);
    assert.equal(visit.toast.turns[0].speaker,'beibei');
    await a.waitForFunction(()=>window.testMic.enabled && window.testMic.readyState==='live');
    assert.equal(await a.evaluate(()=>window.micRequests),1);
    assert.equal(streams[0].request('end_chat',{}).status,'reserved');
    streams[0].confirmDance();
    await a.waitForFunction(()=>window.testMic.readyState==='ended');
    assert.deepEqual(errors,[]);
    console.log('PASS solo reservation, two viewers, muted mic, private topic and automatic voice resume (simulated provider and music)');
  } else {
    if (simulate) {
      const button = (page,name) => page.getByRole('button',{name,exact:true});
      assert.equal(streams.length,1);
      assert.equal(await a.getByRole('textbox',{name:'回复露娜'}).count(),0);
      assert.equal(await button(a,'同意并开麦').count(),0);
      await a.getByText('露娜 · 林总，想起一件有趣的事').waitFor({timeout:20000});
      await a.waitForFunction(() => window.voiceChunks === 2);
      assert.equal(streams[0].speaker,'luna');
      assert.equal(await b.getByText(/我先聊聊老歌|想起一件有趣的事/).count(),0);
      assert.equal(await b.evaluate(()=>window.voiceChunks),0);
      assert.ok(await a.locator('.voice-controls button', {hasText:'佳丽语音中'}).isDisabled());
      await button(a,'切换到预设聊天').click();
      assert.ok(await a.evaluate(() => window.testMic.readyState === 'ended'));
      await button(a,'切换到 AI 语音').click();
      await button(a,'开启语音').click();
      await a.waitForFunction(() => window.voiceChunks === 3);
      assert.ok(streams[0].closed);
      await button(b,'开启语音').click();
      await b.waitForFunction(() => window.voiceChunks === 1);
      assert.equal(streams[2].speaker,'beibei');
      streams[2].fail('quota');
      for (const page of [a,b]) {
        await page.getByText(/免费额度已用完/).waitFor();
        assert.ok(await page.evaluate(() => window.testMic.readyState === 'ended'));
        assert.equal(await button(page,'开启语音').count(),0);
        await button(page,'切换到预设聊天').click();
      }
      assert.ok(streams.every(stream=>stream.closed));
      console.log('PASS browser audio, private replies, mode switching and free-tier shutdown (simulated provider)');
    }
    const entry = a.getByRole('textbox',{name:'回复露娜'});
    assert.equal(await a.getByRole('button',{name:'经典老歌'}).count(),0);
    await entry.fill('撩我一下');
    await entry.press('Enter');
    await a.getByText(/林总，情歌我会唱/).waitFor();
    assert.equal(await b.getByText(/撩我一下|情歌我会唱/).count(),0);
    await entry.fill('我还是更喜欢听老歌');
    await entry.press('Enter');
    await a.getByRole('region',{name:'沙发聊天'}).filter({hasText:'前奏一响'}).waitFor();
    if (process.env.KTV_SCREENSHOTS)
      await a.screenshot({path:process.env.KTV_SCREENSHOTS + '/chat-reply.png'});
    await entry.fill('今天加班累坏了');
    await a.getByRole('button',{name:'发送',exact:true}).click();
    await a.getByText(/林总，辛苦啦/).waitFor();
    assert.equal(await b.getByText(/加班累坏了|辛苦啦/).count(),0);
    const mobile = b.getByRole('textbox',{name:'回复贝贝'});
    await mobile.fill('今晚想听快歌');
    await b.getByRole('button',{name:'发送',exact:true}).click();
    await b.getByText(/欧阳总，一听到这样的鼓点/).waitFor();
    await mobile.fill('别撩了');
    await b.getByRole('button',{name:'发送',exact:true}).click();
    await b.getByText(/欧阳总，好，不逗你了/).waitFor();
    assert.equal(await a.getByText(/别撩了|不逗你了/).count(),0);
    await b.getByRole('button',{name:'先歇会儿'}).click();
    await b.getByRole('region',{name:'沙发聊天'}).waitFor({state:'hidden'});
    assert.equal((await (await b.request.get(path)).json()).revision, after.revision);
    for (const page of [a,b]) await page.waitForFunction(() =>
      ['toast-glass', 'toast-guest-glass'].every(name =>
        !window.BABYLON.Engine.LastCreatedScene.getTransformNodeByName(name).isEnabled()));
    assert.deepEqual(errors, []);
    console.log('PASS two guests, reverse selection, four synchronized toasts, departure and private sofa replies');
  }
} finally {
  await browser?.close();
  realtime.close();
  server.close();
  rooms.close();
}
