import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseGLB, writeGLB } from '../scripts/glb-tools.mjs';

const run = promisify(execFile);
const repo = resolve(import.meta.dirname, '..');

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'ktv-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of ['src', 'v2', 'server', 'vendor', 'index.html', 'favicon.svg'])
    await symlink(join(repo, path), join(root, path));
  for (const path of ['package.json', 'package-lock.json']) await cp(join(repo, path), join(root, path));
  await cp(join(repo, 'scripts'), join(root, 'scripts'), {recursive:true, filter: file => !file.endsWith('/art')});
  await cp(join(repo, 'deploy'), join(root, 'deploy'), { recursive: true });
  await mkdir(join(root, 'assets'));
  return root;
}

const avatar = {url:'./assets/standin.glb', rig:'rocketbox'};

async function copyAnimatedAvatar(root) {
  // Attach a one-second clip to a real skin so either rig mode can import this fixture.
  const source = await readFile(join(repo, 'assets/characters/hostess.glb'));
  const {json, binary} = parseGLB(source);
  const keys = new Float32Array([0, 1, 0, 0, 0, 0, 1, 0]);
  const offset = binary.byteLength;
  const timeView = json.bufferViews.push({buffer:0, byteOffset:offset, byteLength:8}) - 1;
  const keyView = json.bufferViews.push({buffer:0, byteOffset:offset+8, byteLength:24}) - 1;
  const input = json.accessors.push({bufferView:timeView, componentType:5126, type:'SCALAR', count:2, min:[0], max:[1]}) - 1;
  const output = json.accessors.push({bufferView:keyView, componentType:5126, type:'VEC3', count:2}) - 1;
  json.animations = [{name:'Tap', samplers:[{input, output}],
    channels:[{sampler:0, target:{node:0, path:'translation'}}]}];
  const data = Buffer.concat([binary, Buffer.from(keys.buffer)]);
  json.buffers[0].byteLength = data.byteLength;
  await writeFile(join(root, 'assets/standin.glb'), writeGLB(json, data));
}

test('发布脚本导入正式角色、动作与场馆，失败时保留上次的部署包', async t => {
  const root = await workspace(t);
  await copyAnimatedAvatar(root);
  const release = () => run('sh', ['deploy/aliyun/package.sh'], {cwd:root});
  const archive = join(root, 'work/releases/ktv-demo.tar.gz');
  async function save(characters, venue = null) {
    await writeFile(join(root, 'assets/scene.json'), JSON.stringify({version:1, characters, venue,
      previews:{draft:{url:'./assets/unpublished.glb'}}}));
  }
  await save({hostess:{url:avatar.url, animations:{selectSong:'Tap'}}}, {url:avatar.url});
  const manifest = join(root, 'package.json');
  const lockfile = join(root, 'package-lock.json');
  const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
  const pkg = await readJson(manifest);
  const lock = await readJson(lockfile);
  pkg.version = lock.version = lock.packages[''].version = '0.1.9';
  await writeFile(manifest, JSON.stringify(pkg));
  await writeFile(lockfile, JSON.stringify(lock));
  const changelog = join(root, 'CHANGELOG.md');
  const feature = '- 入座后可邀请朋友加入包厢。\n';
  const notes = `## 0.1.10\n\n${feature}`;
  const history = '## 0.0.1\n\n- 可以登记邮箱。\n';
  await writeFile(changelog, `# 更新日志\n\n## 未发布\n\n${feature}\n${history}`);
  const attempts = await Promise.allSettled([release(), release()]);
  assert.equal(attempts.filter(attempt => attempt.status === 'fulfilled').length, 1);
  const result = attempts.find(attempt => attempt.status === 'fulfilled').value;
  assert.ok(result.stdout.includes(notes));
  assert.ok(!result.stdout.includes(history));
  assert.equal((await readJson(manifest)).version, '0.1.10');
  assert.equal((await readJson(lockfile)).packages[''].version, '0.1.10');
  const published = await readFile(changelog, 'utf8');
  assert.ok(published.includes(notes));
  assert.ok(published.includes(history));
  const bundledJson = async path =>
    JSON.parse((await run('tar', ['-xOzf', archive, 'ktv-demo/app/' + path])).stdout);
  assert.equal((await bundledJson('package.json')).version, '0.1.10');
  assert.equal((await bundledJson('package-lock.json')).version, '0.1.10');
  const bundled = await run('tar', ['-xOzf', archive, 'ktv-demo/CHANGELOG.md']);
  assert.equal(bundled.stdout, notes);
  for (const invalid of [published, `## 未发布\n\n${history}`]) {
    await writeFile(changelog, invalid);
    await assert.rejects(release(), error => error.stderr.includes('CHANGELOG.md'));
    assert.equal((await readJson(manifest)).version, '0.1.10');
  }
  const next = '- 可以在包厢开麦。';
  await writeFile(changelog, `## 未发布\n\n${next}\n\n${notes}\n${history}`);
  assert.ok((await release()).stdout.includes(`## 0.1.11\n\n${next}`));
  const good = await readFile(archive);
  const draft = '## 未发布\n\n- 新增场馆。\n\n' + await readFile(changelog, 'utf8');
  await writeFile(changelog, draft);
  const contents = await run('tar', ['-tzf',archive]);
  assert.match(contents.stdout, /ktv-demo\/app\/assets\/standin\.glb/);
  // Valid GLB framing and JSON, but an invalid mesh reference when Babylon imports the scene.
  await writeFile(join(root,'assets/hall.glb'), writeGLB({asset:{version:'2.0'}, scene:0,
    scenes:[{nodes:[0]}], nodes:[{mesh:12}], meshes:[]}, new Uint8Array()));
  const {json, binary} = parseGLB(await readFile(join(root,'assets/standin.glb')));
  const image = {...json, images:[{uri:'outfit.png'}]};
  await writeFile(join(root,'assets/image.glb'), writeGLB(image, binary));
  const buffer = {...json, buffers:[...json.buffers, {uri:'motion.bin', byteLength:4}]};
  await writeFile(join(root,'assets/buffer.glb'), writeGLB(buffer, binary));
  const cases = [
    [{guest:{url:'./assets/image.glb'}}, null, ['guest','./assets/image.glb','outfit.png']],
    [{}, {url:'./assets/buffer.glb'}, ['venue','./assets/buffer.glb','motion.bin']],
    [{hostess:{url:avatar.url, animations:{dance:'Typo'}}}, null, ['hostess',avatar.url,'dance','Typo']],
    [{hostess:{url:avatar.url, animations:{selectSong:'hostess:Tap'}}}, null, ['hostess',avatar.url,'selectSong','hostess:Tap']],
    [{hostess:{...avatar, animations:{dance:'Typo'}}}, null, ['hostess',avatar.url,'dance','Typo']],
    [{hostess:{...avatar, animations:{selectSong:'Tap'}}}, null, ['hostess',avatar.url,'selectSong','Tap','rocketbox']],
    [{}, {url:'./assets/hall.glb'}, ['venue','./assets/hall.glb']],
    [{guest:{url:'./assets/absent.glb'}}, null, ['guest','./assets/absent.glb']],
    [{guest:{url:avatar.url, animations:{bow:'Bow'}}}, null, ['guest',avatar.url,'bow','Bow']],
  ];
  for (const [characters, venue, diagnostics] of cases) {
    await save(characters, venue);
    await assert.rejects(release(), error => {
      assert.ok(error.code > 0);
      for (const detail of diagnostics) assert.ok(error.stderr.includes(detail), error.stderr);
      return true;
    }, '无效资源应阻止部署包发布：' + diagnostics.join(' '));
    assert.ok(good.equals(await readFile(archive)), '上次的部署包应保持完整');
    assert.equal((await readJson(manifest)).version, '0.1.11');
    assert.equal((await readJson(lockfile)).version, '0.1.11');
    assert.equal(await readFile(changelog, 'utf8'), draft);
  }
});
