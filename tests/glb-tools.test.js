import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseGLB,writeGLB,compactAvatar} from '../scripts/glb-tools.mjs';
import {MeshoptDecoder} from '../tools/meshoptimizer/meshopt_decoder.mjs';
test('拒绝非 GLB 和截断文件，写入后保留有效二进制',()=>{
 assert.throws(()=>parseGLB(new Uint8Array([1,2,3])));
 const encoded=writeGLB({asset:{version:'2.0'},buffers:[{byteLength:4}]},new Uint8Array([1,2,3,4]));
 assert.deepEqual([...parseGLB(encoded).binary],[1,2,3,4]);assert.throws(()=>parseGLB(encoded.slice(0,-1)));
});
test('真实人物裁剪保留骨骼和指定表情，移除运行时 meshopt 依赖',async()=>{
 const source=await readFile('art-sources/rocketbox/business-female-01.source.glb');
 const encoded=await compactAvatar(source,{decoder:MeshoptDecoder,keepMorphs:['AK_09_EyeBlinkLeft','AK_10_EyeBlinkRight','AA_VI_10_aa']});const {json,binary}=parseGLB(encoded);
 assert.equal(json.skins[0].joints.length,80);assert.equal(json.extensionsRequired.includes('EXT_meshopt_compression'),false);
 assert.deepEqual(json.meshes[0].extras.targetNames,['AA_VI_10_aa','AK_09_EyeBlinkLeft','AK_10_EyeBlinkRight']);
 for(const mesh of json.meshes)for(const p of mesh.primitives){assert.equal(p.targets.length,3);for(const accessor of [...Object.values(p.attributes),...p.targets.flatMap(Object.values)])assert.ok(json.accessors[accessor]);}
 for(const v of json.bufferViews){assert.equal(v.buffer,0);assert.ok(v.byteOffset+v.byteLength<=binary.length);assert.equal(v.extensions?.EXT_meshopt_compression,undefined);}
 assert.ok(encoded.length<source.length,'精简后样板应小于源文件');
});
