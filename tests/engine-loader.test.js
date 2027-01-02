import test from 'node:test';
import assert from 'node:assert/strict';
import {loadBabylon} from '../src/engine-loader.js';
test('引擎本地缺失时尝试固定版本远程资源，两者失败明确拒绝',async()=>{
 const urls=[];await assert.rejects(loadBabylon({namespace:()=>null,loadScript:async url=>{urls.push(url);throw Error('offline');}}),/3D 引擎/);
 assert.equal(urls.length,2);assert.equal(urls[0],'./vendor/babylon-8.0.0.js');assert.match(urls[1],/babylonjs@8\.0\.0/);
});
test('已有引擎不再下载，下载成功仍检查真实命名空间',async()=>{
 const B={Engine:class{},Scene:class{}};assert.equal(await loadBabylon({namespace:()=>B,loadScript:()=>{throw Error('unexpected');}}),B);
 await assert.rejects(loadBabylon({namespace:()=>null,loadScript:async()=>{}}),/3D 引擎/);
});
test('本地成功后不再请求 CDN',async()=>{
 let B=null;const urls=[];const result=await loadBabylon({namespace:()=>B,loadScript:async url=>{urls.push(url);B={Engine:class{},Scene:class{}};}});assert.equal(result,B);assert.equal(urls.length,1);
});

test('overlapping scene mounts share each script download and a failed download can be retried', async (t) => {
  const nodes = [];
  t.mock.method(globalThis, 'setTimeout', () => 0);
  const previous = globalThis.document;
  globalThis.document = { head: {append: node => nodes.push(node)}, createElement: () => ({ relList: { supports: () => true }, remove() {} }) };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  const { loadScript } = await import('../src/engine-loader.js');
  const first = loadScript('/engine.js'), next = loadScript('/engine.js');
  const results = Promise.allSettled([first, next]);
  assert.equal(nodes.length, 1);
  nodes[0].onerror();
  assert.deepEqual((await results).map(item => item.status), ['rejected', 'rejected']);
  const retry = loadScript('/engine.js');
  assert.equal(nodes.length, 2);
  assert.notEqual(nodes[1].href, nodes[0].href);
  nodes[1].onload();
  assert.equal(nodes[2].src, nodes[1].href);
  assert.equal(nodes.length, 3);
  nodes[2].onload();
  await retry;
});

test('a late timed-out download cannot execute alongside its fallback', async (t) => {
  const nodes = [];
  let deadline;
  t.mock.method(globalThis, 'setTimeout', callback => { deadline = callback; return 0; });
  const previous = globalThis.document;
  globalThis.document = { head: {append: node => nodes.push(node)}, createElement: tag => ({ tag, relList: { supports: () => true }, remove() {} }) };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  const { loadScript } = await import('../src/engine-loader.js');
  const late = loadScript('/slow.js');
  const lateLoad = nodes[0].onload;
  deadline();
  await assert.rejects(late, /超时/);
  lateLoad();
  assert.equal(nodes.filter(node => node.tag === 'script').length, 0);
});

test('re-entering while the CDN is pending joins the same fallback attempt', async (t) => {
  const nodes = [];
  t.mock.method(globalThis, 'setTimeout', () => 0);
  const previous = globalThis.document;
  globalThis.document = { head: { append: node => nodes.push(node) }, createElement: () => ({ relList: { supports: () => true }, remove() {} }) };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  const initial = loadBabylon();
  nodes[0].onerror();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.length, 2);
  const reentry = loadBabylon();
  assert.equal(nodes.length, 2);
  const results = Promise.allSettled([initial, reentry]);
  nodes[1].onerror();
  assert.deepEqual((await results).map(item => item.status), ['rejected', 'rejected']);
});

test('无脚本预加载支持时，同一脚本直接加载一次', async t => {
  const { loadScript } = await import('../src/engine-loader.js');
  const nodes = [];
  const previous = globalThis.document;
  globalThis.document = {
    head: { append: node => nodes.push(node) },
    createElement: tag => ({ tag, relList: { supports: () => false }, remove() {} })
  };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  t.mock.method(globalThis, 'setTimeout', () => 0);
  const first = loadScript('/mobile.js');
  const second = loadScript('/mobile.js');
  assert.deepEqual(nodes.map(node => node.src), ['/mobile.js']);
  nodes[0].onload();
  await Promise.all([first, second]);
});

test('CDN 优先时远程失败回到本地，成功后不再加载第二份', async () => {
  for (const fail of [true, false]) {
    let B;
    const urls = [];
    await loadBabylon({ remoteFirst: true, namespace: () => B, loadScript: async url => {
      urls.push(url);
      if (fail && urls.length === 1) throw Error('offline');
      B = { Engine: class {}, Scene: class {} };
    }});
    assert.match(urls[0], /^https:\/\/cdn\.jsdelivr\.net\/npm\/babylonjs@8\.0\.0\//);
    assert.equal(urls.length, fail ? 2 : 1);
    if (fail) assert.equal(urls[1], './vendor/babylon-8.0.0.js');
  }
});

test('引擎和 GLB 插件的 CDN 摘要与发布包相同，预加载与执行都校验', async t => {
  const { createHash } = await import('node:crypto');
  const { readFile } = await import('node:fs/promises');
  const { loadScript } = await import('../src/engine-loader.js');
  const nodes = [];
  const previous = globalThis.document;
  globalThis.document = {head:{append:node=>nodes.push(node)},createElement:()=>({remove(){},relList:{supports:()=>true}})};
  t.after(() => { if (previous) globalThis.document=previous; else delete globalThis.document; });
  for (const [remote,local] of [['babylonjs@8.0.0/babylon.js','babylon'],['babylonjs-loaders@8.0.0/babylonjs.loaders.min.js','babylon-loaders']]) {
    const bytes = await readFile('vendor/'+local+'-8.0.0.js');
    const expected = 'sha384-'+createHash('sha384').update(bytes).digest('base64');
    const request = loadScript('https://cdn.jsdelivr.net/npm/'+remote);
    assert.equal(nodes.at(-1).integrity,expected);
    nodes.at(-1).onload();
    assert.equal(nodes.at(-1).integrity,expected);
    nodes.at(-1).onload();
    await request;
  }
});
