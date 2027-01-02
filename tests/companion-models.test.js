import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {COMPANION_PROFILES} from '../src/companion-profiles.js';
import {parseGLB} from '../scripts/glb-tools.mjs';
import {auditCompanions} from '../scripts/audit-characters.mjs';

test('全部内置 MakeHuman 模型均有真实独立脸部与发型网格，蒙皮和表情数据有效',async()=>{
 const faces=new Set(),hairs=new Set();
 const makeHuman=COMPANION_PROFILES.filter(p=>p.source!=='AiGirl');
 assert.equal(makeHuman.length,4);
 for(const profile of makeHuman){
  const {json:j,binary}=parseGLB(await readFile('assets/characters/'+profile.id+'.glb'));assert.equal(j.asset.extras.character,profile.id);assert.equal(j.skins[0].joints.length,52);
  const data=i=>{const a=j.accessors[i],v=j.bufferViews[a.bufferView],size={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[a.type],width=a.componentType===5123?2:4;return Buffer.from(binary.subarray((v.byteOffset||0)+(a.byteOffset||0),(v.byteOffset||0)+(a.byteOffset||0)+a.count*size*width));};
  const hash=mesh=>createHash('sha256').update(data(mesh.primitives[0].attributes.POSITION)).digest('hex');
  const face=j.meshes.find(m=>m.name===`${profile.id}-face`),hair=j.meshes.find(m=>m.name===`${profile.id}-hair`);assert.ok(face&&hair);faces.add(hash(face));hairs.add(hash(hair));
  assert.equal(face.extras.targetNames.length,5);
  for(const mesh of j.meshes)for(const p of mesh.primitives){
   const weights=data(p.attributes.WEIGHTS_0),joints=data(p.attributes.JOINTS_0);
   for(let i=0;i<weights.length;i+=16){let sum=0;for(let k=0;k<4;k++){const w=weights.readFloatLE(i+k*4);assert.ok(Number.isFinite(w)&&w>=0);sum+=w;assert.ok(joints.readUInt16LE(i/2+k*2)<52);}assert.ok(Math.abs(sum-1)<1e-5);}
  }
 }
 assert.equal(faces.size,makeHuman.length,'不能只换裙色冒充多张脸');assert.equal(hairs.size,makeHuman.length,'发型必须具有实际网格差异');
 const audit=await auditCompanions();assert.equal(audit.ready,true);for(const c of audit.characters){assert.ok(c.triangles<65000);assert.ok(c.textureRGBAWithMipsBytes<=16*1024*1024);}
});

test('贝贝保留原版着装与动作，并提供包厢动作和骰盅挂点', async () => {
  const { characters } = JSON.parse(await readFile('assets/scene.json', 'utf8'));
  const { json } = parseGLB(await readFile(characters.beibei.url));
  const clips = new Set(json.animations.map(clip => clip.name));
  for (const name of ['idle', 'walk', 'dance', 'wave', 'bow', 'sway', ...Object.values(characters.beibei.animations)])
    assert.ok(clips.has(name), name);
  assert.ok(json.nodes.some(node => node.name === 'DiceGrip'));
  const variants = json.extensions.KHR_materials_variants.variants;
  assert.deepEqual(variants.map(v => v.name), ['Slate', 'Garnet', 'Jade']);
  for (const name of ['Cocktail', 'Binding', 'Straps']) {
    const mesh = json.meshes.find(m => m.name === name);
    const { mappings } = mesh.primitives[0].extensions.KHR_materials_variants;
    assert.equal(new Set(mappings.map(m => m.material)).size, variants.length);
  }
});
