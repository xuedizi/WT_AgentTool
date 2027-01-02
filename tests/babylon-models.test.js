import { SceneAssets } from '../src/scene-assets.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {BabylonRenderer} from '../src/babylon-renderer.js';
// Babylon's GPU/node boundary is substituted; renderer orchestration stays real.
class Node{
 constructor(name){this.name=name;this.position={set(){}};this.rotation={};this.scaling={set(){},setAll(){}};this.enabled=true;}
 setEnabled(value){this.enabled=value;}dispose(){this.disposed=true;}
}
const B={TransformNode:Node,MeshBuilder:{CreateSphere:name=>new Node(name)}};
test('合影准备等待已缓存 GLB 实例化，本人不再固定使用替身',async()=>{
 let instances=0;
 const renderer=Object.assign(Object.create(BabylonRenderer.prototype),{B,scene:{},people:new Map(),manifestReady:Promise.resolve(),manifest:{characters:{guest:{url:'./assets/guest.glb'}}},material:()=>({}),assets:{retain(){},get:async()=>({instantiateModelsToScene:()=>{instances++;return {rootNodes:[new Node('model')],animationGroups:[],dispose(){}};}})}});
 await renderer.preparePhoto({people:[{id:'guest-self',asset:'guest',position:[0,0,0],color:'#aabbcc',seated:true}],time:1});
 assert.equal(instances,1);assert.ok(renderer.people.get('guest-self').model);assert.equal(renderer.people.get('guest-self').standin.root.enabled,false);
 renderer.syncPeople({people:[],time:2});assert.equal(renderer.people.size,0);
});
test('合影准备期间节点已被移除时不挂载旧模型',async()=>{
 let resolve,instances=0;
 const renderer=Object.assign(Object.create(BabylonRenderer.prototype),{B,scene:{},people:new Map(),manifest:{characters:{guest:{url:'./assets/guest.glb'}}},material:()=>({}),assets:{retain(){},get:()=>new Promise(r=>resolve=r)}});
 renderer.syncPeople({people:[{id:'old',asset:'guest',position:[0,0,0],color:'#aabbcc'}],time:1});const pending=renderer.people.get('old').loading;
 renderer.syncPeople({people:[],time:2});resolve({instantiateModelsToScene:()=>{instances++;}});await pending;assert.equal(instances,0);
});
test('阴影仅登记可渲染网格，排除 TransformNode 与空根网格',async()=>{
 const {updateShadowCasters}=await import('../src/babylon-renderer.js');
 const mesh={getTotalVertices:()=>36},empty={getTotalVertices:()=>0},transform={};
 const root={getChildMeshes:()=>[mesh,empty,transform]},calls=[];
 const shadow={addShadowCaster:(m,children)=>calls.push(['add',m,children]),removeShadowCaster:(m,children)=>calls.push(['remove',m,children])};
 updateShadowCasters(shadow,root,true);updateShadowCasters(shadow,root,false);
 assert.deepEqual(calls,[['add',mesh,false],['remove',mesh,false]]);
});
test('场景释放失败也必须释放 GPU 引擎',()=>{
 let released=false;
 const renderer=Object.assign(Object.create(BabylonRenderer.prototype),{people:new Map(),scene:{dispose(){throw Error('scene cleanup failed');}},engine:{dispose(){released=true;}}});
 assert.throws(()=>renderer.destroy(),/scene cleanup failed/);assert.equal(released,true);
});
test('角色骨架不匹配时释放部分实例并保留替身',async()=>{
 let disposed=0;const errors=[];
 const renderer=Object.assign(Object.create(BabylonRenderer.prototype),{B,scene:{},people:new Map(),manifest:{characters:{guest:{url:'./assets/guest.glb',rig:'rocketbox'}}},material:()=>({}),onStatus:e=>errors.push(e),assets:{retain(){},get:async()=>({instantiateModelsToScene:()=>({rootNodes:[new Node('model')],skeletons:[],animationGroups:[],dispose(){disposed++;}})})}});
 renderer.syncPeople({people:[{id:'invalid',asset:'guest',position:[0,0,0],color:'#aabbcc'}],time:1});const item=renderer.people.get('invalid');await item.loading;
 assert.equal(item.standin.root.enabled,true);assert.equal(disposed,1);assert.equal(errors.length,1);assert.equal(item.model,undefined);
});
test('角色实例释放时显式释放克隆表情管理器且不重复释放',async()=>{
 const {disposeCharacterModel}=await import('../src/babylon-renderer.js');let morphDisposed=0,modelDisposed=0,entriesDisposed=0;
 const manager={dispose(){morphDisposed++;}},mesh={morphTargetManager:manager},root={getChildMeshes:()=>[mesh,mesh],dispose(){modelDisposed++;}},entries={rootNodes:[root],dispose(){entriesDisposed++;}};
 disposeCharacterModel(entries,root);assert.equal(morphDisposed,1);assert.equal(modelDisposed,1);assert.equal(entriesDisposed,1);
});
test('合影在人物已就绪后仍等待环境材质，避免慢网下保存未加载的房间',async()=>{
 let resolve;const textureReady=new Promise(r=>resolve=r);let done=false;
 const renderer=Object.assign(Object.create(BabylonRenderer.prototype),{people:new Map(),manifestReady:Promise.resolve(),assets:{retain(){}},scene:{whenReadyAsync:()=>textureReady}});
 const capture=renderer.preparePhoto({people:[],time:0}).then(()=>{done=true;});
 await new Promise(r=>setImmediate(r));assert.equal(done,false);resolve();await capture;assert.equal(done,true);
});

test('角色 ID 为 venue 时单独加载角色和场馆，离场只释放角色容器', async () => {
 class ModelNode extends Node { getChildMeshes() { return []; } }
 const released = [];
 const assets = new SceneAssets({load:async ({url}) => ({
  instantiateModelsToScene:() => ({rootNodes:[new ModelNode(url)], animationGroups:[], dispose(){}}),
  dispose:() => released.push(url)
 })});
 const renderer = Object.assign(Object.create(BabylonRenderer.prototype), {B:{...B,TransformNode:ModelNode},
  assets, scene:{dispose(){}}, world:{setEnabled(){}}, people:new Map(), material:()=>({}), onStatus(){}});
 const venue = {url:'./assets/hall.glb'}, character = {url:'./assets/guest.glb'};
 await renderer.loadManifest({venue, characters:{venue:character}});
 await renderer.preparePhoto({people:[{id:'person',asset:'venue',position:[0,0,0],color:'#eeeeee'}],time:0});
 assert.equal(renderer.venueEntries.rootNodes[0].name, venue.url);
 assert.equal(renderer.people.get('person').entries.rootNodes[0].name, character.url);
 renderer.syncPeople({people:[], time:1});
 assert.deepEqual(released, [character.url]);
 assert.equal(assets.containers.size, 1);
 renderer.destroy();
 assert.deepEqual(released, [character.url,venue.url]);
});

test('单角色恢复合并同资源请求，不动健康实例，离场后的重试结果不挂载', async () => {
  let loads = 0, instances = 0, finish, retired = 0;
  const changes = [];
  const container = {
    instantiateModelsToScene() {
      if (++instances === 2) throw Error('instance error');
      return { rootNodes: [new Node('model')], animationGroups: [], dispose() {} };
    },
    dispose() { retired++; }
  };
  const renderer = Object.assign(Object.create(BabylonRenderer.prototype), {
    B, scene: {}, people: new Map(), onStatus() {}, material: () => ({}),
    manifest: {characters:{guest:{url:'./assets/guest.glb'}}},
    onCharacterFailures: keys => changes.push(keys),
    assets: new SceneAssets({load: async () => {
      if (++loads % 2) throw Error('offline');
      return new Promise(resolve => { finish = resolve; });
    }})
  });
  const people = ['a','b'].map(id => ({id, asset:'guest', position:[0,0,0], color:'#aabbcc'}));
  const draw = (list = people) => renderer.syncPeople({people:list,time:1});
  const settle = () => Promise.all([...renderer.people.values()].map(item => item.loading));
  draw();
  await settle();
  draw();
  assert.equal(loads, 1);
  assert.deepEqual(changes.at(-1), ['guest']);
  renderer.retryCharacter('guest');
  renderer.retryCharacter('guest');
  assert.equal(loads, 2);
  finish(container);
  await settle();
  const first = renderer.people.get('a').model;
  assert.ok(first);
  assert.ok(renderer.people.get('b').standin.root.enabled);
  assert.deepEqual(changes.at(-1), ['guest']);
  renderer.retryCharacter('guest');
  await settle();
  assert.equal(loads, 2);
  assert.equal(instances, 3);
  assert.equal(renderer.people.get('a').model, first);
  assert.deepEqual(changes.at(-1), []);
  draw([]);
  draw();
  await settle();
  renderer.retryCharacter('guest');
  const waiting = settle();
  draw([]);
  finish(container);
  await waiting;
  assert.equal(instances, 3);
  assert.equal(retired, 2);
  assert.deepEqual(changes.at(-1), []);
});

test('场外预备不显示替身或模型，进场复用就绪实例，取消后释放', async () => {
  let loads = 0, disposed = 0;
  const renderer = Object.assign(Object.create(BabylonRenderer.prototype), {
    B, scene:{}, people:new Map(), material:()=>({}), onStatus(){},
    manifest:{characters:{iris:{url:'./assets/iris.glb'}}},
    assets:new SceneAssets({load:async () => {
      loads++;
      return {
        instantiateModelsToScene:()=>({rootNodes:[new Node('model')],animationGroups:[],dispose(){}}),
        dispose(){disposed++;}
      };
    }})
  });
  const actor = {id:'iris',asset:'iris',color:'#ffffff',position:[0,0,0]};
  renderer.syncPeople({people:[],backstage:[{...actor,offstage:true}],time:1});
  const item = renderer.people.get('iris');
  assert.equal(item.standin.root.enabled,false);
  await item.loading;
  assert.ok(item.model);
  assert.equal(item.anchor.enabled,false);
  renderer.syncPeople({people:[actor],time:2});
  assert.equal(item.anchor.enabled,true);
  assert.equal(item.standin.root.enabled,false);
  assert.equal(renderer.people.get('iris'),item);
  assert.equal(loads,1);
  renderer.syncPeople({people:[],time:3});
  assert.equal(disposed,1);
});

test('中途进房初次加载隐藏替身，失败才显示，临时退到场外再返回不提前露出', async () => {
  let resolve, calls = 0;
  const renderer = Object.assign(Object.create(BabylonRenderer.prototype), {
    B, scene:{}, people:new Map(), material:()=>({}), onStatus(){},
    manifest:{characters:{hostess:{url:'./assets/hostess.glb'}}},
    assets:{retain(){},get(){ calls++; return new Promise(done => {resolve = done;}); }}
  });
  const actor = {id:'hostess',asset:'hostess',color:'#ffffff',position:[0,0,0]};
  const live = () => renderer.syncPeople({people:[actor],time:1});
  const park = () => renderer.syncPeople({people:[],backstage:[{...actor,offstage:true,retainOnly:true}],time:1});
  park();
  assert.equal(calls,0);
  live();
  const item = renderer.people.get('hostess');
  assert.equal(item.standin.root.enabled,false);
  park();
  live();
  assert.equal(item.standin.root.enabled,false);
  assert.equal(calls,1);
  resolve(null);
  await item.loading;
  assert.equal(item.standin.root.enabled,true);
  park();
  assert.equal(item.standin.root.enabled,false);
  live();
  assert.equal(item.standin.root.enabled,true);
});

test('少爷预载、失败和重试都不创建替身，晚到顾客复用同一实例', async () => {
  let loads = 0, failures;
  const renderer = Object.assign(Object.create(BabylonRenderer.prototype), {
    B, scene:{}, people:new Map(), material:()=>({}), onStatus(){},
    onCharacterFailures:keys=>{failures=keys;},
    manifest:{characters:{suit:{url:'./assets/suit.glb'}}},
    assets:new SceneAssets({load:async()=>{
      if (++loads === 1) throw Error('offline');
      return {instantiateModelsToScene:()=>({rootNodes:[],animationGroups:[],dispose(){}}),dispose(){}};
    }})
  });
  const actor = {id:'waiter',asset:'suit',position:[0,0,0]};
  const park = () => renderer.syncPeople({people:[],backstage:[{...actor,offstage:true}],time:0});
  const live = () => renderer.syncPeople({people:[actor],time:1});
  park();
  const item = renderer.people.get('waiter');
  assert.equal(item.standin,null);
  await item.loading;
  assert.deepEqual(failures,['suit']);
  live();
  assert.equal(item.model,undefined);
  assert.equal(item.standin,null);
  await renderer.retryCharacter('suit');
  const model = item.model;
  assert.ok(model);
  park();
  assert.equal(item.anchor.enabled,false);
  live();
  assert.equal(item.anchor.enabled,true);
  assert.equal(renderer.people.get('waiter').model,model);
  assert.equal(loads,2);
  renderer.syncPeople({people:[],time:2});
  assert.ok(model.disposed);
});
