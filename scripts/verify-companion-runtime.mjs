// Exercise the production importer and renderer without a GPU or image decoder.
import { readFile, writeFile } from 'node:fs/promises';
import {verifyNameAssets} from './verify-name-assets.mjs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { parseGLB } from './glb-tools.mjs';
import { BabylonRenderer } from '../src/babylon-renderer.js';
import { readRuntimeManifest } from './public-assets.mjs';
import { SceneAssets } from '../src/scene-assets.js';
import { activeCompanionIds } from '../src/companion-profiles.js';

function exerciseRig(renderer, people, person, item) {
  const thigh = item.rig.nodes.get('Bip01 L Thigh').node;
  let standingThigh, standingHeight;
  for (const pose of [{}, {walking:true}, {seated:true, sitAmount:1}, {active:true}, {blinkAmount:1}]) {
    renderer.syncPeople({time:1.2, people:people.map(p => p === person ? {...p, ...pose} : p)});
    renderer.scene.render();
    for (const skeleton of item.entries.skeletons)
      for (const bone of skeleton.bones)
        assert.ok(Array.from(bone.getFinalMatrix().m).every(Number.isFinite), '骨骼矩阵无效');
    const rotation = Array.from(thigh.rotationQuaternion.asArray());
    if (!standingThigh) {
      standingThigh = rotation;
      standingHeight = item.model.position.y;
    }
    if (pose.walking || pose.seated) assert.notDeepEqual(rotation, standingThigh, '行走/坐姿应改变腿骨旋转');
    if (pose.seated) assert.ok(Math.abs(item.model.position.y - standingHeight + .392) < 1e-5, '坐姿应降低模型高度');
    const target = (manager, name) => Array.from({length:manager.numTargets}, (_, i) => manager.getTarget(i)).find(t => t.name === name);
    if (pose.active) assert.ok(target(item.rig.morphs[0], 'AA_VI_10_aa')?.influence > .18, '交谈应驱动口型');
    if (pose.blinkAmount === 1)
      for (const manager of item.rig.morphs) assert.equal(target(manager, 'AK_09_EyeBlinkLeft')?.influence, 1, '眨眼应驱动眼部表情');
  }
}

function checkCharacter(renderer, people, person) {
  const item = renderer.people.get(person.id);
  assert.ok(item.model, '无法实例化角色');
  assert.equal(item.standin.root.isEnabled(), false, '角色仍显示替身');
  const states = [];
  for (const [action, name] of Object.entries(item.definition.animations ?? {})) {
    const label = `${action} → ${name}`;
    const clip = item.entries.animationGroups.find(group => group.name === person.id + ':' + name);
    assert.ok(clip?.targetedAnimations.length, `缺少可播放的动作片段 ${label}`);
    assert.ok(!item.rig, `${label} 已声明，但 rocketbox 程序化骨架不会播放内嵌片段`);
    renderer.syncPeople({time:8.2, people:people.map(p => p === person ? {...p, action, actionTime:8.2} : p)});
    renderer.scene.render();
    assert.ok(clip.isStarted, `未播放动作片段 ${label}`);
    states.push(action);
  }
  if (activeCompanionIds.includes(person.id) && item.definition.animations?.talk) {
    const greeting = {...person, active:true, action:'talk', actionTime:.65, bow:.32};
    renderer.syncPeople({time:9, people:people.map(p => p === person ? greeting : p)});
    renderer.scene.render();
    assert.ok(Math.abs(item.spine?.rotationQuaternion.x - Math.sin(.16)) < .001, '问好时应俯身');
    renderer.syncPeople({time:10, people});
    renderer.scene.render();
    assert.ok(!item.timedClip && !item.spine, '问好后应恢复普通动作');
  }
  if (item.definition.rig === 'rocketbox') {
    assert.ok(item.rig);
    if (activeCompanionIds.includes(person.id) || ['suit','casual','street'].includes(person.id)) {
      for (const name of ['MBottomLip', 'L Hand', 'R Hand', 'L Finger2', 'R Finger2'])
        assert.ok(item.rig.nodes.has('Bip01 ' + name), '缺少敬酒骨骼 ' + name);
      exerciseRig(renderer, people, person, item);
      states.push('idle','walk','sit','talk','blink');
    }
  }
  return {id:person.id, url:item.definition.url, bones:item.entries.skeletons.reduce((n, sk) => n + sk.bones.length, 0), states, result:'pass'};
}

async function checkVenue(definition, load, scene) {
  const container = await load(definition);
  try {
    const entries = container.instantiateModelsToScene(name => 'venue-' + name, false, {doNotInstantiate:true});
    try {
      assert.ok(entries.rootNodes.length, '场馆没有可实例化的根节点');
      scene.render();
      return {id:'venue', url:definition.url, result:'pass'};
    } finally { entries.dispose(); }
  } finally { container.dispose(); }
}

async function verify(published) {
  const delivery = process.argv.includes('--delivery');
  if (published) await verifyNameAssets(delivery?'dist':'.',delivery);
  const manifest = await readRuntimeManifest(delivery ? 'dist' : '.', {requireInvited:process.argv.includes('--require-invited')});
  if (delivery) {
    for (const model of [manifest.venue, ...Object.values(manifest.characters ?? {})].filter(Boolean)) {
      assert.ok(model.delivery, '缺少优化分发文件 ' + model.url);
      model.url = 'dist/' + model.delivery;
    }
  }
  const context = vm.createContext({console, setTimeout, clearTimeout, setInterval, clearInterval,
    performance, URL, TextEncoder, TextDecoder, AbortController, fetch, atob, btoa});
  for (const file of ['vendor/babylon-8.0.0.js','vendor/babylon-loaders-8.0.0.js'])
    vm.runInContext(await readFile(file, 'utf8'), context, {filename:file});
  const B = context.BABYLON, engine = new B.NullEngine(), scene = new B.Scene(engine);
  scene.useRightHandedSystem = true;
  scene.activeCamera = new B.FreeCamera('runtime-check', new B.Vector3(0, 1.5, 4), scene);
  scene.activeCamera.setTarget(new B.Vector3(0, 1, 0));
  B.SceneLoader.OnPluginActivatedObservable.add(plugin => {
    plugin.skipMaterials = true;
    plugin.preprocessUrlAsync = async url => {
      if (/^data:/i.test(url)) return url;
      throw new Error(`GLB 引用了外部文件：${url}`);
    };
  });
  const load = async def => {
    const bytes = new Uint8Array(await readFile(def.url));
    const {json} = parseGLB(bytes);
    // Skipping materials can hide external images, and unused buffers may never be requested.
    for (const resource of [...(json.images ?? []), ...(json.buffers ?? [])]) {
      if (resource.uri !== undefined && !/^data:/i.test(resource.uri))
        throw new Error(`GLB 引用了外部文件：${resource.uri}`);
    }
    return B.SceneLoader.LoadAssetContainerAsync('', bytes, scene, undefined, '.glb');
  };
  const errors = [];
  const assets = new SceneAssets({load, onError:(id, error) => errors.push(`${id} (${manifest.characters[id].url}): ${error.message}`)});
  const material = new B.StandardMaterial('standin', scene);
  const renderer = Object.assign(Object.create(BabylonRenderer.prototype), {B, engine, scene,
    people:new Map(), manifest, assets, material:() => material, onStatus:message => errors.push(message)});
  try {
    const ids = published ? Object.keys(manifest.characters ?? {}) : activeCompanionIds.filter(id => !manifest.standins?.includes(id));
    const people = ids.map((id, i) => ({id, asset:id, position:[(i-1)*1.3, 0, 0], angle:0, color:'#c9ad86', female:true}));
    for (const id of ids) assert.ok(manifest.characters?.[id], `assets/scene.json 缺少角色 ${id}`);
    await renderer.preparePhoto({people, time:0});
    const characters = people.map(person => {
      try { return checkCharacter(renderer, people, person); }
      catch (error) { throw new Error(`${person.id} (${manifest.characters[person.id].url}): ${[error.message, ...errors].join('\n')}`); }
    });
    assert.equal(assets.containers.size, ids.length, '每位角色应有模型容器');
    renderer.syncPeople({people:[], time:2});
    assert.equal(renderer.people.size, 0);
    assert.deepEqual(errors, []);
    assert.equal(assets.containers.size, 0, '离场角色应释放模型容器');
    let venue = null;
    if (published && manifest.venue) {
      try { venue = await checkVenue(manifest.venue, load, scene); }
      catch (error) { throw new Error(`venue (${manifest.venue.url}): ${error.message}`); }
    }
    return {standins:manifest.standins ?? [], engine:B.Engine.Version, backend:'NullEngine', scope:'实际 GLB 导入、模型实例、动作切换与释放。材质解码、GPU 画面与真机性能另行验收。', characters, venue};
  } finally { renderer.destroy(); }
}

try {
  const report = await verify(process.argv.includes('--published'));
  const json = JSON.stringify(report, null, 2) + '\n';
  if (process.argv.includes('--save')) await writeFile('docs/acceptance/evidence/companion-runtime.json', json);
  process.stdout.write(json);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
