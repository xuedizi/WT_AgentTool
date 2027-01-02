import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseGLB} from './glb-tools.mjs';
import {COMPANION_PROFILES} from '../src/companion-profiles.js';
import {readRuntimeManifest} from './public-assets.mjs';
const need=(value,message)=>{if(!value)throw Error(message);};
export function imageDimensions(bytes,mime){
 const b=Buffer.from(bytes),text=(a,n)=>b.toString('ascii',a,a+n);let width,height;
 if(mime==='image/png'&&b.length>=24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&text(12,4)==='IHDR'){width=b.readUInt32BE(16);height=b.readUInt32BE(20);}
 else if(mime==='image/webp'&&b.length>=30&&text(0,4)==='RIFF'&&text(8,4)==='WEBP'){
  const kind=text(12,4);
  if(kind==='VP8X'){width=1+b.readUIntLE(24,3);height=1+b.readUIntLE(27,3);}
  else if(kind==='VP8 '&&b[23]===157&&b[24]===1&&b[25]===42){width=b.readUInt16LE(26)&16383;height=b.readUInt16LE(28)&16383;}
  else if(kind==='VP8L'&&b[20]===47){const bits=b.readUInt32LE(21);width=1+(bits&16383);height=1+((bits>>>14)&16383);}
 }
 need(width>0&&height>0&&width<=32768&&height<=32768,`无法识别贴图尺寸：${mime}`);return {width,height};
}
// Structural/resource preflight only. Appearance, rig deformation and device performance need real rendering.
export function inspectCharacterGLB(bytes){
 const {json:j,binary}=parseGLB(bytes),problems=[];
 for(const view of j.bufferViews||[])need(view.buffer===0&&(view.byteOffset||0)+view.byteLength<=binary.byteLength,'bufferView 超出内嵌二进制范围');
 const components={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4},sizes={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16};
 for(const a of j.accessors||[]){
  const v=j.bufferViews?.[a.bufferView],packed=components[a.componentType]*sizes[a.type],offset=a.byteOffset||0,stride=v?.byteStride||packed;
  need(v&&!a.sparse&&Number.isInteger(a.count)&&a.count>0&&packed>0&&Number.isInteger(offset)&&offset>=0&&stride>=packed&&offset+(a.count-1)*stride+packed<=v.byteLength,'accessor 实际字节范围无效或采用暂不支持的 sparse 编码');
 }
 for(const skin of j.skins||[]){
  need(skin.joints?.length>0&&skin.joints.every(index=>Number.isInteger(index)&&j.nodes?.[index]),'骨骼节点引用无效');
  if(skin.inverseBindMatrices!==undefined){const a=j.accessors?.[skin.inverseBindMatrices];need(a?.type==='MAT4'&&a.componentType===5126&&a.count===skin.joints.length,'蒙皮逆绑定矩阵无效');}
 }
 const skinned=(j.nodes||[]).filter(n=>n.skin!==undefined&&n.mesh!==undefined);need(skinned.length>0,'缺少有效蒙皮网格节点');
 for(const node of skinned){
  need(j.skins?.[node.skin]&&j.meshes?.[node.mesh],'蒙皮节点引用无效');
  for(const primitive of j.meshes[node.mesh].primitives){
   const pos=j.accessors?.[primitive.attributes?.POSITION],joints=j.accessors?.[primitive.attributes?.JOINTS_0],weights=j.accessors?.[primitive.attributes?.WEIGHTS_0];
   need(joints?.type==='VEC4'&&weights?.type==='VEC4'&&joints.count===pos?.count&&weights.count===pos?.count,'蒙皮 JOINTS_0/WEIGHTS_0 缺失或顶点数不匹配');
  }
 }
 const unsupported=(j.extensionsRequired||[]).filter(e=>!['KHR_mesh_quantization','EXT_texture_webp'].includes(e));if(unsupported.length)problems.push(`未配置的必需扩展：${unsupported.join(', ')}`);
 let vertices=0,triangles=0,morphTargets=0;
 for(const mesh of j.meshes||[])for(const p of mesh.primitives){
  const position=j.accessors?.[p.attributes?.POSITION];need(position?.count>0,'缺少有效 POSITION');vertices+=position.count;
  const count=p.indices===undefined?position.count:j.accessors?.[p.indices]?.count;
  need(Number.isInteger(count)&&count>0,'缺少有效索引');if((p.mode??4)!==4||count%3)problems.push('仅支持三角形角色网格');else triangles+=count/3;
  morphTargets=Math.max(morphTargets,p.targets?.length||0);
 }
 const bones=(j.skins||[]).reduce((n,s)=>n+(s.joints?.length||0),0);
 if(!vertices)problems.push('缺少网格');if(!bones)problems.push('缺少蒙皮骨骼');if(!j.asset.copyright)problems.push('缺少内嵌版权/来源通知');
 const images=(j.images||[]).map((img,index)=>{
  const view=j.bufferViews?.[img.bufferView];need(view&&!img.uri,'贴图必须内嵌 GLB');const image=binary.subarray(view.byteOffset||0,(view.byteOffset||0)+view.byteLength);
  try{return {index,mime:img.mimeType,...imageDimensions(image,img.mimeType),compressedBytes:image.byteLength};}
  catch(error){problems.push(error.message);return {index,mime:img.mimeType,width:null,height:null,compressedBytes:image.byteLength};}
 });
 if(!images.length)problems.push('缺少人物贴图');
 const textureRGBAWithMipsBytes=images.some(i=>!i.width)?null:Math.ceil(images.reduce((n,i)=>n+i.width*i.height,0)*4*4/3);
 return {bytes:bytes.byteLength,vertices,triangles,bones,morphTargets,images,textureRGBAWithMipsBytes,problems};
}
export async function auditCompanions({root=process.cwd()}={}){
 let manifest={version:1,characters:{}};
 try{manifest=await readRuntimeManifest(root);}catch(error){if(error.code!=='ENOENT')throw error;}
 const characters=[];
 for(const profile of COMPANION_PROFILES){
  if(manifest.standins?.includes(profile.id))continue;
  const definition=manifest.characters?.[profile.id],entry={id:profile.id,name:profile.name,status:'pending'};characters.push(entry);
  if(!definition){entry.reason='尚未配置真实 GLB；继续显示现有替身';continue;}
  entry.url=definition.url;
  try{Object.assign(entry,inspectCharacterGLB(await readFile(resolve(root,definition.url))));entry.status=entry.problems.length?'failed':'technical-pass';}
  catch(error){entry.status='failed';entry.reason=error.code==='ENOENT'?'清单引用的模型文件不存在':error.message;}
 }
 return {version:1,standins:manifest.standins??[],ready:characters.length>0&&characters.every(c=>c.status==='technical-pass'),scope:'文件结构与贴图头尺寸预算检查；不包含完整图片解码、视觉效果、动作或微信性能验收',characters};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{const report=await auditCompanions();console.log(JSON.stringify(report,null,2));if(!report.ready)process.exitCode=1;}
 catch(error){console.error(`人物资源检查失败：${error.message}`);process.exitCode=1;}
}
