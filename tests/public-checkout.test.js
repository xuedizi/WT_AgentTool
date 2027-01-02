import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {aiEntries} from '../src/aigirl.js';
import {readRuntimeManifest, readPublishedModels} from '../scripts/public-assets.mjs';
import {handleRequest} from '../scripts/server-handler.mjs';

const ids = aiEntries.map(([id]) => id);

test('公开副本只替换七位受限角色，部分导入和缺少受邀发布素材均报错', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ktv-public-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const assets = join(root, 'assets');
  await mkdir(join(assets, 'characters'), {recursive:true});
  await mkdir(join(assets, 'portraits'));
  const source = await readFile('assets/scene.json');
  await writeFile(join(assets, 'scene.json'), source);
  const manifest = await readRuntimeManifest(root);
  assert.deepEqual(manifest.standins, ids);
  assert.deepEqual(Object.keys(manifest.characters), Object.keys(JSON.parse(source).characters).filter(id => !ids.includes(id)));
  const models = await readPublishedModels(root);
  for (const id of ids) assert.ok(!models.has('characters/'+id+'.glb'));
  await assert.rejects(readRuntimeManifest(root, {requireInvited:true}), /受邀/);
  for (const id of ids) await writeFile(join(assets,'characters',id+'.glb'), 'fixture');
  await assert.rejects(readRuntimeManifest(root), /不完整/);
  for (const id of ids) await writeFile(join(assets,'portraits',id+'.png'), 'fixture');
  assert.deepEqual(await readRuntimeManifest(root, {requireInvited:true}), JSON.parse(source));
});

test('本地服务仅为已安装的角色提供模型与头像', async () => {
  async function request(url, method='HEAD') {
    const result = {};
    await handleRequest({url,method}, {writeHead(status){result.status=status;},end(body){result.body=body;}});
    return result;
  }
  const manifest = JSON.parse((await request('/assets/scene.json','GET')).body);
  assert.deepEqual(manifest, await readRuntimeManifest('.'));
  for (const id of ids) {
    const status = manifest.standins?.includes(id) ? 404 : 200;
    assert.equal((await request('/assets/characters/'+id+'.glb')).status, status);
    assert.equal((await request('/assets/portraits/'+id+'.png')).status, status);
  }
});
