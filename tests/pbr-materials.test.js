import test from 'node:test';
import assert from 'node:assert/strict';
import {createMaterials} from '../src/babylon-world.js';
test('细节贴图使用朝外的切线空间法线，避免灰度高度被误当成法线',()=>{
 let bytes;
 const B={RawTexture:{CreateRGBATexture(data){bytes=data;return {};}},Texture:class{},PBRMaterial:class{},Color3:{FromHexString:()=>({scale(){return this;}})}};
 const mat=createMaterials(B,{});assert.ok(mat('#383039').bumpTexture);
 assert.equal(mat('#383039').bumpTexture.gammaSpace,false,'法线纹理必须按线性数据读取');
 for(let i=0;i<bytes.length;i+=4){const x=bytes[i]/127.5-1,y=bytes[i+1]/127.5-1,z=bytes[i+2]/127.5-1;assert.ok(z>.95&&Math.abs(x)<.1&&Math.abs(y)<.1,'平面微表面法线应朝向 +Z');}
});
