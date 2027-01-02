import test from 'node:test';
import assert from 'node:assert/strict';
import {validateAssets,SceneAssets} from '../src/scene-assets.js';
test('资产清单允许同域 GLB，拒绝外域、遍历和不合法比例',()=>{
 assert.equal(validateAssets({version:1,venue:{url:'./assets/lounge.glb',scale:1},characters:{hostess:{url:'./assets/hostess.glb',animations:{idle:'Idle'}}}}).version,1);
 for(const url of ['https://example.com/a.glb','./assets/../secret.glb','./assets/%2e%2e/x.glb','//x/a.glb','./assets/x.js'])assert.throws(()=>validateAssets({version:1,venue:{url}}));
 assert.throws(()=>validateAssets({version:1,venue:{url:'./assets/a.glb',scale:0}}));
});
test('模型销毁后才加载完成时立即释放，不复活旧场景',async()=>{
 let resolve;const disposed=[];const assets=new SceneAssets({load:()=>new Promise(r=>resolve=r)});
 const pending=assets.get('hostess',{url:'./assets/hostess.glb'});assets.destroy();resolve({dispose(){disposed.push(true);}});
 assert.equal(await pending,null);assert.equal(disposed.length,1);
});
test('失败的模型不阻断其他模型，并能报告具体资源',async()=>{
 const errors=[];const assets=new SceneAssets({load:async()=>{throw Error('invalid GLB');},onError:(...v)=>errors.push(v)});
 assert.equal(await assets.get('hostess',{url:'./assets/hostess.glb'}),null);assert.equal(errors.length,1);assets.destroy();
});
test('资产清单读取不依赖 AbortSignal.timeout，超时后释放请求',async()=>{
 const {readAssetManifest}=await import('../src/scene-assets.js');
 const old=AbortSignal.timeout;AbortSignal.timeout=undefined;
 try{
  const value=await readAssetManifest({fetch:async()=>({ok:true,json:async()=>({version:1,characters:{}})})});assert.equal(value.version,1);
  let aborted=false;
  await assert.rejects(readAssetManifest({timeoutMs:5,fetch:async(url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{aborted=true;reject(Error('aborted'));}))}),/aborted/);assert.equal(aborted,true);
 }finally{AbortSignal.timeout=old;}
});
test('草稿清单也执行同域模型路径校验，不影响正式角色清单',()=>{
 assert.equal(validateAssets({version:1,characters:{},previews:{luna:{url:'./assets/characters/luna-draft.glb'}}}).characters.luna,undefined);
 assert.throws(()=>validateAssets({version:1,previews:{luna:{url:'https://other.test/model.glb'}}}));
});
test('换批后释放离场角色容器，已退休的异步加载不能覆盖新一批',async()=>{
 const pending=[],disposed=[];const assets=new SceneAssets({load:()=>new Promise(resolve=>pending.push(resolve))});
 const old=assets.get('luna',{});assets.retain(new Set());const fresh=assets.get('luna',{});
 pending[0]({dispose(){disposed.push('old');}});assert.equal(await old,null);
 const current={dispose(){disposed.push('fresh');}};pending[1](current);assert.equal(await fresh,current);
 assets.retain(new Set(['luna']));assert.deepEqual(disposed,['old']);assets.retain(new Set());assert.deepEqual(disposed,['old','fresh']);
 assets.destroy();assert.deepEqual(disposed,['old','fresh']);
});
test('同步加载异常也能报告失败而不触发未初始化变量错误',async()=>{
 const errors=[];const assets=new SceneAssets({load(){throw Error('同步资源错误');},onError:(key,error)=>errors.push(error.message)});
 assert.equal(await assets.get('iris',{}),null);assert.deepEqual(errors,['同步资源错误']);assets.destroy();
});

test('仅显式重试失败资源，合并并发请求且不替换健康容器', async () => {
  let calls = 0, finish;
  const errors = [];
  const assets = new SceneAssets({
    load() {
      if (++calls === 1) throw Error('offline');
      return new Promise(resolve => { finish = resolve; });
    },
    onError: key => errors.push(key)
  });
  assert.equal(await assets.get('luna', {}), null);
  assert.deepEqual(errors, ['luna']);
  assert.equal(await assets.get('luna', {}), null);
  assert.equal(calls, 1);
  const retry = assets.retry('luna', {});
  assert.equal(assets.retry('luna', {}), retry);
  const container = { dispose() {} };
  finish(container);
  assert.equal(await retry, container);
  assert.equal(await assets.retry('luna', {}), container);
  assert.equal(calls, 2);
  assets.destroy();
});

test('人物下载只有新字节才能延长超时，离场清理，迟到容器不挂载', async t => {
  const {loadCharacterContainer} = await import('../src/scene-assets.js');
  const controller = new AbortController();
  t.mock.timers.enable({apis:['setTimeout']});
  let progress, finish, disposed = 0;
  const start = report => new Promise(resolve => {progress = report; finish = resolve;});
  const request = loadCharacterContainer(start,controller.signal,1000);
  t.mock.timers.tick(900);
  progress({loaded:100});
  t.mock.timers.tick(900);
  progress({loaded:100});
  t.mock.timers.tick(100);
  await assert.rejects(request,/超时/);
  finish({dispose(){disposed++;}});
  await Promise.resolve();
  const next = loadCharacterContainer(start,controller.signal);
  controller.abort();
  await assert.rejects(next,/离场/);
  finish({dispose(){disposed++;}});
  await Promise.resolve();
  assert.equal(disposed,2);
});
