const ensure=(ok,message)=>{if(!ok)throw Error(message);};
export function parseGLB(bytes){
 ensure(bytes.byteLength>=20,'GLB 文件过短');const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 ensure(view.getUint32(0,true)===0x46546c67&&view.getUint32(4,true)===2,'不是 GLB 2 文件');ensure(view.getUint32(8,true)===bytes.byteLength,'GLB 长度不匹配');
 let json,binary=new Uint8Array(0),offset=12;
 while(offset<bytes.byteLength){ensure(offset+8<=bytes.byteLength,'GLB 块头截断');const size=view.getUint32(offset,true),kind=view.getUint32(offset+4,true);offset+=8;ensure(size%4===0&&offset+size<=bytes.byteLength,'GLB 块长度无效');const chunk=bytes.subarray(offset,offset+size);
  if(kind===0x4e4f534a){ensure(!json,'JSON 块重复');json=JSON.parse(new TextDecoder().decode(chunk));}else if(kind===0x004e4942)binary=chunk;offset+=size;
 }
 ensure(json?.asset?.version==='2.0','缺少 glTF 2 元数据');return {json,binary};
}
export function writeGLB(json,binary){
 const text=new TextEncoder().encode(JSON.stringify(json)),jsonSize=Math.ceil(text.length/4)*4,binSize=Math.ceil(binary.byteLength/4)*4;
 const out=new Uint8Array(28+jsonSize+binSize),view=new DataView(out.buffer);view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true);view.setUint32(8,out.length,true);view.setUint32(12,jsonSize,true);view.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+jsonSize);out.set(text,20);
 const offset=20+jsonSize;view.setUint32(offset,binSize,true);view.setUint32(offset+4,0x004e4942,true);out.set(binary,offset+8);return out;
}
export async function compactAvatar(source,{decoder,keepMorphs=[]}){
 const {json:j,binary}=parseGLB(source);await decoder.ready;
 // Remove unneeded face targets before tracing referenced accessors and views.
 const selections=new Map();
 j.meshes.forEach((mesh,index)=>{
  const names=mesh.extras?.targetNames||[],selected=names.flatMap((name,i)=>keepMorphs.includes(name)?[i]:[]);selections.set(index,selected);
  for(const primitive of mesh.primitives)if(primitive.targets)primitive.targets=selected.map(i=>primitive.targets[i]);
  if(mesh.weights)mesh.weights=selected.map(i=>mesh.weights[i]);if(mesh.extras?.targetNames)mesh.extras.targetNames=selected.map(i=>names[i]);
 });
 for(const node of j.nodes||[])if(node.weights&&node.mesh!==undefined)node.weights=selections.get(node.mesh).map(i=>node.weights[i]);
 const accessors=new Map(),views=new Map();
 function accessor(old){
  if(!accessors.has(old)){ensure(j.accessors?.[old],'无效 accessor 引用');accessors.set(old,accessors.size);}return accessors.get(old);
 }
 for(const mesh of j.meshes)for(const p of mesh.primitives){if(p.indices!==undefined)p.indices=accessor(p.indices);for(const key of Object.keys(p.attributes))p.attributes[key]=accessor(p.attributes[key]);for(const target of p.targets||[])for(const key of Object.keys(target))target[key]=accessor(target[key]);}
 for(const skin of j.skins||[])if(skin.inverseBindMatrices!==undefined)skin.inverseBindMatrices=accessor(skin.inverseBindMatrices);
 for(const animation of j.animations||[])for(const sampler of animation.samplers){sampler.input=accessor(sampler.input);sampler.output=accessor(sampler.output);}
 function viewIndex(old){ensure(j.bufferViews?.[old],'无效 bufferView 引用');if(!views.has(old))views.set(old,views.size);return views.get(old);}
 const nextAccessors=[...accessors.keys()].map(old=>{
  const a=structuredClone(j.accessors[old]);if(a.bufferView!==undefined)a.bufferView=viewIndex(a.bufferView);
  if(a.sparse){a.sparse.indices.bufferView=viewIndex(a.sparse.indices.bufferView);a.sparse.values.bufferView=viewIndex(a.sparse.values.bufferView);}return a;
 });
 for(const image of j.images||[])if(image.bufferView!==undefined)image.bufferView=viewIndex(image.bufferView);
 const chunks=[],nextViews=[];let offset=0;
 for(const old of views.keys()){
  const v=structuredClone(j.bufferViews[old]),ext=v.extensions?.EXT_meshopt_compression;let data;
  if(ext){ensure(ext.buffer===0&&ext.byteOffset+ext.byteLength<=binary.length,'压缩数据范围无效');data=new Uint8Array(v.byteLength);decoder.decodeGltfBuffer(data,ext.count,ext.byteStride,binary.subarray(ext.byteOffset,ext.byteOffset+ext.byteLength),ext.mode,ext.filter);delete v.extensions.EXT_meshopt_compression;if(!Object.keys(v.extensions).length)delete v.extensions;}
  else{ensure(v.buffer===0&&(v.byteOffset||0)+v.byteLength<=binary.length,'二进制数据范围无效');data=binary.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength);}
  const aligned=Math.ceil(offset/4)*4;if(aligned>offset)chunks.push(new Uint8Array(aligned-offset));offset=aligned;v.buffer=0;v.byteOffset=offset;chunks.push(data);offset+=data.length;nextViews.push(v);
 }
 const result=new Uint8Array(offset);let cursor=0;for(const chunk of chunks){result.set(chunk,cursor);cursor+=chunk.length;}
 j.accessors=nextAccessors;j.bufferViews=nextViews;j.buffers=[{byteLength:result.length}];
 for(const key of ['extensionsRequired','extensionsUsed'])if(j[key])j[key]=j[key].filter(name=>name!=='EXT_meshopt_compression');
 j.asset.generator='KTV sample optimizer (source: Microsoft Rocketbox / CodePawl)';return writeGLB(j,result);
}
