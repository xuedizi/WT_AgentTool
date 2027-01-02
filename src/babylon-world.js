import {buildRoom,buildVenue} from './world.js';
import {surfaceDefinition} from './environment-style.js';
import {roomCeiling} from './environment-details.js';
// Convert authored geometry once, rather than uploading the entire venue each frame.
export function geometryMeshes(B,scene,data,material,prefix){
 const groups=new Map();
 for(let offset=0;offset<data.length;offset+=27){
  const rgb=data.slice(offset+6,offset+9),hex='#'+rgb.map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('');
  if(!groups.has(hex))groups.set(hex,{positions:[],normals:[],indices:[],uvs:[]});const g=groups.get(hex);
  for(let i=0;i<3;i++){
   const n=offset+i*9,[x,y,z,nx,ny,nz]=data.slice(n,n+6);g.indices.push(g.indices.length);g.positions.push(x,y,z);g.normals.push(nx,ny,nz);
   g.uvs.push(Math.abs(ny)>.5?x:Math.abs(nx)>.5?z:x,Math.abs(ny)>.5?z:y);
  }
 }
 return [...groups].map(([color,g])=>{const mesh=new B.Mesh(`${prefix}-${color}`,scene),v=new B.VertexData();Object.assign(v,g);v.applyToMesh(mesh);mesh.material=material(color);mesh.receiveShadows=true;mesh.isPickable=false;mesh.freezeWorldMatrix();return mesh;});
}
export function createWorld(B,scene,material,layout,{outsideOnly=false}={}){
 const normal=geometryMeshes(B,scene,outsideOnly ? buildVenue() : [...buildRoom({layout}),...buildVenue()],material,'venue');
 const photo=outsideOnly ? [] : geometryMeshes(B,scene,buildRoom({photo:true,layout}),material,'photo');for(const mesh of photo)mesh.setEnabled(false);
 // A ceiling and recessed warm cove define the indoor volume.
 if(!outsideOnly)normal.push(...geometryMeshes(B,scene,roomCeiling(),material,'ceiling'));
 const lamps=[...new Set([...normal,...photo].map(m=>m.material).filter(p=>p.metadata?.surface==='light'))];
 return {normal,photo,setLightLevel(value){for(const p of lamps)p.emissiveColor=B.Color3.FromHexString(p.metadata.emissionColor).scale(value);},setPhoto(value){for(const m of normal)m.setEnabled(!value);for(const m of photo)m.setEnabled(value);},setEnabled(value){for(const m of [...normal,...photo])m.setEnabled(value);},dispose(){for(const m of [...normal,...photo])m.dispose();}};
}
export function createMaterials(B,scene,{loadTextures=true}={}){
 const cache=new Map(),textures=new Map(),normals=new Map();
 const normal=kind=>{
  if(normals.has(kind))return normals.get(kind);
  const size=64,pixels=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const i=(y*size+x)*4,dx=kind==='fabric'?Math.sin(x*Math.PI/4)*4:kind==='wood'?Math.sin(x*Math.PI/8+y*Math.PI/32)*2:Math.sin(x*12.9898+y*78.233)*3;
   const dy=kind==='fabric'?Math.sin(y*Math.PI/4)*4:Math.cos(x*7.13+y*5.29)*2;
   pixels.set([128+Math.round(dx),128+Math.round(dy),255,255],i);
  }
  const t=B.RawTexture.CreateRGBATexture(pixels,size,size,scene,true,false,B.Texture.BILINEAR_SAMPLINGMODE);t.gammaSpace=false;t.wrapU=t.wrapV=B.Texture.WRAP_ADDRESSMODE;t.uScale=t.vScale=kind==='fabric'?6:kind==='leather'?9:3;t.level=kind==='stone'?.025:.075;normals.set(kind,t);return t;
 };
 return color=>{
  if(cache.has(color))return cache.get(color);
  const d=surfaceDefinition(color),p=new B.PBRMaterial(`surface-${color}`,scene);p.albedoColor=B.Color3.FromHexString(d.tint||color);p.metallic=d.metallic;p.roughness=d.roughness;p.backFaceCulling=false;p.metadata={surface:d.kind,emissionColor:color};
  if(d.texture&&loadTextures){
   if(!textures.has(d.texture)){const t=new B.Texture(`./assets/textures/${d.texture}.png`,scene,false,false,B.Texture.TRILINEAR_SAMPLINGMODE);t.wrapU=t.wrapV=B.Texture.WRAP_ADDRESSMODE;[t.uScale,t.vScale]=d.tiling;t.gammaSpace=true;textures.set(d.texture,t);}
   p.albedoTexture=textures.get(d.texture);
  }
  if(d.normal)p.bumpTexture=normal(d.normal);
  if(d.emission)p.emissiveColor=B.Color3.FromHexString(color).scale(d.emission);
  if(d.kind==='glass'){p.alpha=.32;p.transparencyMode=B.PBRMaterial.PBRMATERIAL_ALPHABLEND;p.needDepthPrePass=true;}
  if(d.clearCoat&&p.clearCoat){p.clearCoat.isEnabled=true;p.clearCoat.intensity=d.clearCoat;p.clearCoat.roughness=.3;}
  cache.set(color,p);return p;
 };
}
