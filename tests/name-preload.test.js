import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareNameModel,listenNames} from '../v2/role-names.js';
import {nameAssetPath,nameRuntimeFiles} from '../src/name-assets.js';
import {handleRequest} from '../scripts/server-handler.mjs';

test('本机模型只对匹配内容摘要的 URL 长缓存，旧入口重验证，压缩副本不可直接访问',async()=>{
  async function head(url) {
    let result;
    await handleRequest({method:'HEAD',url},{writeHead(status,headers){result={status,headers};},end(){}});
    return result;
  }
  for (const file of nameRuntimeFiles) {
    const path=nameAssetPath(file);
    const {status,headers}=await head(path);
    assert.equal(status,200);
    assert.equal(headers.Vary,'Accept-Encoding');
    assert.equal(headers['Cache-Control'],'public, max-age=31536000, immutable');
    assert.equal((await head(path+'x')).status,404);
    const plain='/vendor/'+file;
    assert.match((await head(plain)).headers['Cache-Control'],/must-revalidate/);
    assert.equal((await head(plain+'.br')).status,404);
  }
});

function setup(t) {
  const globals=['Worker','window','document'];
  const prior=globals.map(k=>globalThis[k]);
  const workers=[];
  globalThis.Worker=class {
    constructor(){workers.push(this);}
    terminate(){this.stopped=true;}
    ready(){return this.onmessage({data:{ready:true}});}
  };
  globalThis.document=new EventTarget();
  globalThis.window=Object.assign(new EventTarget(),{Worker,WebAssembly,AudioWorkletNode:class{}});
  t.after(()=>globals.forEach((k,i)=>{
    if (prior[i]===undefined) delete globalThis[k];else globalThis[k]=prior[i];
  }));
  const input={starts:0,async packets(local){
    assert.equal(local,true);
    input.starts++;
    return ()=>input.stopped=true;
  }};
  function start(prepared) {
    const listener=listenNames(input,()=>{},()=>{},()=>false,undefined,undefined,prepared);
    t.after(()=>listener.close());
    listener.start();
    return listener;
  }
  return {input,workers,start};
}

for (const ready of [true,false]) test('入座只接管一次'+(ready?'已就绪':'仍在下载')+'的模型，准备阶段不接入采集',async t=>{
  const {input,workers,start}=setup(t);
  const warm=prepareNameModel();
  if (ready) await workers[0].ready();
  assert.equal(input.starts,0);
  const listener=start(warm);
  assert.equal(workers.length,1);
  assert.equal(warm.take(),undefined);
  warm.close();
  assert.ok(!workers[0].stopped);
  if (!ready) {
    assert.equal(listener.mode,'checking');
    assert.equal(input.starts,0);
    await workers[0].ready();
  }
  await Promise.resolve();
  assert.equal(listener.mode,'local');
  assert.equal(input.starts,1);
  listener.close();
  assert.ok(input.stopped && workers[0].stopped);
});

test('取消、切后台、离页、失败与超时清除预热，迟到的就绪事件无效',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {workers,input,start}=setup(t);
  for (const reason of ['cancel','hidden','pagehide','error','timeout','idle']) {
    const warm=prepareNameModel();
    const worker=workers.at(-1),late=worker.onmessage;
    if (reason==='cancel') warm.close();
    if (reason==='hidden') {
      document.hidden=true;
      document.dispatchEvent(new Event('visibilitychange'));
      assert.equal(prepareNameModel(),undefined);
      document.hidden=false;
    }
    if (reason==='pagehide') window.dispatchEvent(new Event('pagehide'));
    if (reason==='error') worker.onerror();
    if (reason==='timeout') t.mock.timers.tick(90000);
    if (reason==='idle') { worker.ready();t.mock.timers.tick(600000); }
    late({data:{ready:true}});
    assert.equal(warm.active,false);
    assert.ok(worker.stopped);
    assert.equal(input.starts,0);
    const listener=start(warm);
    assert.notEqual(workers.at(-1),worker);
    listener.close();
  }
});
