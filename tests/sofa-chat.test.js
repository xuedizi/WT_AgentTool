import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatLine, exitDuration, sofaStep, presetReply } from '../v2/sofa-chat.js';
import { sceneFrame } from '../v2/scene-frame.js';
import { changleLayout, defaultLayout } from '../src/scene-layout.js';
import { introductions } from '../src/lounge-program.js';

const members = ['luna','iris','coco','beibei'].map((companionId,i) => ({
  memberId:'m'+i, slot:i+1, companionId, chosenAt:100, avatarId:'suit', journey:'seated'
}));
const sofa = {id:'round', startsAt:50000, slot:4};
const snap = {roomId:'room', members, self:members[0], sofa};
const start = sofa.startsAt + exitDuration(sofa.slot);
const scene = (room, now, local, layout = changleLayout) =>
  sceneFrame(room, now, null, undefined, layout, '全厅', undefined, undefined, local);

test('末杯期间安姐仍在最后受敬席，随后从原坐垫起身，穿过月洞，离场后不再显示', () => {
  const turns = [
    {speaker:'hostess', memberId:'m3', startsAt:40000, endsAt:45000},
    {speaker:'beibei', memberId:'m3', startsAt:45000, endsAt:50000}
  ];
  const toasting = {...snap, sofa:null, toast:{id:sofa.id, turns, endsAt:50000}};
  const guide = frame => frame.people.find(p => p.id === 'hostess');
  const seated = guide(scene(toasting, 49000));
  assert.ok(seated.seated);
  assert.deepEqual(guide(scene(snap,50000)).position, seated.position);
  assert.ok(guide(scene(snap,50400)).sitAmount < 1);
  assert.equal(guide(scene(snap,50400)).sitAmount, .5);
  assert.ok(guide(scene(snap,52000)).walking);
  assert.ok(guide(scene(snap,start-1)).position[2] > 15.7);
  assert.ok(!guide(scene(snap,start)));
  assert.ok(!guide(scene(snap,start+60000)));
  for (const layout of [changleLayout, defaultLayout]) {
    for (const slot of [1,2,3,9,10]) {
      const room = {...snap,sofa:{...sofa,slot}};
      for (let age=0;age<exitDuration(slot);age+=250) {
        const frame = scene(room,sofa.startsAt+age,null,layout);
        assert.equal(frame.people.filter(p=>p.id==='hostess').length,1);
        assert.ok([...frame.eye,...frame.target,...guide(frame).position].every(Number.isFinite));
      }
    }
  }
});

test('每对都在同一张沙发，只有本席主动搭话，回复触发顾客手势和佳丽回应', () => {
  const questions = new Set();
  for (const self of members) {
    const room = {...snap, self};
    const prompt = sofaStep(room, start);
    assert.equal(prompt.speaker, self.companionId);
    questions.add(prompt.text);
    assert.match(chatLine(prompt,'欧阳总').caption, / · 欧阳总，/);
    const frame = scene(room,start+100);
    for (const m of members) {
      const guest = frame.people.find(p=>p.id==='member-'+m.memberId);
      const partner = frame.people.find(p=>p.id===m.companionId);
      assert.ok(guest.seated && partner.seated);
      assert.ok(Math.hypot(...guest.position.map((v,i)=>v-partner.position[i])) < .62);
      assert.equal(!!partner.active, m===self);
    }
    assert.equal(prompt.options,undefined);
    const reply = {id:sofa.id, reply:presetReply(prompt,'我很喜欢老歌',start+2000)};
    const answer = sofaStep(room,start+2450,reply);
    assert.equal(chatLine(answer,'林总',start+2450).caption, '我 · 我很喜欢老歌');
    assert.match(chatLine(answer,'林总',start+3000).caption, / · 林总，/);
    const pair = scene(room,start+2450,reply).people;
    assert.equal(pair.find(p=>p.id==='member-'+self.memberId).chatGesture,1);
    assert.equal(sofaStep(room,start+3000,reply).phase,'reply');
    assert.match(answer.text,/老歌/);
    assert.notEqual(answer.text,presetReply(prompt,'讲个笑话',start+2000).text);
    assert.equal(sofaStep(room,start+3000).phase,'ask');
  }
  assert.equal(questions.size,4);
});

test('聊天不抢占游戏或邀请，错过不重放，暂停和重新聊天仅作用于当前轮次', () => {
  for (const state of [{show:{}},{presentation:{}},{preparation:{}},{toast:{}},
    {dice:{phase:'bidding'}},{party:{round:{deadline:start+4000}}},{sofa:null}])
    assert.equal(sofaStep({...snap,...state},start),null);
  assert.equal(sofaStep(snap,start+20000).phase,'idle');
  assert.equal(sofaStep(snap,start+40000).phase,'ask');
  assert.equal(sofaStep(snap,start+40000,{id:sofa.id,paused:true}).phase,'idle');
  assert.equal(sofaStep(snap,start+40000,{id:'other',paused:true}).phase,'ask');
  assert.equal(sofaStep(snap,start+80000).phase,'idle');
  assert.equal(sofaStep(snap,start+80000,{id:sofa.id,restart:start+80000}).phase,'ask');
  assert.equal(sofaStep({...snap,self:{journey:'seated'}},start).phase,'watch');
});

test('AI 模式无预设回答，发言者跟随麦克风与回放，切换后使用预设问题', () => {
  const local = {id:sofa.id, mode:'voice', live:{start,status:'speaking',active:true}};
  const step = sofaStep(snap,start+300,local);
  assert.equal(step.phase,'voice');
  assert.equal(step.options,undefined);
  const actor = id => scene(snap,start+300,local).people.find(p=>p.id===id);
  assert.ok(actor('member-m0').active);
  assert.ok(!actor('luna').active);
  local.live = {start,status:'reply',talking:true,active:true};
  assert.ok(actor('luna').active);
  assert.ok(!actor('member-m0').active);
  local.mode = 'preset';
  assert.equal(sofaStep(snap,start+300,local).phase,'ask');
});

test('随意输入仅在本页匹配，支持追问、安静退出、否定和未知话题，不冒充顾客发言', () => {
  const step = sofaStep(snap,start);
  const reply = text => presetReply(step,text,start+2000);
  assert.equal(reply('   '),null);
  assert.match(reply('你叫什么名字？').text,/露娜/);
  const likes = members.map(self=>presetReply(sofaStep({...snap,self},start),'你平时喜欢什么？',start).text);
  assert.equal(new Set(likes).size,4);
  assert.match(reply('忙完了，好累').text,/辛苦/);
  assert.doesNotMatch(reply('不开心').text,/高兴/);
  assert.doesNotMatch(reply('我不喜欢老歌').text,/我也喜欢/);
  const joke = reply('讲个笑话吧');
  assert.notEqual(presetReply(joke,'再来一个',start+8000).text,joke.text);
  const unknown = reply('<b>我家猫最近胖了</b>');
  assert.doesNotMatch(chatLine(unknown,'林总',start+3600).text,/我家猫|<b>/);
  const quiet = {id:step.id,reply:reply('让我们安静一会儿')};
  assert.equal(sofaStep(snap,start+40000,quiet).phase,'idle');
  const drafting = {id:step.id,editing:step};
  assert.equal(sofaStep(snap,start+44000,drafting),step);
  assert.equal(sofaStep({...snap,show:{}},start+44000,drafting),null);
  assert.equal(sofaStep(snap,start+44000,{...drafting,id:'old'}).answer,undefined);
});

test('开麦前只在本机按角色搭话，预设答复后顺着话题再说一句，输入中和想安静时不催', () => {
  const local = {id:sofa.id,mode:'voice'};
  const offer = sofaStep(snap,start,local);
  const later = sofaStep(snap,start+40000,local);
  assert.notEqual(offer.text,later.text);
  assert.equal(later.status,'offer');
  assert.equal(later.active,undefined);
  const first = sofaStep(snap,start);
  const reply = presetReply(first,'我今天加班了',start);
  const state = {id:sofa.id,reply};
  assert.match(sofaStep(snap,reply.end,state).text,/吃过饭/);
  assert.equal(sofaStep(snap,reply.end,{...state,editing:reply}),reply);
  assert.equal(sofaStep(snap,reply.end+20000,state).phase,'idle');
  const quiet = presetReply(first,'先安静一会儿',start);
  assert.equal(sofaStep(snap,quiet.end+10,{...state,reply:quiet}).phase,'idle');
});

test('十一位佳丽各有开场、续句和调情回应，主动追问比冷场续聊更大胆', () => {
  const cast = Object.keys(introductions);
  const lines = new Set();
  for (const companionId of cast) {
    const room = {...snap,self:{...snap.self,companionId}};
    const first = sofaStep(room,start);
    const follow = sofaStep(room,start+40000);
    const reply = presetReply(first,'别太正经，撩我一下',start);
    for (const {text} of [first,follow,reply]) {
      assert.ok(text && text.length <= 35,companionId);
      lines.add(text);
    }
    const more = presetReply(reply,'继续',start+1000);
    assert.notEqual(more.text,reply.text);
    const idle = sofaStep(room,reply.end,{id:reply.id,reply});
    assert.notEqual(idle.text,more.text);
  }
  assert.equal(lines.size,cast.length*3);
});

test('预设开场主动表达，连续短答时能再带出不同话题，不用反问催客人', () => {
  for (const companionId of Object.keys(introductions)) {
    const first = sofaStep({...snap,self:{...snap.self,companionId}},start);
    for(const intro of ['嗯','晚上好']) {
      let step=first;
      const lines=[first.text];
      for (const msg of [intro,'嗯','继续','那你继续说呀','好呀，你再说点别的']) {
        step=presetReply(step,msg,start);
        lines.push(step.text);
      }
      assert.equal(new Set(lines).size,6,companionId);
      assert.doesNotMatch(lines.join(''),/[?？]|您愿意|后来呢/,companionId);
    }
  }
});

test('再点荤段子要换一个完整笑话，普通短答和拒绝不自动加码',()=>{
  const jokes=new Set();
  for(const companionId of Object.keys(introductions)){
    const step=sofaStep({...snap,self:{...snap.self,companionId}},start);
    const first=presetReply(step,'讲个荤段子',start);
    const next=presetReply(first,'再来一个荤段子，换个新的',start+1000);
    assert.equal(presetReply(first,'再来一个',start+1000).text,next.text);
    assert.notEqual(presetReply(first,'嗯',start+1000).text,next.text);
    assert.ok(presetReply(first,'别再讲荤段子了',start+1000).plain);
    for(const {text} of [first,next]){
      assert.ok(text.length<=45);
      assert.doesNotMatch(text,/[？?]/);
      jokes.add(text);
    }
  }
  assert.equal(jokes.size,22);
});

test('同一句私聊按人接梗，亲密偏好和接吻都有各自的回答，沉默不升级', () => {
  const cast = Object.keys(introductions);
  for (const input of ['今晚想跟我聊点什么呀','讲个有点坏的荤段子','你喜欢怎么接吻','什么样的前戏最能撩到你','共用一支麦想离我多近']) {
    const answers = new Set();
    for (const companionId of cast) {
      const room = {...snap,self:{...snap.self,companionId}};
      const reply = presetReply(sofaStep(room,start),input,start);
      assert.ok(reply.text && reply.text.length<=45);
      answers.add(reply.text);
      const more = presetReply(reply,'继续',start+1500);
      const idle = sofaStep(room,reply.end,{id:reply.id,reply});
      assert.notEqual(more.text,reply.text);
      assert.notEqual(more.text,idle.text);
    }
    assert.equal(answers.size,cast.length,input);
  }
});

test('亲密话题的否定和拒绝优先，谈性格不会误命中', () => {
  const first = sofaStep(snap,start);
  const say = (input,step=first) => presetReply(step,input,start);
  const desire = say('聊聊性吸引力');
  assert.equal(say('你对前戏有什么偏好').text,desire.text);
  assert.notEqual(say('你喜欢什么性格').text,desire.text);
  for (const phrase of ['别聊性了','不想听荤段子','不要再说前戏了','不喜欢接吻','别再拿性开玩笑','我不想聊这些']) {
    const reply = say(phrase,desire);
    assert.ok(reply.plain || reply.pause,phrase);
    assert.notEqual(say('继续',reply).text,desire.text);
    assert.notEqual(say('前戏',reply).text,desire.text);
  }
});

test('调情接得住夸奖和双关，拒绝后正常聊，安静和倾诉优先', () => {
  const first = sofaStep(snap,start);
  const say = (input,step=first) => presetReply(step,input,start);
  assert.match(say('你今晚真性感').text,/夸/);
  assert.match(say('坐近一点嘛').text,/耳边/);
  assert.match(say('讲个黄段子').text,/麦/);
  assert.match(say('你喜欢我吗').text,/情歌/);
  assert.match(say('撩我一下').text,/情歌/);
  for (const phrase of ['风骚一点','别那么正经','你会说情话吗'])
    assert.equal(say(phrase).text,say('撩我一下').text);
  for (const phrase of ['不想听黄段子','不要说骚话','别再靠近我','不喜欢你'])
    assert.match(say(phrase).text,/^好，/);
  assert.match(say('心情不好，今天加班累了').text,/听着/);
  assert.match(say('我今天不太高兴').text,/听着/);
  const stop = say('别撩我了，正常聊天',say('想你了'));
  assert.match(stop.text,/好/);
  const normal = say('老歌',stop);
  const idle = sofaStep(snap,normal.end,{id:normal.id,reply:normal});
  assert.doesNotMatch(normal.text+idle.text,/耳边|心跳|贴近/);
  assert.equal(say('你很漂亮',idle).text,say('谢谢',idle).text);
  assert.equal(say('撩我一下',idle).text,say('撩我一下').text);
  assert.equal(say('讲个荤段子',idle).text,say('讲个黄段子').text);
  assert.ok(say('别说了，安静一会儿').pause);
});

test('独舞回座后回到双人视角，只展示继续入口，不重开麦克风或误报跳过的舞', () => {
  const endedAt = start + 65000;
  const local = {id:sofa.id,mode:'voice',live:{status:'seat',active:false}};
  const room = {...snap,self:{...snap.self,soloReturn:{endedAt,skipped:false}}};
  const step = sofaStep(room,endedAt,local);
  assert.equal(step.status,'returned');
  assert.match(step.text,/跳完/);
  assert.ok(!step.active && !step.talking);
  const frame = scene(room,endedAt,local);
  assert.ok(frame.pairView && frame.people.find(p=>p.id==='luna').seated);
  room.self.soloReturn.skipped = true;
  assert.match(sofaStep(room,endedAt,local).text,/没能/);
  assert.equal(sofaStep(room,endedAt+120000,local).status,'offer');
  assert.equal(sofaStep(room,endedAt,{...local,paused:true}).phase,'idle');
  local.live = {active:true,status:'speaking'};
  assert.equal(sofaStep(room,endedAt,local).status,'speaking');
});

test('独舞从聊天坐垫起身并回原位，其他席位不移动，安姐不重新进场', () => {
  const segment = {companionId:'luna', startsAt:start, kioskAt:start+2800, walkAt:start+3450,
    danceAt:start+5250, endsAt:start+30450, durationMs:24000, bpm:120};
  const show = {id:'solo',solo:true,segments:[segment]};
  const frame = age => scene({...snap,show},start+age);
  const pose = (frame,id) => frame.people.find(p=>p.id===id);
  const before = scene(snap,start);
  for (const age of [0,1500,3200,5000,9000,30449]) {
    const current = frame(age);
    assert.equal(pose(current,'hostess'),undefined);
    for (const id of ['iris','coco','beibei','member-m1'])
      assert.deepEqual(pose(current,id).position,pose(before,id).position);
  }
  assert.deepEqual(pose(frame(0),'luna').position,pose(before,'luna').position);
  assert.equal(pose(frame(9000),'luna').action,'dance');
  assert.ok(Math.hypot(...pose(frame(30449),'luna').position.map((x,i)=>x-pose(before,'luna').position[i]))<.01);
});

test('新朋友补敬照常举杯，老客保留观景、草稿和暂停状态，不再看到新一轮开场',()=>{
  const turns=[
    {speaker:'hostess',memberId:'m3',startsAt:180000,endsAt:185000},
    {speaker:'beibei',memberId:'m3',startsAt:185000,greetingAt:189500,endsAt:193500}
  ];
  const old={...snap,self:{...members[0],welcome:sofa},
    members:members.map(m=>m.memberId==='m3'?{...m,chosenAt:177000}:m)};
  const during={...old,toast:{id:'next',turns,endsAt:193500}};
  const after={...old,sofa:{id:'next',startsAt:193500,slot:4}};
  const editing=sofaStep(old,start);
  for(const now of [182000,187000]){
    const frame=scene(during,now,{id:sofa.id,paused:true});
    assert.ok(!frame.toastView);
    assert.ok(frame.viewable);
    assert.ok(frame.people.some(p=>p.id==='member-m3' && p.toastClink===1));
    assert.equal(sofaStep(during,now,{id:sofa.id,editing}),editing);
    assert.equal(scene({...during,self:old.members[3]},now).toastView,true);
  }
  for(const now of [194000,204000]){
    assert.equal(sofaStep(after,now,{id:sofa.id,editing}),editing);
    assert.equal(sofaStep(after,now,{id:sofa.id,paused:true}).phase,'idle');
    assert.ok(!scene(after,now).exitView);
  }
  assert.equal(sofaStep({...after,self:old.members[3]},204000).phase,'ask');
});
