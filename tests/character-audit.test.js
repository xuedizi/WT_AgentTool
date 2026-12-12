import test from 'node:test';
import {activeCompanionIds} from '../src/companion-profiles.js';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectCharacterGLB,auditCompanions,imageDimensions} from '../scripts/audit-characters.mjs';
test('实际角色的资源预算按五张 2K 贴图计算而非压缩文件体积',async()=>{
 const result=inspectCharacterGLB(await readFile('assets/characters/hostess.glb'));
 assert.equal(result.bones,80);assert.equal(result.images.length,5);assert.ok(result.images.every(i=>i.width===2048&&i.height===2048));
 assert.equal(result.textureRGBAWithMipsBytes,Math.ceil(5*2048*2048*4*4/3));assert.ok(result.triangles>1000);assert.deepEqual(result.problems,[]);
});
test('缺少佳丽资源时报告 pending，损坏 GLB 拒绝通过',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ktv-character-audit-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const result=await auditCompanions({root});assert.equal(result.ready,false);assert.equal(result.characters.length,activeCompanionIds.length);assert.ok(result.characters.every(c=>c.status==='pending'));
 assert.throws(()=>inspectCharacterGLB(new Uint8Array(24)));assert.throws(()=>imageDimensions(new Uint8Array(20),'image/webp'));
});
test('虚构 accessor、骨骼节点或缺少蒙皮属性不能通过技术检查',async()=>{
 const {parseGLB,writeGLB}=await import('../scripts/glb-tools.mjs');const source=await readFile('assets/characters/hostess.glb');
 for(const corrupt of [
  j=>{j.accessors[j.meshes[0].primitives[0].attributes.POSITION].count=999999;},
  j=>{j.skins[0].joints[0]=99999;},
  j=>{delete j.meshes[0].primitives[0].attributes.JOINTS_0;},
  j=>{delete j.meshes[0].primitives[0].attributes.WEIGHTS_0;},
  j=>{delete j.nodes.find(n=>n.skin!==undefined).skin;}
 ]){const {json,binary}=parseGLB(source);corrupt(json);assert.throws(()=>inspectCharacterGLB(writeGLB(json,binary)),/accessor|骨骼|蒙皮/);}
});
