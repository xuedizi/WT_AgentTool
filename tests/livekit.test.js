import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TokenVerifier } from 'livekit-server-sdk';
import { livekitConfig, signJoin, livekitAssets } from '../server/livekit.js';
import { sessions } from '../server/voice-sessions.js';

const env = {NODE_ENV:'production', LIVEKIT_URL:'wss://rooms.example.org',
  LIVEKIT_API_URL:'http://livekit:7880', LIVEKIT_API_KEY:'local_key', LIVEKIT_API_SECRET:'z'.repeat(48)};

test('生产默认 LiveKit，配置错误拒绝启动，Mesh 只可整实例显式回退', () => {
  assert.equal(livekitConfig(env).url,env.LIVEKIT_URL);
  assert.equal(livekitConfig({...env,KTV_VOICE_TRANSPORT:'mesh'}),null);
  for (const bad of [{LIVEKIT_API_SECRET:''},{LIVEKIT_URL:'ws://rooms.example.org'},
    {LIVEKIT_URL:'wss://name:pass@rooms.example.org'},{LIVEKIT_URL:'wss://rooms.example.org/?token=1'},
    {LIVEKIT_API_URL:'http://outside.example.org'}, {KTV_VOICE_TRANSPORT:'unknown'}]) {
    assert.throws(()=>livekitConfig({...env,...bad}),/LiveKit/);
  }
  assert.throws(()=>livekitConfig({NODE_ENV:'production'}),/LiveKit/);
});

test('签发的短时令牌限房、限身份，只听不能发布，开麦仅可发麦克风',async()=>{
  const config=livekitConfig(env);
  const verifier=new TokenVerifier(env.LIVEKIT_API_KEY,env.LIVEKIT_API_SECRET);
  for(const mode of ['mic','listen']){
    const token=await signJoin(config,'room','identity',mode);
    const {video,sub,exp,nbf}=await verifier.verify(token);
    assert.equal(video.room,'room');
    assert.equal(sub,'identity');
    assert.equal(video.roomJoin,true);
    assert.equal(video.canSubscribe,true);
    assert.equal(video.canPublishData,false);
    assert.equal(video.canPublish,mode==='mic');
    if(mode==='mic')assert.deepEqual(video.canPublishSources,['microphone']);
    assert.ok(!video.roomAdmin && !video.roomCreate && !video.roomRecord);
    assert.ok(exp-nbf<=60);
  }
});

test('同源客户端白名单包含 SDK 与许可证，不含配置、测试脚本和服务端',async()=>{
  const files=await livekitAssets();
  assert.deepEqual([...files.keys()].sort(),['/v2/voice-transport.js','/vendor/livekit-2.26.3.js','/vendor/livekit-LICENSE.txt']);
  assert.match(files.get('/v2/voice-transport.js').toString(),/voice\.sfu\.join/);
  assert.doesNotMatch(files.get('/v2/voice-transport.js').toString(),/pilotIce|lab-sdk/);
});

test('业务断线清退后重入使用新媒体房间，已失效的令牌不能进入新一轮',async()=>{
  const names=[];
  const s=sessions({issue:async name=>{names.push(name);return 'synthetic';}, revoke:async()=>{},stop:()=>assert.fail()});
  const c={roomId:'r',memberId:'m'};
  const join=id=>s.signal(c,{type:'voice.sfu.join',session:id.repeat(18),mode:'listen'},()=>{},()=>true);
  join('a');
  await s.drain();
  s.leave(c);
  await s.drain();
  join('b');
  await s.drain();
  assert.equal(names.length,2);
  assert.notEqual(names[0],names[1]);
});

test('撤权暂时失败时先重试，旧代未清退前不会签发下一代',async()=>{
  const {revokeParticipant}=await import('../server/livekit.js');
  const attempts=[];
  const admin={async removeParticipant(room,id,opts) {
    attempts.push([room,id,opts.revokeTokenTs]);
    if(attempts.length===1) throw Error('transient');
  }};
  await revokeParticipant(admin,'room','identity');
  assert.equal(attempts.length,2);
  assert.deepEqual(attempts[0],attempts[1]);
});

test('清退持续失败仅封锁本房，其他房间可继续加入，清理完成后使用新房名',async()=>{
  const deleted=Promise.withResolvers();
  const outgoing=[], grants=[];
  const service=sessions({
    issue:async name=>{grants.push(name);return 'synthetic';},
    revoke:async()=>{throw Error('offline');},
    isolate:()=>deleted.promise,
    stop:()=>assert.fail()
  });
  const a={roomId:'a',memberId:'m'},b={roomId:'b',memberId:'n'};
  const join=(c,id)=>service.signal(c,{type:'voice.sfu.join',session:id.repeat(20),mode:'listen'},
    m=>outgoing.push(m.type),()=>true);
  join(a,'a');
  await service.drain();
  service.leave(a);
  await new Promise(resolve=>setImmediate(resolve));
  join(a,'b');
  assert.equal(outgoing.at(-1),'voice.sfu.closed');
  join(b,'c');
  await service.drain('b');
  assert.equal(grants.length,2);
  deleted.resolve();
  await service.drain();
  join(a,'d');
  await service.drain();
  assert.equal(new Set(grants).size,3);
});

test('正式入口只在 LiveKit 模式提供固定 SDK，拒绝任意模块和凭据路径',async()=>{
  const {handleRequest}=await import('../scripts/server-handler.mjs');
  const files=await livekitAssets();
  async function read(url,assets) {
    const result={};
    await handleRequest({url,method:'GET'},{
      writeHead(code,headers){Object.assign(result,{code,headers});},
      end(bytes){result.bytes=bytes;}
    },assets);
    return result;
  }
  const transport=await read('/v2/voice-transport.js',files);
  assert.equal(transport.headers['Cache-Control'],'no-store');
  assert.match(transport.bytes.toString(),/voice\.sfu\.join/);
  assert.match((await read('/v2/voice-transport.js')).bytes.toString(),/mesh-voice/);
  assert.equal((await read('/vendor/livekit-2.26.3.js',files)).headers['Cache-Control'],'public, max-age=31536000, immutable');
  assert.equal((await read('/vendor/livekit-2.26.3.js?retry=1',files)).headers['Cache-Control'],'no-store');
  assert.equal((await read('/vendor/livekit-LICENSE.txt',files)).headers['Cache-Control'],'no-store');
  assert.equal((await read('/vendor/livekit-2.26.3.js?retry=1',files)).code,200);
  assert.equal((await read('/vendor/livekit-2.26.3.js')).code,404);
  for(const url of ['/server/livekit.js','/node_modules/livekit-client/package.json',
      '/.ktv-livekit/keys.json','/vendor/livekit-2.26.3.js.map','/lab-sdk.js']) {
    assert.equal((await read(url,files)).code,404);
  }
});
