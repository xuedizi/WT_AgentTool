import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseGLB} from '../scripts/glb-tools.mjs';
import {inspectCharacterGLB} from '../scripts/audit-characters.mjs';
test('露娜模型骨骼、贴图和面部附件满足结构与预算约束',async()=>{
 const bytes=await readFile('assets/characters/luna.glb'),{json:j,binary}=parseGLB(bytes),audit=inspectCharacterGLB(bytes);
 assert.deepEqual(audit.problems,[]);assert.equal(audit.bones,52);assert.ok(audit.triangles<50000);assert.ok(audit.images.every(i=>i.width<=1024&&i.height<=1024));assert.match(j.asset.copyright,/CC0/);
 const floats=index=>{const a=j.accessors[index],v=j.bufferViews[a.bufferView],offset=(v.byteOffset||0)+(a.byteOffset||0);return new Float32Array(binary.buffer,binary.byteOffset+offset,a.count*({VEC3:3,VEC4:4,MAT4:16}[a.type]));};
 for(const mesh of j.meshes)for(const p of mesh.primitives){
  const weights=floats(p.attributes.WEIGHTS_0);for(let i=0;i<weights.length;i+=4)assert.ok(Math.abs(weights[i]+weights[i+1]+weights[i+2]+weights[i+3]-1)<.00001);
 }
 const lashes=j.meshes.find(m=>m.name==='luna-eyelashes');assert.equal(lashes.extras.targetNames.length,5);assert.ok(floats(lashes.primitives[0].targets[1].POSITION).some(v=>Math.abs(v)>.001),'闭眼时睫毛必须跟随眼睑移动');
});
