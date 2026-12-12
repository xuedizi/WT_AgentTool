// Actual Babylon scene/material/mesh integration under NullEngine; no WebGL acceptance.
import vm from 'node:vm';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createWorld,createMaterials} from '../src/babylon-world.js';
import {updateShadowCasters} from '../src/babylon-renderer.js';
import {roomLighting} from '../src/environment-style.js';
import {imageDimensions} from './audit-characters.mjs';

const context=vm.createContext({console,setTimeout,clearTimeout,setInterval,clearInterval,performance,URL,TextEncoder,TextDecoder,AbortController,fetch,atob,btoa});
vm.runInContext(await readFile('vendor/babylon-8.0.0.js','utf8'),context);
const B=context.BABYLON,engine=new B.NullEngine(),scene=new B.Scene(engine);scene.useRightHandedSystem=true;
const camera=new B.FreeCamera('room-check',new B.Vector3(2.6,1.6,3.0),scene);camera.setTarget(new B.Vector3(-.4,1.7,-2));scene.activeCamera=camera;
const key=new B.SpotLight('key',new B.Vector3(0,3.86,.4),new B.Vector3(0,-1,0),2.4,1.5,scene),shadow=new B.ShadowGenerator(512,key);
const world=createWorld(B,scene,createMaterials(B,scene,{loadTextures:false}));
try{
 const kinds=new Set(),lamps=new Set();let triangles=0;
 for(const mesh of world.normal){
  triangles+=mesh.getTotalIndices()/3;kinds.add(mesh.material.metadata.surface);
  assert.equal(typeof mesh.getMaterialForRenderPass,'function');
  for(const kind of ['position','normal','uv'])assert.ok(Array.from(mesh.getVerticesData(kind)).every(Number.isFinite));
  if(mesh.material.bumpTexture)assert.equal(mesh.material.bumpTexture.gammaSpace,false);
  if(mesh.material.metadata.surface==='light')lamps.add(mesh.material);
  if(!['light','glass'].includes(mesh.material.metadata.surface))updateShadowCasters(shadow,mesh,true);
 }
 assert.ok(kinds.has('carpet')&&kinds.has('acoustic')&&kinds.has('glass')&&kinds.has('ceiling'));
 assert.ok(triangles<28000,'程序化环境预算超出本轮目标');
 world.setPhoto(false);world.setLightLevel(roomLighting().cove);scene.render();
 const lamp=[...lamps][0],normalEnergy=lamp.emissiveColor.r;
 world.setLightLevel(roomLighting({stage:'lights'}).cove);assert.ok(lamp.emissiveColor.r<normalEnergy);scene.render();
 world.setPhoto(true);assert.ok(world.normal.every(m=>!m.isEnabled())&&world.photo.every(m=>m.isEnabled()));scene.render();
 const textures=[];for(const name of ['walnut','stone','carpet']){const bytes=await readFile(`assets/textures/${name}.png`);textures.push({name,bytes:bytes.length,...imageDimensions(bytes,'image/png')});}
 assert.ok(textures.every(t=>t.width<=1024&&t.height<=1024));
 const report={engine:B.Engine.Version,backend:'NullEngine',scope:'真实PBR材质/网格/阴影登记/明暗与合影切换；不加载颜色贴图、不验证GPU画面或手机性能',normalMeshes:world.normal.length,photoMeshes:world.photo.length,normalTriangles:triangles,surfaces:[...kinds],textures,estimatedColorTextureRGBAWithMipsBytes:Math.ceil(textures.reduce((n,t)=>n+t.width*t.height,0)*4*4/3)};
 if(process.argv.includes('--save'))await writeFile('docs/acceptance/evidence/2026-11-19-environment-runtime.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}finally{world.dispose();shadow.dispose();scene.dispose();engine.dispose();}
