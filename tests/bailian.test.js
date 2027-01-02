import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { bailianProvider, model } from '../server/bailian.js';
import { createSofaService } from '../server/sofa-service.js';

const env = {KTV_SOFA_CHAT:'bailian', KTV_FREE_TIER_VERIFIED:model,
  KTV_BAILIAN_WORKSPACE:'ws-demo', DASHSCOPE_API_KEY:'test-only'};
const start = {type:'chat.start', session:1, round:'r', speaker:'coco'};
const audio = {type:'chat.audio', session:1, audio:Buffer.alloc(1280).toString('base64')};

function fixture(reserveAction, config) {
  const sockets = [];
  const service = createSofaService(bailianProvider({...env,...config}, (url, options) => {
    const socket = Object.assign(new EventEmitter(), {
      url, options, readyState:1, sent:[], send(s) { this.sent.push(JSON.parse(s)); },
      terminate() { this.stopped = true; }, event(type, fields) { this.emit('message', JSON.stringify({type,...fields})); }
    });
    sockets.push(socket);
    return socket;
  }));
  function tab(guestId, operations = {reserveAction}) {
    const client = {guestId};
    const replies = [];
    const view = {self:{companionId:'luna',chosenAt:10,journey:'seated'},serverTime:7000,
      sofa:{id:'r', startsAt:100, slot:1}};
    return {replies, client, view, send:msg => service.signal(client,msg,()=>view,m=>replies.push(m),()=>true,operations)};
  }
  return {tab, sockets, service};
}

test('缺少免费确认、工作空间或密钥时不开放，不能替换地域或模型', () => {
  for (const name of Object.keys(env)) assert.equal(bailianProvider({...env,[name]:''}),null);
  assert.equal(bailianProvider({...env,KTV_BAILIAN_WORKSPACE:'other.site/'}),null);
  assert.equal(bailianProvider({...env,KTV_FREE_TIER_VERIFIED:'true'}),null);
  assert.equal(createSofaService(null),null);
});

test('私聊贝贝和安姐按声音断句，公开问和旧入口保持语义检测，客户端不能指定检测策略',()=>{
  for(const [target,scope] of [['beibei','private'],['hostess','private'],['beibei','public'],['luna','legacy']]) {
    const {tab,sockets,service}=fixture();
    const a=tab('a',{hostessMemory:()=>({}),media:id=>id==='current'});
    if(scope==='legacy') a.send(start);
    else {
      Object.assign(a.view.self,{memberId:'m',slot:1,companionId:'beibei'});
      a.view.members=[a.view.self];
      a.send({type:'chat.start',session:1,route:1,scope,target,consent:true,confirmed:scope==='public',
        binding:target==='hostess'?'hostess':'m/10',mediaSession:'current',acousticVad:scope!=='private'});
    }
    const [ws]=sockets;
    ws.event('session.created');
    const config=ws.sent[0].session;
    assert.equal(config.turn_detection.type,scope==='private'?'server_vad':'semantic_vad_ec',target);
    assert.equal(config.input_audio_transcription,null);
    service.stop(a.client);
  }
});

test('私聊开场不占用顾客动作权，收到短答后轮换线索，丢弃被打断的旧字幕',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {tab,sockets,service}=fixture();
  const a=tab('a',{media:()=>true});
  Object.assign(a.view.self,{memberId:'m',slot:1});
  a.view.members=[a.view.self];
  a.send({type:'chat.start',session:1,route:1,scope:'private',target:'luna',
    consent:true,binding:'m/10',mediaSession:'current'});
  const [ws]=sockets;
  ready(ws);
  a.send({type:'chat.listen',session:1});
  t.mock.timers.tick(799);
  assert.equal(ws.sent.length,1);
  t.mock.timers.tick(1);
  assert.equal(ws.sent.at(-1).type,'response.create');
  assert.match(ws.sent.at(-1).response.instructions,/主动撩/);
  ws.event('response.created',{response:{id:'open'}});
  ws.event('response.audio_transcript.delta',{response_id:'open',delta:'开场'});
  for (const id of ['first','second']) {
    a.send(audio);
    ws.event('input_audio_buffer.speech_started');
    ws.event('response.audio_transcript.delta',{response_id:'open',delta:'被打断'});
    ws.event('input_audio_buffer.speech_stopped');
    ws.event('response.created',{response:{id}});
    const delta=id==='first'?'我能叫你小林吗？':id;
    ws.event('response.audio_transcript.delta',{response_id:id,delta});
    ws.event('response.done',{response:{id,status:'completed'}});
    if(id==='first'){
      assert.equal(ws.sent.at(-1).type,'session.update');
      assert.match(ws.sent.at(-1).session.instructions,/上次问过/);
      assert.doesNotMatch(ws.sent.at(-1).session.instructions,/小林/);
    }
  }
  const updates=ws.sent.filter(m=>m.type==='session.update').map(m=>m.session.instructions);
  assert.equal(new Set(updates).size,4);
  assert.match(updates[1],/短答/);
  assert.deepEqual(a.replies.filter(m=>m.type==='chat.text').map(m=>m.data),['开场','我能叫你小林吗？','second']);
  assert.deepEqual(a.replies.filter(m=>m.type==='chat.reply').map(m=>m.data),[1,2,3]);
  service.stop(a.client);
});

test('私聊原句重播、空应声和把选题推回时只改写一次，沿用回执，打断丢弃暂存音频',()=>{
  const {tab,sockets,service}=fixture();
  const a=tab('private',{media:()=>true,reserveAction:()=>assert.fail('改写不授权动作')});
  Object.assign(a.view.self,{memberId:'m',slot:1,companionId:'coco'});
  a.view.members=[a.view.self];
  a.send({type:'chat.start',session:1,route:1,scope:'private',target:'coco',consent:true,
    binding:'m/10',mediaSession:'current'});
  const [ws]=sockets;
  ready(ws);
  a.send({type:'chat.listen',session:1});
  const replies=type=>a.replies.filter(m=>m.type==='chat.'+type).map(m=>m.data);
  function begin(id,user=true){
    if(user){
      a.send(audio);
      ws.event('input_audio_buffer.speech_started');
      ws.event('input_audio_buffer.speech_stopped');
    }
    ws.event('response.created',{response:{id}});
  }
  function speak(id,delta){
    ws.event('response.audio.delta',{response_id:id,delta:'AQI='});
    for(const word of delta)ws.event('response.audio_transcript.delta',{response_id:id,delta:word});
  }
  const end=(id,output=[])=>ws.event('response.done',{response:{id,status:'completed',output}});
  const line='我想借你的衬衫当睡衣。';
  begin('one');speak('one',line);
  assert.equal(replies('text').join(''),line);
  end('one');
  const rejected=[line,'晚上好呀～今晚想聊点轻松的还是走心一点的？','嗯？',
    '床上情话铺垫，动作反转。','嗯，那我先说说我的小心愿吧。'];
  for(const [i,bad] of rejected.entries()){
    const id='bad'+i, fix='fix'+i;
    begin(id);speak(id,bad);end(id);
    assert.equal(ws.sent.at(-1).type,'response.create');
    assert.equal(replies('audio').length,i+1);
    begin(fix,false);speak(fix,i===2?'嗯？':'我喜欢看你笑。');
    end(fix,i===0?[{type:'function_call',name:'dance_solo',call_id:'fake',status:'completed',arguments:'{}'}]:[]);
  }
  assert.deepEqual(replies('reply'),[1,2,3,4,5,6]);
  assert.equal(replies('done').length,6);
  assert.equal(ws.sent.filter(m=>m.type==='response.create').length,rejected.length);
  begin('old');speak('old','嗯');
  begin('new');end('old');speak('new','好，先歇会儿。');end('new');
  assert.equal(replies('audio').length,7);
  assert.equal(replies('text').join(''),line+'我喜欢看你笑。我喜欢看你笑。嗯？我喜欢看你笑。我喜欢看你笑。好，先歇会儿。');
  service.stop(a.client);
});

test('本席私聊仅在可点舞时更新发言提示，不沿用上轮忙碌结果或发送房间明细',()=>{
  const {tab,sockets,service}=fixture();
  const a=tab('a',{media:()=>true});
  Object.assign(a.view.self,{memberId:'privateMember',slot:1,companionId:'beibei'});
  a.view.members=[a.view.self];
  a.view.toast={id:'privateToast'};
  a.send({type:'chat.start',session:1,route:1,scope:'private',target:'beibei',consent:true,
    binding:'privateMember/10',mediaSession:'current'});
  const [ws]=sockets;
  ws.event('session.created');
  ws.event('session.updated');
  a.send({type:'chat.listen',session:1});
  const speak=()=>{a.send(audio);ws.event('input_audio_buffer.speech_started');};
  const updates=()=>ws.sent.filter(m=>m.type==='session.update').map(m=>m.session.instructions);
  speak();
  const [initial]=updates();
  assert.doesNotMatch(initial,/当前可申请独舞/);
  a.view.toast=null;
  a.view.sofa.id='privateRound';
  speak();
  assert.match(updates().at(-1),/当前可申请独舞.*dance_solo/);
  assert.doesNotMatch(updates().at(-1),/privateMember|privateToast|privateRound/);
  speak();
  assert.equal(updates().length,2);
  a.view.show={};
  speak();
  assert.equal(updates().at(-1),initial);
  service.stop(a.client);
});

test('座位决定角色，等待确认再传音频，响应仅回本页，打断舍弃迟到数据', () => {
  const {tab,sockets,service} = fixture();
  const a = tab('a'), b = tab('a');
  a.send(start);
  a.send(start);
  b.send(start);
  assert.equal(sockets.length,1);
  assert.equal(b.replies.at(-1).reason,'busy');
  const [ws] = sockets;
  assert.equal(ws.url, 'wss://ws-demo.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=' + model);
  assert.equal(ws.options.headers.Authorization,'Bearer test-only');
  ws.event('session.created');
  const config = ws.sent[0].session;
  assert.match(config.instructions,/露娜/);
  assert.equal(config.input_audio_transcription,null);
  assert.equal(config.audio.output.voice,'Serena');
  a.send(audio);
  assert.equal(ws.sent.length,1);
  ws.event('session.updated');
  a.send(audio);
  assert.equal(ws.sent.at(-1).audio,audio.audio);
  ws.event('input_audio_buffer.speech_started');
  ws.event('input_audio_buffer.speech_stopped');
  ws.event('response.created',{response:{id:'p'}});
  ws.event('response.audio_transcript.delta',{response_id:'p',delta:'今晚开心吗'});
  ws.event('response.audio.delta',{response_id:'p',delta:'AQI='});
  ws.event('input_audio_buffer.speech_started');
  ws.event('response.audio.delta',{response_id:'p',delta:'AQI='});
  assert.deepEqual(a.replies.map(m=>m.type),['chat.ready','chat.speaking','chat.thinking','chat.reply',
    'chat.text','chat.audio','chat.speaking']);
  assert.equal(b.replies.length,1);
  service.update(a.client,{...a.view, show:{}});
  assert.ok(ws.stopped);
  a.send(start);
  assert.equal(sockets.length,1);
});

const backups = {DASHSCOPE_FALLBACK_KEYS:' test-only, second , , second, third '};
const quota = {code:'AllocationQuota.FreeTierOnly'};
function ready(ws) {
  ws.event('session.created');
  ws.event('session.updated');
}

test('session.created 后的无 type 额度错误不等断线，单密钥停用，配对备用只接续一次',()=>{
  for (const paired of [false,true]) {
    const {tab,sockets,service}=fixture(null,paired ? {KTV_BAILIAN_FALLBACKS:'ws-next:second'} : {});
    const a=tab('a');
    a.send(start);
    const first=sockets[0];
    first.event('session.created');
    first.emit('message',JSON.stringify({...quota,message:'private detail',request_id:'private request'}));
    assert.ok(first.stopped);
    first.emit('close',1006,Buffer.alloc(0));
    if (paired) {
      assert.equal(sockets.length,2);
      assert.match(sockets[1].url,/^wss:\/\/ws-next\./);
      ready(sockets[1]);
      assert.equal(a.replies.at(-1).type,'chat.ready');
      assert.equal(service.status().blocked,undefined);
    } else {
      assert.equal(service.status().blocked,'quota');
      assert.equal(a.replies.at(-1).reason,'quota');
    }
    assert.doesNotMatch(JSON.stringify(a.replies),/private/);
    service.stop(a.client);
  }
});

test('无 type 普通限流不切换密钥，带 type 的非错误事件不按额度处理',()=>{
  const {tab,sockets,service}=fixture(null,backups);
  const a=tab('a');
  a.send(start);
  sockets[0].event('session.created',quota);
  assert.equal(sockets[0].sent.length,1);
  sockets[0].emit('message',JSON.stringify({code:'Throttling.RateQuota',message:'rate limited'}));
  assert.equal(a.replies.at(-1)?.reason,'network');
  assert.equal(service.status().blocked,undefined);
  assert.equal(sockets.length,1);
});

test('并发耗尽后备用密钥只发往配对空间，新通话沿用当前空间，旧配置不混入',()=>{
  const {tab,sockets,service}=fixture(null,{...backups,
    KTV_BAILIAN_FALLBACKS:'ws-other:test-only, ws-next:second, ws-wrong:second, ws-last:third'});
  const a=tab('a'), b=tab('b'), c=tab('c');
  a.send(start);
  b.send(start);
  sockets[0].event('error',{error:quota});
  sockets[1].event('error',{error:quota});
  sockets[2].event('error',{error:quota});
  c.send(start);
  sockets[3].event('error',{error:quota});
  const pair=(workspace,key)=>['wss://'+workspace+'.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model='+model,'Bearer '+key];
  const first=pair('ws-demo','test-only'), second=pair('ws-next','second'), third=pair('ws-last','third');
  assert.deepEqual(sockets.map(s=>[s.url,s.options.headers.Authorization]),[first,first,second,second,third,third,third]);
  ready(sockets[4]);
  assert.equal(a.replies.at(-1).type,'chat.ready');
  sockets[6].event('error',{error:quota});
  assert.equal(service.status().blocked,'quota');
  assert.ok(sockets.every(s=>s.stopped));
});

test('空间配置拒绝网址、缺失字段和多余分隔符，错误条目不落入主空间',()=>{
  for (const invalid of ['ws-x.example:key','ws-x/path:key','ws-x@other:key','ws-x:key:more',
    ':key','ws-x:','only-key','ws-x:bad key','sk-secret:other']) {
    const {tab,sockets,service}=fixture(null,{...backups,KTV_BAILIAN_FALLBACKS:invalid});
    tab('a').send(start);
    sockets[0].event('error',{error:quota});
    assert.equal(sockets.length,1,invalid);
    assert.equal(service.status().blocked,'quota');
  }
});

test('同一空间按顺序接续，旧连接迟到和并发耗尽不跳号，全部耗尽才广播停用', () => {
  const {tab,sockets,service}=fixture(null,backups);
  const seen=[];
  service.observe(msg=>seen.push(msg.blocked));
  const a=tab('a'), b=tab('b');
  a.send(start);
  b.send(start);
  const [first,parallel]=sockets;
  first.event('error',{error:quota});
  assert.ok(first.stopped);
  assert.ok(!parallel.stopped);
  first.emit('close',1008,Buffer.from(quota.code));
  first.event('error',{error:{code:'403'}});
  ready(first);
  parallel.emit('close',1008,Buffer.from(quota.code));
  const second=sockets[2];
  ready(second);
  assert.deepEqual(a.replies,[{type:'chat.ready',session:1,data:undefined}]);
  tab('c').send(start);
  sockets[3].event('response.done',{response:{status:'failed',status_details:{error:{code:'403',message:quota.code}}}});
  sockets[4].event('error',{error:{code:'insufficient_quota',message:'Free allocated quota exceeded.'}});
  tab('d').send(start);
  assert.deepEqual(sockets.map(s=>s.options.headers.Authorization),
    ['test-only','test-only','second','second','second','third','third','third'].map(k=>'Bearer '+k));
  assert.ok(sockets.every(s=>s.url===first.url));
  assert.deepEqual(seen,[undefined]);
  sockets.at(-1).event('error',{error:quota});
  assert.deepEqual(seen,[undefined,'quota']);
  assert.ok(sockets.every(s=>s.stopped));
  tab('e').send(start);
  assert.equal(sockets.length,8);
});

test('拒绝把限流、权限、断网和无效备用配置当成续接机会',()=>{
  for (const [code,reason] of [['Throttling.RateQuota','network'],['insufficient_quota','network'],
    ['Throttling.AllocationQuota','network'],['429','network'],['403','forbidden'],['network','network']]) {
    const {tab,sockets,service}=fixture(null,backups);
    const a=tab('a');
    a.send(start);
    sockets[0].event('error',{error:{code}});
    assert.equal(a.replies.at(-1).reason,reason);
    if (!service.status().blocked) {
      tab('b').send(start);
      assert.equal(sockets[1].options.headers.Authorization,'Bearer test-only');
    } else assert.equal(sockets.length,1);
  }
  const {tab,sockets,service}=fixture(null,{DASHSCOPE_FALLBACK_KEYS:'bad key, test-only, ,'});
  tab('a').send(start);
  sockets[0].event('error',{error:quota});
  assert.equal(service.status().blocked,'quota');
});

test('握手 403/429 只认明确额度错误，超长、截断和权限正文不透传',()=>{
  for(const [statusCode,body,reason] of [
    [403,JSON.stringify(quota)], [429,JSON.stringify({error:quota})],
    [403,'{"code":"AccessDenied","message":"second"}','forbidden'],
    [403,'x'.repeat(9000),'forbidden'],[403,'{','forbidden'],[429,'{"code":"Throttling.RateQuota"}','network']
  ]) {
    const {tab,sockets,service}=fixture(null,backups);
    const a=tab('a');
    a.send(start);
    const res=Object.assign(new EventEmitter(),{statusCode,destroy(){}});
    sockets[0].emit('unexpected-response',{},res);
    res.emit('data',Buffer.from(body.slice(0,4)));
    res.emit('data',Buffer.from(body.slice(4)));
    res.emit('end');
    res.emit('close');
    if (reason) assert.deepEqual(a.replies,[{type:'chat.end',session:1,reason}]);
    else {
      assert.equal(sockets[1].options.headers.Authorization,'Bearer second');
      assert.deepEqual(a.replies,[]);
      service.stop(a.client);
    }
  }
});

test('私聊中途切换暂停收音，撤销预留，重新验席后仅接收新发言',()=>{
  const {tab,sockets,service}=fixture(null,{KTV_BAILIAN_FALLBACKS:'ws-next:second,ws-last:third'});
  const actions=[];
  const a=tab('a',{media:()=>true,hostessMemory:()=>({}),reserveAction:()=>({
    execute:()=>actions.push('execute'),cancel:()=>actions.push('cancel')
  })});
  Object.assign(a.view.self,{memberId:'m',slot:1});
  a.view.members=[a.view.self];
  a.send({type:'chat.start',session:1,route:1,scope:'private',target:'hostess',consent:true,
    binding:'hostess',mediaSession:'current'});
  const [ws]=sockets;
  ready(ws);
  a.send({type:'chat.listen',session:1});
  a.send(audio);
  ws.event('input_audio_buffer.speech_started');
  ws.event('input_audio_buffer.speech_stopped');
  ws.event('response.created',{response:{id:'one'}});
  ws.event('response.done',{response:{id:'one',status:'completed',output:[{type:'function_call',
    call_id:'one',status:'completed',name:'send_beer',arguments:'{"count":2}'}]}});
  ws.event('error',{error:quota});
  assert.equal(a.replies.at(-1).type,'chat.reconnecting');
  assert.deepEqual(actions,['cancel']);
  a.send(audio);
  a.send({type:'chat.played',session:1,turn:1});
  sockets[1].event('error',{error:quota});
  ready(sockets[2]);
  assert.equal(new URL(sockets[2].url).hostname,'ws-last.cn-beijing.maas.aliyuncs.com');
  assert.deepEqual(a.replies.slice(-2).map(m=>m.type),['chat.reconnecting','chat.reconnected']);
  assert.deepEqual(sockets[2].sent.map(m=>m.type),['session.update']);
  ws.event('input_audio_buffer.speech_started');
  a.send(audio);
  sockets[2].event('input_audio_buffer.speech_started');
  assert.equal(sockets[2].sent.at(-1).type,'input_audio_buffer.append');
  assert.equal(a.replies.at(-1).type,'chat.speaking');
  assert.deepEqual(actions,['cancel']);
  service.stop(a.client);
});

test('切换时挂断、失去授权或超时不能重启私聊，公开发言不自动重放',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for (const mode of ['stop','revoked','timeout','public']) {
    let allowed=true;
    const {tab,sockets,service}=fixture(null,backups);
    const events=[];
    const a=tab('a',{media:()=>allowed,audience:()=>m=>events.push(m.event),hostessMemory:()=>({})});
    Object.assign(a.view.self,{memberId:'m',slot:1});
    a.view.members=[a.view.self];
    a.send({type:'chat.start',session:1,route:1,scope:mode==='public'?'public':'private',
      target:'hostess',consent:true,confirmed:true,binding:'hostess',mediaSession:'current'});
    ready(sockets[0]);
    a.send({type:'chat.listen',session:1});
    a.send(audio);
    sockets[0].event('error',{error:quota});
    if (mode==='public') {
      assert.deepEqual(events,['start','cancel']);
      assert.equal(sockets.length,1);
      assert.equal(a.replies.at(-1).reason,'network');
    } else {
      if (mode==='stop') a.send({type:'chat.stop',session:1});
      if (mode==='revoked') allowed=false;
      if (mode==='timeout') t.mock.timers.tick(15001);
      ready(sockets[1]);
      assert.ok(sockets[1].stopped);
      assert.ok(!a.replies.some(m=>m.type==='chat.reconnected'));
    }
    assert.equal(service.status().blocked,undefined);
    tab('b').send(start);
    assert.equal(sockets.at(-1).options.headers.Authorization,'Bearer second');
  }
});

test('单密钥 403、额度用尽立即停掉全实例，禁止其他顾客再试，不透传错误正文', () => {
  for (const handshake of [false,true]) {
    const {tab,sockets,service} = fixture();
    const a = tab('a'), b = tab('b');
    a.send(start);
    b.send(start);
    if (handshake) sockets[0].emit('unexpected-response', {}, {statusCode:403,destroy(){}});
    else sockets[0].event('error',{error:{code:'AllocationQuota.FreeTierOnly', message:env.DASHSCOPE_API_KEY}});
    const reason = handshake ? 'forbidden' : 'quota';
    assert.equal(service.status().blocked,reason);
    assert.ok(sockets.every(s=>s.stopped));
    assert.deepEqual(b.replies,[{type:'chat.end',session:1,reason}]);
    tab('c').send(start);
    assert.equal(sockets.length,2);
  }
});

test('敬酒、旁观、错误轮次均拒绝，非法音频终止，本人停止后新会话不受旧消息影响', () => {
  const {tab,sockets} = fixture();
  for (const patch of [{toast:{}},{serverTime:150},{self:{journey:'entered'}},{sofa:null}]) {
    const t = tab('a');
    Object.assign(t.view,patch);
    t.send(start);
    assert.equal(t.replies[0].reason,'seat');
  }
  const a = tab('a');
  a.send({...start,round:'wrong'});
  assert.equal(sockets.length,0);
  a.send({...start,session:2});
  a.send({type:'chat.stop',session:2});
  a.send({...start,session:3});
  sockets[1].event('session.created');
  sockets[1].event('session.updated');
  a.send({type:'chat.stop',session:2});
  assert.ok(!sockets[1].stopped);
  a.send({...audio,session:3,audio:'bad'});
  assert.ok(sockets.every(s=>s.stopped));
});

test('开聊超时释放上游，停用事件同时撤回空闲页入口，移除的监听不再收到通知', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {tab,service,sockets} = fixture();
  const seen = [], left = [];
  service.observe(msg => seen.push(msg.blocked));
  service.observe(msg => left.push(msg.blocked))();
  const a = tab('a');
  a.send(start);
  t.mock.timers.tick(12001);
  assert.ok(sockets[0].stopped);
  assert.equal(a.replies.at(-1).reason,'timeout');
  a.send({...start,session:2});
  sockets[1].event('error',{error:{code:'AllocationQuota.FreeTierOnly'}});
  assert.deepEqual(seen,[undefined,'quota']);
  assert.deepEqual(left,[undefined]);
});

test('先开话题，播完后再计时，重复确认不加速，冷场最多续聊两次，顾客说话后重新计数', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {tab,sockets} = fixture();
  const a = tab('a');
  a.send(start);
  const ws = sockets[0];
  const prompts = () => ws.sent.filter(msg=>msg.type === 'response.create');
  ws.event('session.created');
  ws.event('session.updated');
  t.mock.timers.tick(350);
  assert.match(prompts()[0].response.instructions,/露娜.*先开口/);
  assert.match(prompts()[0].response.instructions,/问过好.*不再寒暄/);
  assert.deepEqual(prompts()[0].response.modalities,['text','audio']);
  const played = turn => a.send({type:'chat.played',session:1,turn});
  function answer(turn) {
    const response = {id:String(turn)};
    ws.event('response.created',{response});
    assert.equal(a.replies.at(-1).data,turn);
    played(turn);
    ws.event('response.done',{response});
  }
  answer(1);
  played(2);
  t.mock.timers.tick(15000);
  assert.equal(prompts().length,1);
  played(1);
  t.mock.timers.tick(11999);
  played(1);
  assert.equal(prompts().length,1);
  t.mock.timers.tick(1);
  assert.match(prompts()[1].response.instructions,/不重复/);
  answer(2);
  played(2);
  t.mock.timers.tick(22000);
  answer(3);
  played(3);
  t.mock.timers.tick(24000);
  assert.equal(prompts().length,3);
  ws.event('input_audio_buffer.speech_started');
  ws.event('input_audio_buffer.speech_stopped');
  answer(4);
  played(4);
  t.mock.timers.tick(12000);
  assert.equal(prompts().length,4);
});

test('先说话取消开场，插话、离席和结束会话取消冷场发言', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  for (const mode of ['interrupt','leave','stop']) {
    const {tab,sockets} = fixture();
    const a = tab('a');
    a.send(start);
    const ws = sockets[0];
    ws.event('session.created');
    ws.event('session.updated');
    ws.event('input_audio_buffer.speech_started');
    t.mock.timers.tick(500);
    ws.event('input_audio_buffer.speech_stopped');
    const response = {id:'p'};
    ws.event('response.created',{response});
    ws.event('response.done',{response});
    const ack = {type:'chat.played',session:1,turn:1};
    a.send(ack);
    if (mode === 'interrupt') ws.event('input_audio_buffer.speech_started');
    if (mode === 'leave') a.view.show = {};
    if (mode === 'stop') a.send({type:'chat.stop',session:1});
    a.send(ack);
    t.mock.timers.tick(14000);
    assert.deepEqual(ws.sent.map(m=>m.type),['session.update']);
    if (mode !== 'interrupt') assert.ok(ws.stopped);
  }
});

test('仅本席问候时可预连接，静音等待，到确认后才接受声音，跨后续敬酒和离场保持通话', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {tab,sockets,service} = fixture();
  const a = tab('a');
  a.view.self.memberId = 'self';
  a.view.sofa = null;
  a.view.toast = {id:'r',turns:[
    {memberId:'other',speaker:'iris',greetingAt:1000,endsAt:5000},
    {memberId:'self',speaker:'luna',greetingAt:8000,endsAt:12000},
    {memberId:'later',speaker:'coco',greetingAt:16500,endsAt:20500}
  ]};
  a.send({...start,afterGreeting:true});
  assert.equal(a.replies.at(-1).reason,'seat');
  a.view.serverTime = 8200;
  a.send({...start,session:2});
  assert.equal(a.replies.at(-1).reason,'seat');
  a.send({...start,session:3,afterGreeting:true});
  const [ws] = sockets;
  ws.event('session.created');
  ws.event('session.updated');
  a.send({...audio,session:3});
  a.send({type:'chat.listen',session:1});
  t.mock.timers.tick(2000);
  assert.deepEqual(ws.sent.map(m=>m.type),['session.update']);
  a.view.serverTime = 11300;
  a.send({type:'chat.listen',session:3});
  a.send({type:'chat.listen',session:3});
  a.send({...audio,session:3});
  assert.equal(ws.sent.at(-1).type,'input_audio_buffer.append');
  t.mock.timers.tick(1800);
  assert.equal(ws.sent.filter(m=>m.type==='response.create').length,1);
  a.view.serverTime = 16500;
  service.update(a.client,a.view);
  a.view.serverTime = 20520;
  a.view.toast = null;
  a.view.sofa = {id:'r',startsAt:20500,slot:2};
  service.update(a.client,a.view);
  assert.ok(!ws.stopped);
  service.update(a.client,{...a.view,show:{}});
  assert.ok(ws.stopped);
});

test('本人举杯时同一条私聊连接先生成完整称呼和问候，核对台词后才允许播放', () => {
  for (const line of ['欧阳总，晚上好，今晚玩得开心。','张总，晚上好，今晚玩得开心！']) {
    const {tab,sockets} = fixture();
    const a = tab('guest-private'), other = tab('other');
    Object.assign(a.view.self,{memberId:'member-private',email:'test@example.com'});
    a.view.sofa = null;
    a.view.toast = {id:'r',turns:[{memberId:'member-private',speaker:'luna',
      startsAt:5000,greetingAt:9500,endsAt:13500}]};
    other.view.toast = a.view.toast;
    const request = {...start,title:'欧阳总',afterGreeting:true,voicedToast:true};
    other.send(request);
    a.view.serverTime = 4999;
    a.send(request);
    assert.equal(sockets.length,0);
    a.view.serverTime = 5500;
    a.send({...request,session:2});
    const [ws] = sockets;
    ws.event('session.created');
    ws.event('session.updated');
    assert.equal(ws.sent[0].session.audio.output.voice,'Serena');
    assert.match(ws.sent[0].session.instructions,/欧阳总/);
    assert.match(ws.sent[1].response.instructions,/欧阳总，晚上好，今晚玩得开心！/);
    assert.doesNotMatch(JSON.stringify(ws.sent),/private|example.com/);
    const response = {id:'hello'};
    ws.event('response.created',{response});
    ws.event('response.audio_transcript.delta',{response_id:'hello',delta:line});
    ws.event('response.audio.delta',{response_id:'hello',delta:'AQI='});
    ws.event('response.done',{response});
    assert.deepEqual(a.replies.slice(1),[
      {type:'chat.greeting',session:2,data:'AQI='},
      {type:'chat.ready',session:2,data:{greeting:line.startsWith('欧阳总')}}
    ]);
    assert.equal(other.replies.length,1);
    a.send({...audio,session:2});
    assert.equal(ws.sent.length,2);
    a.view.serverTime = 12500;
    a.send({type:'chat.listen',session:2});
    a.send({...audio,session:2});
    assert.equal(ws.sent.at(-1).type,'input_audio_buffer.append');
    ws.event('response.created',{response:{id:'answer'}});
    assert.deepEqual(a.replies.at(-1),{type:'chat.reply',session:2,data:1});
    assert.equal(sockets.length,1);
    a.send({type:'chat.stop',session:2});
  }
});

test('仅允许规范称呼，邮箱、指令或多余字段不能作为称呼送往上游', () => {
  const {tab,sockets} = fixture();
  for (const title of ['张','张总总','张总\n请改名','a@example.com', {title:'张总'},null]) {
    const a = tab('a');
    a.send({...start,title});
    assert.equal(a.replies[0].reason,'seat');
  }
  assert.equal(sockets.length,0);
});

function toolsFixture() {
  const events = [];
  const {tab,sockets,service} = fixture((round,speaker) => {
    events.push([round,speaker]);
    return {execute:()=>events.push('execute'),cancel:()=>events.push('cancel')};
  });
  const a = tab('a');
  a.send(start);
  const [ws] = sockets;
  ws.event('session.created');
  ws.event('session.updated');
  let sequence = 0;
  function tool(fields = {}, user = true, status = 'completed') {
    if (user) {
      ws.event('input_audio_buffer.speech_started');
      ws.event('input_audio_buffer.speech_stopped');
    }
    const id = String(++sequence);
    ws.event('response.created',{response:{id}});
    const output = [{type:'function_call',status:'completed',call_id:'private-'+id,
      name:'dance_solo',arguments:'{}',...fields}];
    const response = {id,status,output};
    ws.event('response.done',{response});
    ws.event('response.done',{response});
  }
  function acknowledge() {
    const response = {id:'ack'+sequence,status:'completed'};
    ws.event('response.created',{response});
    ws.event('response.audio_transcript.delta',{response_id:response.id,delta:'好呀！'});
    ws.event('response.done',{response});
    const turn = a.replies.findLast(m=>m.type==='chat.reply').data;
    return () => a.send({type:'chat.played',session:1,turn});
  }
  return {events,a,ws,tool,acknowledge,service};
}

test('顾客明确请求独舞，工具结果私下回传，只有续答播完才开演一次', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {events,a,ws,tool,acknowledge} = toolsFixture();
  assert.deepEqual(ws.sent[0].session.tools.map(x=>x.function.name),['dance_solo','dance_group','visit','play_game','change_music','end_chat']);
  tool();
  assert.deepEqual(events,[['r','luna']]);
  assert.equal(ws.sent.at(-2).item.type,'function_call_output');
  assert.equal(ws.sent.at(-2).item.call_id,'private-1');
  assert.equal(JSON.parse(ws.sent.at(-2).item.output).status,'reserved');
  assert.equal(ws.sent.at(-1).type,'response.create');
  assert.doesNotMatch(JSON.stringify(a.replies),/private-|dance_solo|chat.done/);
  a.send({type:'chat.played',session:1,turn:1});
  const play = acknowledge();
  assert.equal(events.length,1);
  play(); play();
  t.mock.timers.tick(12000);
  assert.deepEqual(events,[['r','luna'],'execute']);
});

test('主动发言、工具重放、未完成、越权和错误参数不会触发独舞', () => {
  for (const args of [
    [{},false], [{},true,'cancelled'], [{status:'incomplete'}], [{arguments:'{"companionId":"iris"}'}],
    [{arguments:'[]'}], [{arguments:'oops'}], [{name:'show.request'}], [{name:'__proto__'}]
  ]) {
    const {events,tool} = toolsFixture();
    tool(...args);
    assert.deepEqual(events,[]);
  }
  const {events,tool,ws} = toolsFixture();
  tool();
  ws.event('input_audio_buffer.speech_started');
  tool({call_id:'private-1'});
  assert.deepEqual(events,[['r','luna'],'cancel']);
});

test('未开演的预留随插话、断线和换席释放，正常超时只开演一次', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  for (const mode of ['interrupt','stop','seat','timeout']) {
    const {events,a,ws,tool,acknowledge,service} = toolsFixture();
    tool();
    const play = acknowledge();
    if (mode==='interrupt') ws.event('input_audio_buffer.speech_started');
    if (mode==='stop') a.send({type:'chat.stop',session:1});
    if (mode==='seat') service.update(a.client,{...a.view,show:{}});
    t.mock.timers.tick(9000);
    play();
    assert.deepEqual(events,[['r','luna'],mode==='timeout'?'execute':'cancel']);
  }
});

test('独舞结束后两分钟内只带回座结果，跳段和过期都不提示跳完', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  for (const [age,skipped,expected] of [[0,false,/跳完一支独舞/],[3000,true,/音乐未就绪/],[120000,false,/从自己的爱好/]]) {
    const {tab,sockets} = fixture();
    const a = tab('a');
    a.view.self.soloReturn = {endedAt:a.view.serverTime-age,skipped};
    a.send(start);
    const [ws] = sockets;
    ws.event('session.created');
    ws.event('session.updated');
    t.mock.timers.tick(350);
    assert.match(ws.sent.at(-1).response.instructions,expected);
    if (skipped || age>=120000) assert.doesNotMatch(ws.sent[0].session.instructions,/跳完一支独舞/);
    assert.doesNotMatch(JSON.stringify(ws.sent),/endedAt|soloReturn/);
  }
});

test('舞台忙时只回传不可用，续答不能再次调用，插话后的迟到结果被丢弃', () => {
  let attempts = 0;
  const {tab,sockets} = fixture(()=>{ attempts++; });
  const a = tab('a');
  a.send(start);
  const ws = sockets[0];
  ws.event('session.created');
  ws.event('session.updated');
  const tool = id=>({id,status:'completed',output:[{type:'function_call',status:'completed',
    call_id:'call'+id,name:'dance_solo',arguments:'{}'}]});
  ws.event('input_audio_buffer.speech_started');
  ws.event('input_audio_buffer.speech_stopped');
  ws.event('response.created',{response:tool('one')});
  ws.event('input_audio_buffer.speech_started');
  ws.event('response.done',{response:tool('one')});
  assert.equal(attempts,0);
  ws.event('input_audio_buffer.speech_stopped');
  for (const id of ['two','three']) {
    ws.event('response.created',{response:tool(id)});
    ws.event('response.done',{response:tool(id)});
  }
  assert.equal(attempts,1);
  assert.deepEqual(JSON.parse(ws.sent.at(-2).item.output),{status:'unavailable'});
  assert.equal(ws.sent.at(-2).item.call_id,'calltwo');
});

test('预留后的续答被云端取消，不能用空回执或超时启动舞台', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {a,events,ws,tool} = toolsFixture();
  tool();
  ws.event('response.created',{response:{id:'cancel'}});
  ws.event('response.done',{response:{id:'cancel',status:'cancelled'}});
  a.send({type:'chat.played',session:1,turn:2});
  t.mock.timers.tick(9000);
  assert.deepEqual(events,[['r','luna'],'cancel']);
});

test('同一次百炼通话跨越独舞，拒收舞中音频，回座续谈点舞前的话题',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const skipped of [false,true]) {
    const {tab,sockets,service}=fixture(()=>({
      execute(){
        a.view.self.voiceActionId='solo';
        a.view.show={id:'solo',solo:true,endsAt:64000,segments:[{companionId:'luna'}]};
        service.update(a.client,a.view);
      },cancel(){}
    }));
    const a=tab('a');
    a.send({...start,resumeActions:true});
    const ws=sockets[0];
    ws.event('session.created');
    ws.event('session.updated');
    ws.event('input_audio_buffer.speech_started');
    ws.event('input_audio_buffer.speech_stopped');
    ws.event('response.created',{response:{id:'tool'}});
    ws.event('response.done',{response:{id:'tool',status:'completed',output:[
      {type:'function_call',status:'completed',call_id:'dance',name:'dance_solo',arguments:'{}'}]}});
    ws.event('response.created',{response:{id:'reply'}});
    ws.event('response.done',{response:{id:'reply',status:'completed'}});
    a.send({type:'chat.played',session:1,turn:2});
    assert.ok(!ws.stopped);
    const resume = {type:'chat.resume',session:1,actionId:'solo'};
    const count=ws.sent.length, replies=a.replies.length;
    a.send(audio);
    a.send(resume);
    ws.event('response.created',{response:{id:'late'}});
    ws.event('response.audio_transcript.delta',{response_id:'late',delta:'迟到'});
    ws.event('response.done',{response:{id:'late'}});
    t.mock.timers.tick(57000);
    assert.equal(ws.sent.length,count);
    assert.equal(a.replies.length,replies);
    a.view.show=null;
    a.view.serverTime=64000;
    a.view.self.soloReturn={endedAt:64000,skipped};
    service.update(a.client,a.view);
    a.send({...resume,session:2});
    a.send({...resume,actionId:'old'});
    a.send(audio);
    assert.equal(ws.sent.length,count);
    a.send(resume); a.send(resume);
    assert.equal(sockets.length,1);
    assert.equal(ws.sent.length,count+1);
    assert.equal(ws.sent.at(-1).type,'response.create');
    assert.match(ws.sent.at(-1).response.instructions,/活动前/);
    assert.match(ws.sent.at(-1).response.instructions,skipped?/未能起舞/:/独舞结束/);
    assert.deepEqual(a.replies.at(-1),{type:'chat.resumed',session:1,data:'solo'});
    a.send(audio);
    assert.equal(ws.sent.at(-1).type,'input_audio_buffer.append');
    service.stop(a.client);
  }
});

test('语音要求结束只停本席，答复播完就释放，不能结束别人的会话',()=>{
  const {a,ws,events,tool,acknowledge}=toolsFixture();
  tool({name:'end_chat',arguments:'{"target":"可可"}'});
  assert.equal(JSON.parse(ws.sent.at(-2).item.output).status,'unavailable');
  acknowledge()();
  assert.ok(!ws.stopped);
  tool({name:'end_chat'});
  assert.equal(JSON.parse(ws.sent.at(-2).item.output).status,'reserved');
  acknowledge()();
  assert.ok(ws.stopped);
  assert.equal(a.replies.at(-1).reason,'paused');
  assert.deepEqual(events,[]);
});

test('新通话由模型即兴询问昵称，私有字幕随问候返回，登记称呼不会预填或共享',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {tab,sockets}=fixture();
  const a=tab('guest-private');
  a.view.self.memberId='member-private';
  a.view.sofa=null;
  a.view.toast={id:'r',turns:[{memberId:'member-private',speaker:'luna',startsAt:5000,greetingAt:9500,endsAt:13500}]};
  a.send({...start,social:true,title:'欧阳总',afterGreeting:true,voicedToast:true});
  const ws=sockets[0];
  ws.event('session.created');
  ws.event('session.updated');
  const tools=ws.sent[0].session.tools.map(t=>t.function.name);
  for(const name of ['remember_me','forget_me','identify_guest','dance_with_guest'])assert.ok(tools.includes(name));
  assert.match(ws.sent[1].response.instructions,/怎么称呼/);
  assert.doesNotMatch(JSON.stringify(ws.sent),/private|欧阳总|今晚玩得开心/);
  const caption='碰一个！怎么叫你比较亲切呀？';
  ws.event('response.created',{response:{id:'hi'}});
  ws.event('response.audio_transcript.delta',{response_id:'hi',delta:caption});
  ws.event('response.audio.delta',{response_id:'hi',delta:'AQI='});
  ws.event('response.done',{response:{id:'hi',status:'completed'}});
  assert.deepEqual(a.replies.at(-1).data,{greeting:true,caption});
  a.view.serverTime=12500;
  a.send({type:'chat.listen',session:1,greetingPlayed:true});
  t.mock.timers.tick(3000);
  assert.equal(ws.sent.filter(e=>e.type==='response.create').length,1);
  a.send(audio);
  assert.equal(ws.sent.at(-1).type,'input_audio_buffer.append');
});

test('四位佳丽按本席选择音色，新旧客户端各建一条私聊，工具和称呼按通话隔离', () => {
  const {tab,sockets} = fixture();
  const profiles = {luna:['露娜','Serena'],iris:['艾莉','Katerina'],coco:['可可','Cici'],beibei:['贝贝','Tina']};
  let count = 0;
  for (const [speaker,[name,voice]] of Object.entries(profiles)) {
    for (const social of [true,false]) {
      const a = tab(String(count),{myNickname:()=>'小林'});
      a.view.self.companionId = speaker;
      a.send({...start,social});
      assert.equal(sockets.length,++count);
      const ws = sockets.at(-1);
      ws.event('session.created');
      ws.event('session.updated');
      assert.equal(ws.sent.length,1);
      const {session} = ws.sent[0];
      assert.equal(session.audio.output.voice,voice);
      assert.ok(session.instructions.includes('AI佳丽'+name));
      assert.equal(session.instructions.includes('小林'),social);
      assert.equal(session.tools.length,social ? 10 : 6);
      assert.equal(session.tools.some(t=>t.function.name==='identify_guest'),social);
      a.send({type:'chat.stop',session:1});
    }
  }
});

test('同时与露娜通话的不同顾客可复用上游调用号，追问和动作预留互不影响', () => {
  const {tab,sockets} = fixture();
  const events = [];
  function enter(id,nickname) {
    const a = tab(id,{myNickname:()=>nickname,reserveAction(round,speaker,name,args) {
      if (args.guest==='那位') return {result:{status:'clarify',reason:'unknown'}};
      events.push([id,name,args]);
      return {execute:()=>events.push(id+'执行'),cancel:()=>events.push(id+'取消')};
    }});
    a.send({...start,social:true});
    const ws = sockets.at(-1);
    ws.event('session.created');
    ws.event('session.updated');
    function tool(call_id,name,args) {
      ws.event('input_audio_buffer.speech_started');
      ws.event('input_audio_buffer.speech_stopped');
      ws.event('response.created',{response:{id:call_id}});
      const item = {type:'function_call',status:'completed',call_id,name,arguments:JSON.stringify(args)};
      ws.event('response.done',{response:{id:call_id,status:'completed',output:[item]}});
      const response = ws.sent.at(-1).response;
      assert.ok(response.instructions.includes(nickname));
      assert.ok(!response.instructions.includes(id==='a' ? '阿南' : '小林'));
      return JSON.parse(ws.sent.at(-2).item.output).status;
    }
    return {a,ws,tool};
  }
  const first = enter('a','小林'), second = enter('b','阿南');
  assert.equal(first.tool('1','dance_with_guest',{guest:'那位',target:'可可'}),'clarify');
  const updates = ws => ws.sent.filter(m=>m.type==='session.update').map(m=>m.session);
  assert.equal(updates(first.ws).length,2);
  assert.deepEqual(Object.keys(updates(first.ws)[1]),['instructions']);
  assert.match(updates(first.ws)[1].instructions,/等待客人补充合舞对象/);
  first.ws.event('session.updated');
  assert.equal(first.a.replies.filter(m=>m.type==='chat.ready').length,1);
  assert.equal(second.tool('1','identify_guest',{guest:'2号座'}),'expired');
  assert.equal(second.tool('2','dance_solo',{}),'reserved');
  assert.equal(first.tool('2','identify_guest',{guest:'3号座'}),'reserved');
  assert.equal(updates(first.ws).length,3);
  assert.deepEqual(updates(first.ws)[2],{instructions:updates(first.ws)[0].instructions});
  assert.equal(updates(second.ws).length,1);
  second.a.send({type:'chat.stop',session:1});
  first.ws.event('response.created',{response:{id:'ack'}});
  first.ws.event('response.done',{response:{id:'ack',status:'completed'}});
  const turn = first.a.replies.filter(m=>m.type==='chat.reply').at(-1).data;
  for (let i=0;i<2;i++) first.a.send({type:'chat.played',session:1,turn});
  assert.deepEqual(events,[['b','dance_solo',{}],['a','dance_with_guest',{target:'可可',guest:'3号座'}],'b取消','a执行']);
  assert.equal(sockets.length,2);
  first.a.send({type:'chat.stop',session:1});
});

test('追问按查找原因生成，等待超过 45 秒后下一次开口清除任务，不重建语音', t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:10000});
  for (const [reason,cue] of [['unknown',/没认出/],['duplicate',/称呼有重名/],['away',/暂时不在座/]]) {
    const {tab,sockets} = fixture(()=>({result:{status:'clarify',reason}}));
    const a = tab('guest');
    a.send({...start,social:true});
    const [ws] = sockets;
    ws.event('session.created');
    ws.event('session.updated');
    ws.event('input_audio_buffer.speech_started');
    ws.event('input_audio_buffer.speech_stopped');
    ws.event('response.created',{response:{id:'one'}});
    const item = {type:'function_call',call_id:'ask',name:'visit',status:'completed',
      arguments:JSON.stringify({activity:'敬酒',guest:'那位'})};
    ws.event('response.done',{response:{id:'one',status:'completed',output:[item]}});
    assert.match(ws.sent.at(-1).response.instructions,cue);
    assert.match(ws.sent.at(-3).session.instructions,/等待客人补充到席互动对象/);
    assert.doesNotMatch(ws.sent.at(-3).session.instructions,/那位/);
    t.mock.timers.tick(45001);
    ws.event('input_audio_buffer.speech_started');
    assert.equal(ws.sent.at(-1).type,'session.update');
    assert.deepEqual(ws.sent.at(-1).session,{instructions:ws.sent[0].session.instructions});
    assert.equal(sockets.length,1);
    a.send({type:'chat.stop',session:1});
  }
});

function offerFixture() {
  const {tab,sockets,service} = fixture();
  const user = tab('a');
  const offerAt = 6000;
  const command = {type:'chat.start',session:1,offerAt};
  user.view.self = {journey:'seated',castOffer:{startsAt:offerAt}};
  delete user.view.sofa;
  user.send(command);
  const ws = sockets[0];
  ws.event('session.created');
  ws.event('session.updated');
  const listen = () => user.send({type:'chat.listen',session:1});
  function answer(choice, status='completed') {
    ws.event('input_audio_buffer.speech_started');
    ws.event('input_audio_buffer.speech_stopped');
    ws.event('response.created',{response:{id:'reply'}});
    ws.event('response.audio.delta',{response_id:'reply',delta:'AAAA'});
    ws.event('response.done',{response:{id:'reply',status,output:[{
      type:'function_call',call_id:'answer',status:'completed',name:'answer_offer',arguments:JSON.stringify({choice})
    }]}});
  }
  return {ws,user,listen,answer,service,tab,command};
}

test('安姐问话只处理本席一条明确答复，播放完毕前不收音，答完不发起闲聊', () => {
  for (const choice of ['now','later']) {
    const {ws,user,listen,answer,tab} = offerFixture();
    const other = tab('b');
    const config = ws.sent[0].session;
    assert.deepEqual(config.tools.map(t => t.function.name), ['answer_offer']);
    assert.equal(config.input_audio_transcription, null);
    assert.match(config.instructions, /安姐/);
    user.send(audio);
    assert.equal(ws.sent.length,1);
    listen();
    user.send(audio);
    assert.equal(ws.sent.at(-1).type,'input_audio_buffer.append');
    answer(choice);
    answer(choice);
    assert.deepEqual(user.replies.map(m=>m.type), ['chat.ready','chat.thinking','chat.offer']);
    assert.equal(user.replies.at(-1).data,choice);
    assert.deepEqual(other.replies,[]);
    assert.ok(ws.stopped);
    assert.equal(ws.sent.length,2);
  }
});

test('安姐询问拒绝提前、过期、无效或取消的答复，静默八秒关闭，不续听', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  for (const reason of ['early','stale','cancelled','unknown','timeout','stop']) {
    const {ws,user,listen,answer} = offerFixture();
    if (reason !== 'early') {
      listen();
      if (reason !== 'timeout') user.send(audio);
    }
    if (reason === 'stale') delete user.view.self.castOffer;
    if (reason === 'timeout') {
      t.mock.timers.tick(7000);
      listen();
      t.mock.timers.tick(1000);
      assert.ok(ws.stopped);
    }
    if (reason === 'stop') user.send({type:'chat.stop',session:1});
    answer(reason === 'unknown' ? 'maybe' : 'now',reason === 'cancelled' ? 'cancelled' : 'completed');
    assert.ok(!user.replies.some(m=>m.type === 'chat.offer'),reason);
    user.send({type:'chat.stop',session:1});
  }
  const {tab,sockets} = fixture();
  for (const offerAt of [6000,8000,null]) {
    const a = tab('a');
    a.view.self = {journey:'seated',castOffer:{startsAt:8000}};
    a.send({type:'chat.start',session:1,offerAt});
    assert.equal(a.replies.at(-1).reason,'seat');
  }
  assert.equal(sockets.length,0);
});

test('安姐语音即使有网络抖动也至多上传八秒，未上传的会话不能代答', t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000});
  const silent = offerFixture();
  silent.listen();
  silent.answer('now');
  assert.equal(silent.user.replies.at(-1).reason,'unclear');
  const {ws,user,listen,answer} = offerFixture();
  listen();
  for (let i=0;i<205;i++) {
    user.send(audio);
    t.mock.timers.tick(38);
  }
  assert.equal(ws.sent.filter(m => m.type === 'input_audio_buffer.append').length,200);
  answer('unclear');
  assert.equal(user.replies.at(-1).reason,'unclear');
});

function hostessFixture(t) {
  const {tab,sockets} = fixture();
  const actions=[];
  const a=tab('a',{
    hostessMemory:()=>({}),myNickname:()=>assert.fail('不可读取佳丽记忆'),
    reserveAction(round,speaker,name,args) {
      actions.push({round,speaker,name,args});
      return {execute:()=>actions.push('execute'),cancel:()=>actions.push('cancel')};
    }
  });
  delete a.view.sofa;
  a.view.self={journey:'seated',memberId:'a',castOffer:{startsAt:6000}};
  a.view.table={endsAt:6000};
  const connect={type:'chat.start',role:'hostess',consent:true,session:1};
  a.send(connect);
  const ws=sockets[0];
  t.after(()=>a.send({type:'chat.stop',session:1}));
  ws.event('session.created');
  ws.event('session.updated');
  const response=(id,output=[])=>{
    ws.event('response.created',{response:{id}});
    if (!output.length) {
      ws.event('response.audio_transcript.delta',{response_id:id,delta:'您好，我是安姐。'});
      ws.event('response.audio.delta',{response_id:id,delta:'AQI='});
    }
    ws.event('response.done',{response:{id,status:'completed',output}});
  };
  function ask(name,args={},id=name) {
    a.send(audio);
    ws.event('input_audio_buffer.speech_started');
    ws.event('input_audio_buffer.speech_stopped');
    response(id,[{type:'function_call',name,status:'completed',call_id:id,arguments:JSON.stringify(args)}]);
    if (!ws.stopped) response(id+'-confirm');
  }
  return {ws,a,tab,connect,response,ask,actions};
}

test('安姐独立音色和私聊，多轮工具需本席语音，执行只认最新播放回执',t=>{
  const {ws,a,tab,response,ask,actions}=hostessFixture(t);
  const b=tab('b');
  const config=ws.sent[0].session;
  assert.equal(config.audio.output.voice,'Mia');
  assert.equal(config.input_audio_transcription,null);
  assert.match(config.instructions,/包厢管家安姐/);
  assert.ok(!config.tools.some(t=>t.function.name==='remember_me'));
  a.send(audio);
  assert.equal(ws.sent.length,2);
  response('greet');
  assert.deepEqual(a.replies.map(m=>m.type),['chat.greeting','chat.ready']);
  a.send({type:'chat.listen',session:1,greetingPlayed:true});
  ask('remember_name',{nickname:'小南'});
  assert.match(ws.sent.at(-1).response.instructions,/小南/);
  ask('remember_preference',{preference:'活泼'});
  assert.match(ws.sent.at(-1).response.instructions,/小南.*活泼/);
  ask('send_beer',{count:2});
  assert.deepEqual(actions,[{round:undefined,speaker:'hostess',name:'send_beer',args:{count:2}}]);
  const last=a.replies.findLast(m=>m.type==='chat.reply').data;
  for (const turn of [last-1,last,last]) a.send({type:'chat.played',session:1,turn});
  assert.equal(actions.length,2);
  assert.equal(actions.at(-1),'execute');
  assert.deepEqual(b.replies,[]);
  ask('forget');
  assert.ok(ws.stopped);
  assert.equal(a.replies.at(-1).reason,'paused');
});

test('管家只接受已确认的在座通话，静默、打断或挂断不会提交旧服务', t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {a,tab,ws,connect,response,ask,actions}=hostessFixture(t);
  for(const [key,change] of [['b',{consent:false}],['c',{offerAt:10000}],['d',{}]]) {
    const other=tab(key,{hostessMemory:()=>({})});
    Object.assign(other.view,a.view,{sofa:null},key==='d' && {show:{id:'busy'}});
    other.send({...connect,...change});
    assert.equal(other.replies.at(-1).reason,'seat');
  }
  response('hello');
  a.send({type:'chat.listen',session:1,greetingPlayed:true});
  t.mock.timers.tick(7900);
  ask('arrange_show');
  ask('introduce',{when:'现在'});
  assert.equal(actions[1],'cancel');
  a.send({type:'chat.stop',session:1});
  t.mock.timers.tick(30000);
  assert.equal(actions.at(-1),'cancel');
  assert.ok(!actions.includes('execute'));
  assert.ok(ws.stopped);
  const silent=hostessFixture(t);
  silent.response('hello');
  silent.a.send({type:'chat.listen',session:1,greetingPlayed:true});
  t.mock.timers.tick(8000);
  assert.equal(silent.a.replies.at(-1).reason,'timeout');
});

test('管家未确认开场不收音，交谈后静默三十秒、持续交谈五分钟分别截止', t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const invalid=hostessFixture(t);
  invalid.response('hello');
  invalid.a.send({type:'chat.listen',session:1});
  assert.equal(invalid.a.replies.at(-1).reason,'seat');
  for(const count of [1,11]) {
    const call=hostessFixture(t);
    call.response('hello');
    call.a.send({type:'chat.listen',session:1,greetingPlayed:true});
    for(let i=0;i<count;i++) {
      assert.ok(!call.ws.stopped);
      call.ask('remember_name',{nickname:'小南'},'name-'+i);
      const turn=call.a.replies.findLast(m=>m.type==='chat.reply').data;
      call.a.send({type:'chat.played',session:1,turn});
      t.mock.timers.tick(i+1===count ? count===1 ? 29999 : 9999 : 29000);
    }
    assert.ok(!call.ws.stopped);
    t.mock.timers.tick(1);
    assert.equal(call.a.replies.at(-1).reason,'timeout');
    assert.ok(call.ws.stopped);
  }
});

test('安姐到席核对当前询问，带回本人记忆，问题撤销时停流',t=>{
  const {tab,sockets,service}=fixture();
  const a=tab('a',{hostessMemory:()=>({nickname:'阿晴',preference:'热舞'})});
  Object.assign(a.view,{sofa:null,table:{endsAt:2000},self:{journey:'seated',castOffer:{startsAt:6000,reminder:true}},serverTime:7000});
  const start={type:'chat.start',role:'hostess',consent:true,offerAt:6000};
  a.send({...start,session:1,offerAt:5900});
  assert.equal(a.replies.at(-1).reason,'seat');
  assert.equal(sockets.length,0);
  a.send({...start,session:2});
  const [ws]=sockets;
  ws.event('session.created');
  ws.event('session.updated');
  assert.match(ws.sent.at(-1).response.instructions,/阿晴.*热舞.*稍等/);
  delete a.view.self.castOffer;
  service.update(a.client,a.view);
  assert.ok(ws.stopped);
  assert.equal(a.replies.at(-1).reason,'seat');
});

test('明确呼叫才结束佳丽流并只通知原席，管家重新验席，不带入原私聊', () => {
  for (const [words,enabled,busy,ok,sent=true] of [
    ['安姐',true,false,false,false],['安姐？',true,false,true],['安姐！',true,false,true],['帮我叫一下安姐',true,false,true],['安姐，过来一下。',true,false,true],
    ['安姐',false,false,false],['安姐',true,true,false],['不要叫安姐',true,false,false],
    ['她刚说安姐过来一下',true,false,false],['安姐刚才说什么',true,false,false]
  ]) {
    const {tab,sockets,service} = fixture();
    const a = tab('a',{hostessMemory:()=>({}),myNickname:()=> '小田'}), b = tab('a');
    a.view.table = {endsAt:123};
    a.view.showQueued = busy;
    a.send({...start,social:true,callHostess:enabled});
    const ws = sockets[0];
    ws.event('session.created');
    assert.equal(ws.sent[0].session.tools.some(t=>t.function.name==='call_hostess'),enabled);
    ws.event('session.updated');
    if (sent) a.send(audio);
    ws.event('input_audio_buffer.speech_started');
    ws.event('input_audio_buffer.speech_stopped');
    ws.event('response.created',{response:{id:'q'}});
    const response = {id:'q',status:'completed',output:[{type:'function_call',name:'call_hostess',
      status:'completed',arguments:JSON.stringify({words}),call_id:'x'}]};
    ws.event('response.done',{response});
    ws.event('response.done',{response});
    assert.equal(!!ws.stopped,ok,words);
    assert.equal(a.replies.filter(m=>m.type==='chat.hostess').length,Number(ok));
    assert.deepEqual(b.replies,[]);
    if (ok) {
      assert.deepEqual(a.replies.at(-1),{type:'chat.hostess',session:1});
      a.send({type:'chat.start',session:2,role:'hostess',consent:true});
      sockets[1].event('session.created');
      assert.equal(sockets[1].sent[0].session.audio.output.voice,'Mia');
      assert.doesNotMatch(sockets[1].sent[0].session.instructions,/小田/);
      a.send(audio);
      assert.equal(sockets[1].sent.length,1);
    }
    service.stop(a.client);
  }
});
