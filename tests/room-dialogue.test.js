import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSofaService} from '../server/sofa-service.js';
import {roomRoles} from '../src/room-roles.js';

function fixture(t) {
  const calls=[], events=[];
  const service=createSofaService((dialogue,emit,fail)=>{
    const c={dialogue,emit,fail,frames:0,prompts:[],prompt(value){c.prompts.push(value)},
      push(){c.frames++},close(){c.closed=true}};
    calls.push(c);
    return c;
  });
  const members=['luna','coco',null].map((companionId,i)=>({
    memberId:'m'+i,slot:i+1,chosenAt:100,companionId,journey:'seated'
  }));
  function tab(i,roomId='r') {
    const view={self:members[i],members,serverTime:3100,show:{},sofa:{id:'s'}};
    const client={guestId:roomId+i,roomId};
    const msgs=[];
    const ops={media:id=>id==='current',audience:()=>m=>events.push({...m,roomId}),
      hostessMemory:()=>({nickname:'私人记忆'}),myNickname:()=> '我的昵称'};
    const send=m=>service.signal(client,m,()=>view,p=>msgs.push(p),()=>true,ops);
    let session=0;
    function start(target='luna',scope='private',extra={}) {
      const binding=roomRoles(view).find(r=>r.id===target)?.binding;
      send({type:'chat.start',route:1,session:++session,target,binding,scope,consent:true,
        confirmed:scope==='public',mediaSession:'current',...extra});
      return calls.at(-1);
    }
    function input(c) {
      c.emit('ready');
      send({type:'chat.listen',session});
      send({type:'chat.audio',session,audio:Buffer.alloc(1280).toString('base64')});
      c.emit('speaking'); c.emit('thinking'); c.emit('reply');
    }
    t.after(()=>service.stop(client));
    return {client,view,ops,msgs,start,input,send,stop:()=>send({type:'chat.stop',session})};
  }
  return {tab,calls,events,members,service};
}

test('确认收音后本席和邻席私聊各主动开口一次，不能借此做动作；安姐和公开问保持等待',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {tab,events}=fixture(t);
  for(const [seat,target,scope] of [[0,'luna','private'],[1,'luna','private'],
    [0,'hostess','private'],[1,'coco','public']]) {
    const page=tab(seat);
    page.ops.reserveAction=()=>assert.fail('主动接话不能预留动作');
    const x=page.start(target,scope);
    x.emit('ready');
    t.mock.timers.tick(2000);
    assert.deepEqual(x.prompts,[]);
    page.send({type:'chat.listen',session:1});
    page.send({type:'chat.listen',session:1});
    t.mock.timers.tick(900);
    if (scope==='private' && target!=='hostess') {
      assert.deepEqual(x.prompts,[true]);
      x.emit('reply');
      assert.equal(x.emit('tool',{name:'dance_solo',arguments:'{}'}),undefined);
      x.emit('text','开场'); x.emit('audio','AQI='); x.emit('done');
      assert.deepEqual(page.msgs.slice(-4).map(m=>m.type),['chat.reply','chat.text','chat.audio','chat.done']);
      assert.equal(events.length,0);
      for(let i=0;i<2;i++)page.send({type:'chat.played',session:1,turn:1});
      t.mock.timers.tick(23000);
      assert.deepEqual(x.prompts,[true]);
    } else assert.deepEqual(x.prompts,[]);
    page.stop();
  }
});

test('顾客抢先说话、挂断、重连和丢失席位均撤销开场，开场中插话后只听新回复',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for (const mode of ['early','stop','reconnect','seat','interrupt']) {
    const {tab,members}=fixture(t);
    const a=tab(0), x=a.start();
    x.emit('ready');
    a.send({type:'chat.listen',session:1});
    if(mode==='stop') a.stop();
    if(mode==='seat') members[0].chosenAt++;
    if(mode==='reconnect') {x.emit('reconnecting');x.emit('reconnected');}
    if(mode==='interrupt') {t.mock.timers.tick(900);x.emit('reply');}
    if(mode==='early'||mode==='interrupt') {
      a.send({type:'chat.audio',session:1,audio:Buffer.alloc(1280).toString('base64')});
      x.emit('speaking');x.emit('text','旧开场');x.emit('done');
      x.emit('thinking');x.emit('reply');x.emit('text','新回答');x.emit('done');
      assert.deepEqual(a.msgs.filter(m=>m.type==='chat.text').map(m=>m.data),['新回答']);
    }
    t.mock.timers.tick(1500);
    assert.equal(x.prompts.length,mode==='interrupt'?1:0,mode);
    if(mode==='seat')assert.equal(x.closed,true);
  }
});

test('入座延迟、活动中跨席通话、双席同名角色隔离和解绑',t=>{
  const {tab,events,service,members}=fixture(t);
  const a=tab(0), b=tab(1);
  assert.deepEqual(roomRoles(a.view,3099).map(x=>x.id),['hostess']);
  const x=a.start(),y=b.start();
  a.input(x);b.input(y);
  assert.notEqual(x.dialogue,y.dialogue);
  assert.ok(x.dialogue.tools.length);
  assert.deepEqual(y.dialogue.tools,[]);
  assert.doesNotMatch(y.dialogue.instructions(),/我的昵称/);
  x.emit('text','私人话题');
  assert.equal(b.msgs.some(m=>m.data==='私人话题'),false);
  assert.deepEqual(events,[]);
  members[0].chosenAt=200;
  service.update(b.client,b.view);
  assert.equal(y.closed,true);
  assert.equal(x.closed,undefined);
  assert.equal(b.start('hostess').dialogue.speaker,'hostess');
});

test('一房一次公开回答，跨房并行，私聊不阻塞，句末封闭输入且旧回调失效',t=>{
  const {tab,calls,events}=fixture(t);
  const a=tab(0), b=tab(1), c=tab(2), d=tab(1,'other');
  const x=a.start('hostess','public');
  b.start('coco','public');
  assert.equal(b.msgs.at(-1).reason,'busy');
  c.start('luna');
  d.start('coco','public');
  assert.equal(calls.length,3);
  assert.deepEqual(x.dialogue.tools,[]);
  assert.doesNotMatch(x.dialogue.instructions(),/私人记忆/);
  a.input(x);
  a.send({type:'chat.audio',session:1,audio:Buffer.alloc(1280).toString('base64')});
  assert.equal(x.frames,1);
  x.emit('text','给大家的回答');x.emit('audio','AQI=');x.emit('done');
  assert.deepEqual(events.map(e=>e.event),['start','reply','text','audio']);
  assert.ok(!a.msgs.find(m=>m.type==='chat.audio'));
  a.stop();
  const y=b.start('luna','public');
  b.input(y);
  x.emit('text','迟到'); x.fail('quota');
  assert.equal(events.at(-1).event,'reply');
  assert.equal(y.closed,undefined);
});

test('未经确认、旧媒体、伪造目标、旧绑定、重复启动和旧页都不能接管',t=>{
  const {tab,calls,service}=fixture(t);
  const a=tab(2);
  a.start('hostess','public',{confirmed:false});
  a.start('coco','private',{mediaSession:'expired'});
  a.start('iris');
  a.start('luna','private',{binding:'m0/99'});
  a.start('hostess','private',{consent:false});
  assert.equal(calls.length,0);
  const x=a.start('coco');
  a.send({type:'chat.start',session:6});
  a.send({type:'chat.stop',session:5});
  assert.equal(x.closed,undefined);
  service.revoke(a.client);
  assert.equal(x.closed,true);
});

test('公开问答无输入不答，8 秒结束，取消和重复确认都不延长期限',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {tab,events}=fixture(t);
  const a=tab(0),b=tab(1);
  const x=a.start('luna','public');
  x.emit('ready');
  a.send({type:'chat.listen',session:1});
  x.emit('text','旧消息');
  t.mock.timers.tick(7000);
  a.send({type:'chat.listen',session:1});
  t.mock.timers.tick(1001);
  assert.equal(a.msgs.at(-1).reason,'timeout');
  assert.deepEqual(events.map(e=>e.event),['start','cancel']);
  const y=b.start('hostess','public');
  b.input(y);
  y.emit('audio',Buffer.alloc(4800).toString('base64'));
  y.emit('done');
  b.send({type:'chat.played',session:1,turn:1});
  a.start('luna','public');
  assert.equal(a.msgs.at(-1).reason,'busy');
  t.mock.timers.tick(500);
  assert.equal(b.msgs.at(-1).reason,'complete');
  assert.equal(events.at(-1).event,'end');
  assert.ok(!a.start('luna','public').closed);
});

test('敬酒期间私聊贝贝，敬酒后同一通话按点舞时的轮次预留，回执不改轮次',t=>{
  const {tab,members,service}=fixture(t);
  members[0].companionId='beibei';
  const a=tab(0), trace=[];
  Object.assign(a.view,{show:null,sofa:null,toast:{id:'new'}});
  a.ops.reserveAction=(round,speaker,name,args)=>{
    trace.push([round,speaker,name,args]);
    if (round!==a.view.sofa?.id) return;
    return {execute:()=>trace.push(round),cancel(){}};
  };
  const x=a.start('beibei');
  Object.assign(a.view,{toast:null,serverTime:20000,sofa:{id:'new',slot:1,startsAt:10000}});
  service.update(a.client,a.view);
  a.input(x);
  assert.deepEqual(x.emit('tool',{name:'dance_solo',arguments:'{}'}),{status:'reserved',action:'dance_solo'});
  assert.deepEqual(trace,[['new','beibei','dance_solo',{}]]);
  x.emit('reply');x.emit('done');
  a.send({type:'chat.played',session:1,turn:2});
  assert.equal(trace[1],'new');
});

test('同席私聊转接撤销未提交服务，回执与 8 秒兜底至多执行一次',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {tab}=fixture(t);
  const a=tab(0);
  const trace=[];
  a.ops.reserveAction=(round,speaker)=>{
    assert.equal(round,'s');
    assert.equal(speaker,'luna');
    return {execute:()=>trace.push('commit'),cancel:()=>trace.push('cancel')};
  };
  const act=()=>{
    const x=a.start();
    a.input(x);
    assert.equal(x.emit('tool',{name:'dance_solo',arguments:'{}'}).status,'reserved');
    x.emit('reply');x.emit('done');
  };
  act();
  a.stop();
  act();
  for (const session of [1,2,2]) a.send({type:'chat.played',session,turn:2});
  t.mock.timers.tick(9000);
  assert.deepEqual(trace,['cancel','commit']);
});

test('LiveKit 只听不可公开，换页必须等旧授权撤销并关闭通话',async t=>{
  const {sessions}=await import('../server/voice-sessions.js');
  const {tab,service,calls}=fixture(t);
  const a=tab(0),other=tab(0);
  const barrier=Promise.withResolvers();
  const sfu=sessions({issue:async()=> 'test',revoke:()=>barrier.promise,stop(){}});
  const join=(page,id,mode)=>{
    page.client.memberId='m0';
    page.client.onMediaLeave=()=>service.revoke(page.client);
    page.ops.media=(_,pub)=>sfu.owns(page.client,id,pub);
    sfu.signal(page.client,{type:'voice.sfu.join',session:id,mode},()=>{},()=>true);
  };
  join(a,'first-grant-session','listen');
  await sfu.drain();
  a.start('hostess','public');
  assert.equal(calls.length,0);
  const x=a.start();
  join(other,'other-grant-session','mic');
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(x.closed);
  other.start('hostess','public');
  assert.equal(calls.length,1);
  barrier.resolve();
  await sfu.drain();
  other.start('hostess','public');
  assert.equal(calls.length,2);
  a.start();
  assert.equal(calls.length,2);
});
