import test from 'node:test';
import assert from 'node:assert/strict';
import { guideAdvice, guestTitle, address, greetingText, companionOrder, companionReply, toastDialogue } from '../v2/guest-address.js';

test('贵姓支持单姓、复姓、化姓，不重复加总，也不拿邮箱当称呼', () => {
  for (const [input, title] of [[' 张 ', '张总'], ['欧阳', '欧阳总'], ['司马总', '司马总'], ['𠮷', '𠮷总']])
    assert.equal(guestTitle(input), title);
  for (const invalid of ['', null, '   ', '总', '总总', '张总总', '张 三', '王@例.com', '123', '<b>', '一二三四五'])
    assert.equal(guestTitle(invalid), '');
});

test('同一批次按本机称呼问好，兼容旧存档，不改共享台词或骰局数字', () => {
  for (const text of ['老板好！', '您好！']) {
    assert.equal(greetingText('欧阳总', text), '欧阳总好！');
    assert.equal(greetingText('', text), text);
  }
  assert.equal(address('张总', '这边请，给您留好位置了。'), '张总，这边请，给您留好位置了。');
  assert.equal(address('李总', '3 个 6'), '李总，3 个 6');
  assert.equal(address('', '晚上好。'), '晚上好。');
});

test('只给佳丽的实际回复加称呼，跳过、超时、真人结果不算对白', () => {
  const result = { phase:'result', target:'iris', message:'重庆吃火锅。', task:{ type:'truth' } };
  assert.equal(companionReply(result, '林总'), '艾莉 · 林总，重庆吃火锅。');
  assert.equal(result.message, '重庆吃火锅。');
  for (const change of [{ target:'m1' }, { phase:'cancelled' }, { message:'超时跳过挑战' }, { message:'已跳过挑战' }])
    assert.equal(companionReply({ ...result, ...change }, '林总'), '');
});

test('本地中文语音先念称呼再播录音，静音会取消，只有在线音色时只播原录音', async t => {
  const { createCompanionSpeech } = await import('../v2/companion-speech.js');
  const events = [];
  const local = { lang: 'zh-CN', localService: true };
  const remote = { lang: 'zh-CN', localService: false };
  let voices = [remote, local], current;
  globalThis.document = { hidden: false };
  globalThis.window = {
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      getVoices: () => voices,
      speak(line) { current = line; events.push(line.text); },
      cancel() { events.push('cancel'); }
    },
    AudioContext: class {
      state = 'running';
      createGain() { return {gain:{}, connect(){}}; }
      async decodeAudioData() { return {duration:2}; }
      createBufferSource() {
        return { connect(){}, start(){ events.push('mp3'); }, stop(){}, disconnect(){} };
      }
      async close() {}
    }
  };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const fetchClip = t.mock.method(globalThis, 'fetch', async () => new Response('mp3'));
  const speech = createCompanionSpeech();
  speech.unlock();
  const first = speech.play('hostess-welcome', () => 9, '欧阳总');
  assert.equal(current.voice, local);
  assert.equal(current.volume, 0.8);
  assert.deepEqual(events, ['欧阳总']);
  current.onend();
  await first;
  assert.deepEqual(events, ['欧阳总', 'mp3']);
  const interrupted = speech.play('bid-3-6', () => 4, '张总');
  speech.setVolume(0);
  await interrupted;
  await speech.play(null, () => 5, '张总，晚上好。');
  assert.deepEqual(events, ['欧阳总', 'mp3', '张总', 'cancel']);
  speech.setVolume(1);
  voices = [remote];
  await speech.play('roll', () => 4, '李总');
  assert.deepEqual(events, ['欧阳总', 'mp3', '张总', 'cancel', 'mp3']);
  assert.deepEqual(fetchClip.mock.calls.map(c => c.arguments[0]), [
    '/assets/voices/iris/hostess-welcome.mp3', '/assets/voices/iris/bid-3-6.mp3', '/assets/voices/iris/roll.mp3'
  ]);
  speech.dispose();
});

test('佳丽当国王时只对被点到的本人使用称呼', () => {
  const round = { king:'iris', target:'m1', task:{text:'周末最想去哪儿？'} };
  assert.equal(companionOrder(round, 'm1', '林总'), '艾莉 · 林总，周末最想去哪儿？');
  assert.equal(companionOrder(round, 'm2', '张总'), '');
  assert.equal(companionOrder({...round, king:'m2'}, 'm1', '林总'), '');
});

test('安姐和佳丽只在受敬顾客的页面展示称呼，旁观者只看到座号', () => {
  const members = [{ memberId: 'a', slot: 1 }, { memberId: 'b', slot: 2 }];
  for (const speaker of ['hostess', 'luna', 'iris', 'coco', 'beibei']) {
    const turn = { speaker, memberId:'b' };
    const mine = toastDialogue(turn, { members, self:members[1] }, '欧阳总');
    const other = toastDialogue(turn, { members, self:members[0] }, '林总');
    assert.match(mine.text, /^欧阳总，/);
    if (speaker !== 'hostess') {
      assert.equal(mine.text,'欧阳总，晚上好，今晚玩得开心！');
      assert.equal(toastDialogue(turn, {members,self:members[1]}, '').text,'晚上好，今晚玩得开心！');
    }
    assert.match(mine.caption, / · 欧阳总，/);
    assert.match(other.caption, /敬 2 号座/);
    assert.doesNotMatch(JSON.stringify(other), /林总|欧阳总/);
  }
});

test('安姐按本批佳丽的自我介绍询问偏好，只推荐仍在候选中的人', () => {
  const ids = ['luna','iris','coco','beibei'];
  const {options,text} = guideAdvice(ids, null, '王总');
  assert.equal(text,'王总，今晚您想怎么放松？');
  assert.deepEqual(options,['唱老歌','摇骰子','看热舞','挑首歌']);
  for (const [i,topic] of options.entries()) {
    assert.equal(guideAdvice(ids,topic).id, ids[i]);
    assert.equal(guideAdvice(ids.filter(id=>id!==ids[i]),topic).id, undefined);
  }
  assert.deepEqual(guideAdvice(['iris']).options,['摇骰子']);
  assert.match(guideAdvice(['iris'],'摇骰子').text,/艾莉.*骰子/);
});
