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
 const {SceneAssets} = await import('../src/scene-assets.js');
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
