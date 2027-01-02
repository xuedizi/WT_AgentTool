import test from 'node:test';
import assert from 'node:assert/strict';
import { createCompanionAgent } from '../server/companion-agent.js';
import { conversationOnly } from '../server/companion-dialogue.js';
import { introductions, sofaLines } from '../src/lounge-program.js';

test('十一位佳丽的语音私聊只给风格和轮换话题，任何提示都不提供预设台词', () => {
  const openings = new Set();
  const scripts = Object.values(sofaLines).flatMap(lines=>Object.values(lines));
  for (const speaker of Object.keys(introductions)) {
    const {dialogue} = createCompanionAgent({speaker,socialEnabled:true});
    const neighbor = conversationOnly(speaker,false);
    const shared = conversationOnly(speaker,true);
    for (const chat of [dialogue,neighbor]) {
      const first = chat.instructions(0);
      assert.match(first,/第一句.*主动/);
      assert.match(first,/双关.*反转/);
      assert.match(first,/拒绝.*收住/);
      assert.match(first,/性吸引力/);
      assert.match(chat.opening,/陈述句/);
      assert.equal(chat.instructions(1),chat.instructions(1));
      assert.notEqual(chat.instructions(1),chat.instructions(2));
      assert.match(chat.instructions(2),/短答/);
      assert.doesNotMatch(chat.opening,/怎么称呼|想聊什么/);
      for (const prompt of [first,chat.instructions(2),chat.opening,dialogue.prompt(true),dialogue.prompt(false),
        shared.instructions(),dialogue.greet(),dialogue.afterTool('reserved'),dialogue.resumeActions(false)])
        assert.ok(!scripts.some(line=>prompt.includes(line)),speaker);
    }
    openings.add(dialogue.opening);
    assert.match(shared.instructions(),/全包间.*不追问/);
    assert.doesNotMatch(shared.instructions(),/性吸引力|主动撩/);
    assert.deepEqual(neighbor.tools,[]);
    assert.deepEqual(shared.tools,[]);
  }
  assert.equal(openings.size,Object.keys(introductions).length);
  for (const shared of [true,false])
    assert.doesNotMatch(conversationOnly('hostess',shared).instructions(),/双关|调情|暧昧/);
});

test('私聊短答轮换场景和笑话，近期话题按实际回复避开，不带入下一通',()=>{
  for(const speaker of Object.keys(introductions)){
    const {dialogue}=createCompanionAgent({speaker,socialEnabled:true});
    const cues=Array.from({length:8},(_,i)=>dialogue.instructions(i+1));
    for(const pattern of [/灵感「([^」]+)」/,/笑料「([^」]+)」/]){
      const ideas=cues.map(s=>s.match(pattern)?.[1]);
      assert.ok(ideas.every(Boolean),speaker);
      assert.equal(new Set(ideas).size,ideas.length,speaker);
    }
    assert.match(dialogue.instructions(0),/聊什么.*自己选/);
    assert.match(cues[0],/不反问/);
  }
  const a=conversationOnly('coco',false);
  const b=conversationOnly('coco',false);
  a.noteReply('随便聊点什么好呢？');
  assert.match(a.instructions(1),/上次问过/);
  a.noteReply('转身时我想贴着你跳。私密内容');
  assert.match(a.instructions(2),/避开.*舞步/);
  assert.doesNotMatch(a.instructions(2),/私密内容|喜欢快歌|上次问过/);
  assert.doesNotMatch(b.instructions(2),/避开.*舞步/);
  assert.equal(conversationOnly('coco',true).noteReply,undefined);
  b.noteReply('想借你的衬衫当睡衣。');
  assert.equal(b.checkReply('借我穿穿。',true),false);
  b.noteReply('借我穿穿。');
  assert.equal(b.checkReply('衬衫还你，人我扣下了。',true),true);
  assert.equal(b.checkReply('想在你手心写个秘密。',true),false);
});

test('常见报幕、空答和念提示在逐字传输时也能识别，讲完笑话和体贴回应直接保留',()=>{
  const {dialogue}=createCompanionAgent({speaker:'beibei',socialEnabled:true});
  for(const answer of ['嗯，我等你开口。','行，那给你讲个荤段子。','今晚想聊点什么？',
    '嗯，我在呢。','嗯什么呀，是不是害羞了？','想听你心跳的秘密，或者聊聊怎么撩。',
    '哥哥，我想听你讲讲白天的趣事。','你最近有没有遇到什么让你心跳加速的事呀。',
    '哥哥，我最近学会了一个表白方式，想不想听听。',
    '换个场景，这次用衣领说出新的暧昧愿望。','今晚想跟你聊聊生活或者看看电影。']){
    for(let n=1;n<=answer.length;n++)assert.ok(dialogue.checkReply(answer.slice(0,n),false),answer);
    assert.ok(dialogue.checkReply(answer,true),answer);
  }
  for(const answer of ['你想聊点什么我都陪你。','好的，歇会儿。','你说的是哪位？','我给你讲个笑话。没开麦，隔壁听得最清楚。'])
    assert.equal(dialogue.checkReply(answer,true),false,answer);
});

const request = (name,args={}) => ({name,arguments:JSON.stringify(args)});
function ask(agent,item) {
  agent.speaking();
  agent.reply();
  return agent.prepare(item);
}

test('角色按当前称呼即兴开场，更正、忘记与结束只影响当前通话的提示', () => {
  const operations = {myNickname:()=>'小林',setNickname:()=>true};
  const agent = createCompanionAgent({speaker:'coco',socialEnabled:true,operations});
  const {dialogue} = agent;
  assert.match(dialogue.greet(),/明快热络.*小林/);
  assert.equal(ask(agent,request('remember_me',{nickname:'小南'})).status,'remembered');
  assert.match(dialogue.afterTool('remembered'),/小南/);
  assert.doesNotMatch(dialogue.resumeActions(false),/小林/);
  assert.equal(ask(agent,request('forget_me')).status,'forgotten');
  assert.doesNotMatch(dialogue.prompt(true),/小南|小林/);
  ask(agent,request('remember_me',{nickname:'小林'}));
  agent.close();
  assert.doesNotMatch(dialogue.instructions(),/小林/);
  assert.equal(ask(agent,request('remember_me',{nickname:'小南'})),undefined);
});

test('一次发言只允许一次动作，主动续聊没有执行权，提交和计时器互斥', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const trace = [];
  const agent = createCompanionAgent({speaker:'iris',round:'round',
    onDeadline:()=>trace.push('deadline'),operations:{
      reserveAction(round,speaker,name) {
        trace.push([round,speaker,name]);
        return {execute:()=>trace.push('commit'),cancel:()=>trace.push('cancel')};
      }
    }});
  const item = request('dance_solo');
  agent.reply();
  assert.equal(agent.prepare(item),undefined);
  assert.equal(ask(agent,item).status,'reserved');
  agent.commit();
  agent.commit();
  assert.equal(agent.prepare(item),undefined);
  agent.speaking();
  agent.pause();
  agent.reply();
  assert.equal(agent.prepare(item),undefined);
  agent.close();
  t.mock.timers.tick(8001);
  assert.deepEqual(trace,[['round','iris','dance_solo'],'commit']);
});

test('预留中同步离席立即释放刚取得的预留，迟到回执不可执行', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const trace = [];
  const agent = createCompanionAgent({speaker:'luna',onDeadline:()=>trace.push('deadline'),
    operations:{reserveAction() {
      agent.close();
      return {cancel(){trace.push('cancel');},execute(){trace.push('commit');}};
    }}});
  assert.equal(ask(agent,request('dance_solo')),undefined);
  assert.equal(agent.pending,false);
  agent.commit();
  agent.close();
  t.mock.timers.tick(8001);
  assert.deepEqual(trace,['cancel']);
});

test('共享工具定义只读，适配器不能修改其他会话的可用工具和参数校验', () => {
  const open = () => createCompanionAgent({speaker:'beibei',socialEnabled:true});
  const first = open(), second = open();
  const tool = first.dialogue.tools.find(t=>t.function.name==='visit');
  assert.throws(()=>first.dialogue.tools.pop(),TypeError);
  assert.throws(()=>tool.function.parameters.properties.activity.enum.push('其他操作'),TypeError);
  assert.equal(second.dialogue.tools.length,10);
  first.close();
  second.close();
});

test('回座主动接话只限制当次发言，下一轮点名合舞仍核实身份并能接着补座号', () => {
  const trace = [];
  const agent = createCompanionAgent({speaker:'luna',socialEnabled:true,onDeadline:()=>assert.fail(),
    operations:{reserveAction(round,speaker,name,args) {
      trace.push([name,args]);
      if (args.guest==='小周') return {result:{status:'clarify',reason:'unknown'}};
      return {execute(){trace.push('execute');},cancel(){}};
    }}});
  agent.pause();
  const resume = agent.dialogue.resumeActions(false,'敬酒');
  assert.match(resume,/dance_with_guest/);
  assert.match(resume,/identify_guest/);
  assert.match(resume,/仅限本次主动接话/);
  agent.reply();
  const duet = request('dance_with_guest',{target:'可可',guest:'小周'});
  assert.equal(agent.prepare(duet),undefined);
  const clarification = ask(agent,duet);
  assert.equal(clarification.status,'clarify');
  assert.match(agent.dialogue.followUp(),/identify_guest/);
  assert.doesNotMatch(agent.dialogue.followUp(),/小周|座位名单/);
  assert.match(agent.dialogue.afterTool('clarify'),/没认出/);
  assert.equal(ask(agent,request('identify_guest',{guest:'2号座'})).status,'reserved');
  assert.equal(agent.dialogue.followUp(),'');
  agent.commit();
  assert.deepEqual(trace,[['dance_with_guest',{target:'可可',guest:'小周'}],
    ['dance_with_guest',{target:'可可',guest:'2号座'}],'execute']);
  agent.close();
});
