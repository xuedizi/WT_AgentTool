// Isolated room. Skip the long introductions on the server clock, but exercise
// all three pages' controls, WebGL scenes, and background audio elements.
import { introductions } from '../src/lounge-program.js';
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
let offset = 0, browser, path;
const queued = process.argv.includes('--queue');
const auto = process.argv.includes('--auto-hostess');
const concierge = auto || process.argv.includes('--mock-hostess');
const mock = concierge || process.argv.includes('--mock-answer');
const calls = [];
const inputs = [];
const sofaService = mock && createSofaService((dialogue,emit) => {
  const input = {
    packets:0,dialogue,
    request(name,args={}) {
      assert.ok(input.packets>0 && !input.closed);
      emit('speaking');
      emit('thinking');
      emit('reply');
      const result = emit('tool',{name,arguments:JSON.stringify(args)});
      if (!input.closed) {
        emit('reply');
        emit('text',name==='remember_name' ? '林哥，我记住啦。' : '要得，我来安排。');
        emit('audio','AQI=');
        emit('done');
      }
      return result;
    },
    answer(choice) {
      assert.ok(input.packets > 0 && !input.closed);
      emit('speaking');
      emit('thinking');
      emit('tool',{name:'answer_offer',arguments:JSON.stringify({choice})});
    }
  };
  if (dialogue.singleTurn) inputs.push(input);
  if (dialogue.speaker==='hostess') calls.push(input);
  queueMicrotask(() => emit('ready'));
  return {
    greet() {
      emit('text','晚上好，我是安姐。今晚想怎么安排？');
      emit('audio','AQI=');
      emit('done');
    },
    push() { input.packets++; },
    close() { input.closed = true; }
  };
});
const rooms = createRoomService({
  sofaAvailable:()=>mock,
  secureCookies:false, now:() => Date.now() + offset, onRoomChanged:id => realtime.publish(id)
});
const server = createServer((req,res) =>
  req.url.startsWith('/api/') ? rooms.handle(req,res) : handleRequest(req,res));
const realtime = attachRealtime(server,rooms,{sofaService:sofaService || null});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const baseURL = 'http://127.0.0.1:' + server.address().port;
const errors = [];
const button = (page,name) => page.getByRole('button',{name,exact:true});
const view = async page => (await page.request.get(path)).json();
async function send(page,type,payload) {
  const response = await page.request.post(path+'/command',{data:{id:randomUUID(),type,payload}});
  const snap = await response.json();
  assert.ok(response.ok(),type+' '+snap.code);
  return snap;
}
async function enter(url,surname,width) {
  const page = await browser.newPage({baseURL,viewport:{width,height:820}});
  page.on('pageerror',error => errors.push(error.message));
  await page.addInitScript(() => {
    // Observe local speech requests without depending on installed voices.
    window.lines = [];
    window.requests = 0;
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async options => {
      window.requests++;
      const stream = await get(options);
      window.track = stream.getAudioTracks()[0];
      return stream;
    };
    Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class {
      constructor(text) { this.text = text; }
    }});
    Object.defineProperty(window,'speechSynthesis',{value:{
      getVoices:() => [{localService:true,lang:'zh-CN'}],
      speak(line) {
        window.lines.push(line.text);
        setTimeout(() => line.onend?.({type:'end'}),500);
      },
      cancel(){}
    }});
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
      if (this.src.includes('/music/background/')) window.music = this;
      return play.call(this);
    };
  });
  await page.goto(url);
  if (mock) {
    const opt=page.getByRole('checkbox',{name:'安姐到席自动开麦多轮聊天'});
    assert.equal(await opt.isChecked(),false);
    if (auto) await opt.check();
    assert.equal(await page.evaluate(()=>window.requests),0);
    if (auto && width===390 && process.env.KTV_SCREENSHOTS)
      await page.screenshot({path:process.env.KTV_SCREENSHOTS+'/entry.png',fullPage:true});
  }
  await page.getByLabel('贵姓').fill(surname);
  await page.getByLabel('邮箱地址').fill('offer@example.org');
  for (const name of [mock && surname!=='欧阳' ? '进入包间并开麦' : '仅文字进入','开始体验']) await button(page,name).click();
  await page.locator('.lounge-viewport').waitFor();
  if (!path) path = '/api/rooms/' + (await (await page.request.get('/api/me')).json()).roomId;
  await page.getByRole('button',{name:'跳过行车',includeHidden:true}).waitFor({state:'attached'});
  await send(page,'journey.skip',{from:'driving'});
  await send(page,'journey.skip',{from:'driving',to:'seated'});
  return page;
}
// A new listener's play() clears paused before metadata and seeking complete.
const music = (page,paused) => page.waitForFunction(value => {
  const audio = window.music;
  return audio?.paused === value && (value || (audio.readyState >= 3 && !audio.seeking && audio.currentTime > 0));
},paused);
async function ask(page,title) {
  const offer = page.getByRole('region',{name:'安姐问候'});
  const automatic = auto && title!=='欧阳';
  await offer.filter({hasText:automatic ? /百炼 AI 私聊 · 正在听/ : title+'总'}).waitFor();
  await page.waitForFunction(() => {
    const scene = window.BABYLON?.Engine.LastCreatedScene;
    const guide = scene?.getTransformNodeByName('hostess:anchor');
    return guide?.isEnabled() && Math.abs(guide.position.y-.23)<.01;
  });
  const lines = await page.evaluate(() => window.lines.filter(line => line.includes('带佳丽们')));
  assert.equal(lines.length,automatic ? 0 : 1);
  if (!automatic) assert.ok(lines[0].startsWith(title+'总，'));
  if (process.env.KTV_SCREENSHOTS)
    await page.screenshot({path:process.env.KTV_SCREENSHOTS+'/offer-'+title+'.png'});
}
async function answer(page, choice) {
  if (!mock) return button(page,choice==='now' ? '现在带进来' : '等会儿再带').click();
  if (concierge) {
    if (!auto) {
      await button(page,'找安姐聊聊').click();
      await button(page,'同意并呼叫安姐').click();
    }
    await page.getByText(/百炼 AI 私聊 · 正在听/).waitFor();
    await page.waitForTimeout(350);
    const call = calls.at(-1);
    assert.equal(call.dialogue.voice,'Mia');
    assert.equal(await page.evaluate(()=>window.requests),1);
    if (process.env.KTV_SCREENSHOTS)
      await page.screenshot({path:process.env.KTV_SCREENSHOTS+'/hostess-'+page.viewportSize().width+'.png'});
    if (calls.length===1) {
      assert.equal(call.request('remember_name',{nickname:'林哥'}).status,'remembered');
      await page.getByText(/林哥，我记住啦/).waitFor();
      assert.match(call.dialogue.instructions(),/林哥/);
      await page.waitForTimeout(200);
      assert.equal(call.request('send_beer',{count:2}).status,'reserved');
      await page.waitForTimeout(500);
      assert.equal((await view(page)).beerCases.length,3);
    }
    if (calls.length===2) {
      assert.match(call.dialogue.instructions(),/林哥/);
      if (auto) assert.match(call.dialogue.greet(),/稍等/);
    }
    if (calls.length===3) {
      assert.doesNotMatch(call.dialogue.instructions(),/林哥/);
      assert.equal(call.request('recommend').choices.length,2);
      await page.waitForTimeout(300);
    }
    assert.equal(call.request('introduce',{when:choice==='now'?'现在':'稍后'}).status,'reserved');
    await button(page,'结束管家语音').waitFor({state:'hidden'});
    assert.ok(call.closed);
    return;
  }
  await page.getByText(/正在听，请说/).waitFor();
  if (process.env.KTV_SCREENSHOTS && page.viewportSize().width === 390)
    await page.screenshot({path:process.env.KTV_SCREENSHOTS+'/offer-listening.png'});
  await page.waitForTimeout(400);
  assert.deepEqual(await page.evaluate(()=>[window.requests,window.track.enabled]),[1,true]);
  inputs.at(-1).answer(choice);
  await page.waitForFunction(()=>!window.track.enabled);
  assert.ok(inputs.at(-1).closed);
}
async function start(page) {
  await answer(page,'now');
  await music(page,true);
  const snap = await view(page);
  assert.equal(snap.presentation.ownerId,snap.self.memberId);
  return snap;
}
async function choose(page,companionId) {
  const {presentation,serverTime} = await view(page);
  offset += Math.max(0, presentation.greeting.endsAt - serverTime);
  return send(page,'companion.choose',{presentationId:presentation.id,companionId});
}
try {
  browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader',
    '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const a = await enter('/','林',1250);
  await music(a,false);
  await ask(a,'林');
  assert.ok(await button(a,'先不用了').isVisible());
  assert.match(await a.locator('.cast-countdown').textContent(),/秒后收起/);
  await answer(a,'later');
  await button(a,'等会儿再带').waitFor({state:'hidden'});
  const waiting = await view(a);
  assert.ok(waiting.self.castOffer.reminder);
  assert.equal(waiting.background.pausedAt,undefined);
  offset += waiting.self.castOffer.startsAt - waiting.serverTime;
  await send(a,'background.select',{trackId:waiting.background.trackId});
  await button(a,'先不用了').waitFor();
  assert.equal(await button(a,'等会儿再带').isVisible(),false);
  assert.equal(await a.evaluate(() => window.lines.filter(line => line.includes('歇得怎么样')).length),auto ? 0 : 1);
  const first = await start(a);
  const invitation = await (await a.request.post(path + '/invite')).json();
  const b = await enter(invitation.url,'欧阳',390);
  await b.locator('[data-scope]').filter({hasText:'选人中'}).waitFor({state:'attached'});
  assert.equal(await button(b,'现在带进来').isVisible(),false);
  if (queued) {
    await button(b,'房间操作').click();
    await button(b,'排队邀请佳丽').click();
    await button(b,'取消排队').waitFor();
    assert.equal((await view(b)).self.castQueue.position,1);
    await button(b,'取消排队').click();
    await button(b,'排队邀请佳丽').click();
    await button(b,'取消排队').waitFor();
    await button(b,'房间操作').click();
  }
  const next = await choose(a,'iris');
  assert.deepEqual(next.background,first.background);
  if (!queued) await ask(b,'欧阳');
  assert.equal(await b.evaluate(()=>window.requests),0);
  assert.equal(await button(a,'现在带进来').isVisible(),false);
  assert.equal(await b.locator('.room-left').isVisible(),false);
  if (!queued) await button(b,'现在带进来').click();
  await b.getByRole('heading',{name:'安姐带队入场',includeHidden:true}).waitFor({state:'attached'});
  const second = await view(b);
  assert.deepEqual(second.presentation.candidates,Object.keys(introductions).filter(id=>id!=='iris'));
  assert.deepEqual(second.background,first.background);
  await music(a,true);
  assert.ok(await b.evaluate(() => !window.music || window.music.paused));
  const final = await choose(b,'coco');
  assert.ok(final.toast);
  assert.equal(final.background.pausedAt,undefined);
  await Promise.all([a,b].map(page => music(page,false)));
  for (const page of [a,b]) {
    const snap = await view(page);
    const seconds = await page.evaluate(() => window.music.currentTime);
    const expected = (snap.serverTime-snap.background.startedAt)/1000;
    assert.ok(Math.abs(seconds-expected)<1.5, JSON.stringify({seconds,expected}));
  }
  // A shared music pause must leave the current toast and its deadlines intact.
  await button(a,'音乐与声音').click();
  await button(a,'暂停音乐').click();
  await button(a,'音乐与声音').click();
  await Promise.all([a,b].map(page => music(page,true)));
  const paused = await view(b);
  assert.equal(paused.background.manualPaused,true);
  assert.deepEqual(paused.toast,final.toast);
  await button(b,'音乐与声音').click();
  await button(b,'继续播放').click();
  await Promise.all([a,b].map(page => music(page,false)));
  assert.equal((await view(a)).background.pausedAt,undefined);
  await button(b,'音乐与声音').click();
  // Arriving after a completed round must not interrupt a seated pair's chat.
  offset += final.toast.endsAt + 10000 - final.serverTime;
  const late = await (await a.request.post(path + '/invite')).json();
  const c = await enter(late.url,'周',390);
  await music(c,false);
  await ask(c,'周');
  for (const page of [a,b]) {
    assert.equal(await button(page,'现在带进来').isVisible(),false);
    await music(page,false);
  }
  const oldWelcome = (await view(a)).self.welcome;
  const draft = a.getByLabel('回复艾莉');
  if (!mock) {
    if (!await draft.isVisible()) {
      await button(a,'房间操作').click();
      await button(a,'和艾莉聊聊').click();
      await button(a,'房间操作').click();
    }
    await draft.fill('还没发送的话');
  }
  const third = await start(c);
  assert.deepEqual(third.presentation.candidates,Object.keys(introductions).filter(id=>!['iris','coco'].includes(id)));
  await Promise.all([a,b].map(page => music(page,true)));
  const seated = await choose(c,'luna');
  assert.deepEqual(seated.toast.turns.map(t=>t.memberId),[seated.self.memberId,seated.self.memberId]);
  assert.deepEqual((await view(a)).self.welcome,oldWelcome);
  if (!mock) {
    await draft.waitFor();
    assert.equal(await draft.inputValue(),'还没发送的话');
  }
  await Promise.all([a,b,c].map(page => music(page,false)));
  if (concierge) {
    assert.equal(calls.length,3);
    offset += seated.toast.endsAt+20000-seated.serverTime;
    await send(a,'background.select',{trackId:seated.background.trackId});
    await button(a,'房间操作').click();
    await button(a,'呼叫安姐').click();
    await button(a,'同意并呼叫安姐').click();
    await a.getByText(/百炼 AI 私聊 · 正在听/).waitFor();
    await a.waitForTimeout(1900);
    assert.equal(calls.length,4);
    if (auto) assert.equal(inputs.length,0);
    assert.match(calls.at(-1).dialogue.instructions(),/林哥/);
    if (process.env.KTV_SCREENSHOTS)
      await a.screenshot({path:process.env.KTV_SCREENSHOTS+'/hostess-show.png'});
    assert.equal(calls.at(-1).request('arrange_show').status,'reserved');
    await button(a,'结束管家语音').waitFor({state:'hidden'});
    const show = (await view(a)).show;
    assert.equal(show.segments.length,3);
    assert.equal((await view(b)).show.id,show.id);
    assert.equal(await a.evaluate(()=>window.track.enabled),false);
    console.log('PASS simulated private concierge, two deliveries, recommendation, reminders and shared show');
  }
  else if (mock) assert.equal(inputs.length,3);
  if (queued) console.log('PASS queued, cancelled, requeued and promoted in a narrow viewport');
  assert.deepEqual(errors,[]);
  console.log('PASS private offers, reminder, arrivals during and after selection, available cast and synchronized pause/resume');
} finally {
  await browser?.close();
  realtime.close();
  server.close();
  rooms.close();
}
