import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {writeGLB} from '../scripts/glb-tools.mjs';
import {SceneAssets} from '../src/scene-assets.js';
import {BabylonRenderer} from '../src/babylon-renderer.js';

// A two-second translation clip on an asset with arbitrary node and clip names.
function animatedGLB() {
  const data = new Float32Array([0, 2, 0, 0, 0, 0, 2, 0]);
  return writeGLB({
    asset:{version:'2.0'}, scene:0, scenes:[{nodes:[0]}], nodes:[{name:'AnimatedRoot'}],
    buffers:[{byteLength:data.byteLength}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:8},{buffer:0,byteOffset:8,byteLength:24}],
    accessors:[
      {bufferView:0,componentType:5126,count:2,type:'SCALAR',min:[0],max:[2]},
      {bufferView:1,componentType:5126,count:2,type:'VEC3'}
    ],
    animations:[{name:'Dance_A',samplers:[{input:0,output:1}],
      channels:[{sampler:0,target:{node:0,path:'translation'}}]}]
  }, new Uint8Array(data.buffer));
}

test('Babylon imports and poses a replacement GLB at the correct point in the clip', async () => {
  const context = vm.createContext({console,setTimeout,clearTimeout,performance,URL,TextEncoder,TextDecoder,
    AbortController,fetch,atob,btoa});
  for (const file of ['vendor/babylon-8.0.0.js','vendor/babylon-loaders-8.0.0.js'])
    vm.runInContext(await readFile(file,'utf8'),context,{filename:file});
  const B=context.BABYLON, engine=new B.NullEngine(), scene=new B.Scene(engine);
  scene.activeCamera=new B.FreeCamera('camera',B.Vector3.Zero(),scene);
  const material=new B.StandardMaterial('standin',scene);
  const model={url:'./assets/new/luna.glb',animations:{dance:'Dance_A',walk:'Dance_A'}};
  const renderer=Object.assign(Object.create(BabylonRenderer.prototype),{B,engine,scene,people:new Map(),
    material:()=>material,manifest:{characters:{luna:model}},onStatus:assert.fail,
    assets:new SceneAssets({load:()=>B.SceneLoader.LoadAssetContainerAsync('',animatedGLB(),scene,undefined,'.glb')})});
  try {
    const person={id:'luna',asset:'luna',action:'dance',actionTime:8.2,position:[0,0,0],color:'#eeeeee'};
    renderer.syncPeople({time:8.2,people:[person]});
    const item=renderer.people.get('luna');
    await item.loading;
    for (const [elapsed,expected] of [[8.2,0.2],[8.6,0.6],[10.1,0.1]]) {
      renderer.syncPeople({time:elapsed,people:[{...person,actionTime:elapsed}]});
      scene.render();
      assert.equal(item.model.position.y,0.1015,'feet stay on the rug across successive frames');
      const node=item.model.getDescendants().find(node=>node.name.endsWith('AnimatedRoot'));
      assert.ok(Math.abs(node.position.y-expected)<1e-4, 'elapsed '+elapsed+' rendered y='+node.position.y);
    }
    for (const backStep of [.25,.75]) {
      renderer.syncPeople({time:10.5,people:[{...person,action:'walk',walking:true,backStep}]});
      scene.render();
      const node=item.model.getDescendants().find(node=>node.name.endsWith('AnimatedRoot'));
      assert.ok(Math.abs(node.position.y-2*(1-backStep))<1e-4,'backward step follows the clip in reverse');
    }
    for (const walkPhase of [.25,.75,.5,.1]) {
      renderer.syncPeople({time:10.8,people:[{...person,action:'walk',walking:true,walkPhase}]});
      scene.render();
      const node=item.model.getDescendants().find(node=>node.name.endsWith('AnimatedRoot'));
      assert.ok(Math.abs(node.position.y-2*walkPhase)<1e-4,'recommendation step can advance and retrace');
    }
    renderer.venueRoot=new B.TransformNode('custom-venue',scene);
    renderer.syncPeople({time:11,people:[{...person,action:'idle'}]});
    assert.equal(item.timedClip,null);
    assert.equal(item.model.position.y,0,'custom venue uses its own floor coordinates');
  } finally {
    renderer.destroy();
  }
});
