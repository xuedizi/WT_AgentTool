// Run with node work/beibei/build.mjs from the project root. The original Lin GLB is left intact.
import { MeshoptSimplifier as opt } from 'meshoptimizer';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseGLB, writeGLB } from '../../scripts/glb-tools.mjs';
import { Quaternion, Vector3, Euler, Matrix4 } from '../../changle-weiyang/源码/node_modules/three/build/three.module.js';
await opt.ready;
const {json:j,binary:src}=parseGLB(readFileSync('work/Lin/Lin.glb'));
const views=j.bufferViews, acc=j.accessors, changes=new Map();
const raw=i=>src.subarray(views[i].byteOffset,views[i].byteOffset+views[i].byteLength);
const read=i=>{
  const a=acc[i], T=a.componentType===5123?Uint16Array:a.componentType===5125?Uint32Array:Float32Array;
  const b=raw(a.bufferView);
  return new T(b.buffer,b.byteOffset,b.byteLength/T.BYTES_PER_ELEMENT);
};
function assign(i,data,count){
  const a=acc[i];a.count=count;
  changes.set(a.bufferView,Buffer.from(data.buffer,data.byteOffset,data.byteLength));
  if(a.min){
    const width=data.length/count;
    a.min.fill(Infinity);a.max.fill(-Infinity);
    data.forEach((x,k)=>{k%=width;a.min[k]=Math.min(a.min[k],x);a.max[k]=Math.max(a.max[k],x)});
  }
}
const targets={Hair:3800,Portrait:18100,Skin:10300,'Side sweep':3900,Boots:5000,Necklace:850,Cocktail:6800,Binding:2200,Straps:960,Bangle:580,Beads:540};
for(const m of j.meshes){
  const p=m.primitives[0],a=p.attributes,budget=targets[m.name];
  if(!budget)continue;
  const ip=read(p.indices),pos=read(a.POSITION);
  let indices=new Uint32Array(ip);
  if(m.name==='Cocktail'){
    // Recess a lining inside the hem above the exposed leg geometry.
    const uv=read(a.TEXCOORD_0), ring=[], lining=[];
    for(let i=0;i<pos.length/3;i++)if(Math.abs(uv[i*2+1]-(1-2/85))<.00001)ring.push(i);
    ring.sort((a,b)=>uv[2*a]-uv[2*b]);
    for(let i=0,k=ring.length-1;i<k-1;i++,k--){
      if(i)lining.push(ring[i],ring[k],ring[k-1]);
      if(k-i>2)lining.push(ring[i],ring[k-1],ring[i+1]);
    }
    indices=Uint32Array.from([...indices,...lining]);
  }
  // Keep the scalp under the swept locks even when the camera looks down from the stage.
  if (m.name==='Hair') {
    for(let i=0;i<pos.length;i+=3){
      pos[i]*=1.055;
      pos[i+1]+=(pos[i+1]-1.59)*.035;
      pos[i+2]+=(pos[i+2]-.054)*.065;
    }
  }
  if(m.name==='Portrait'){
    const color=read(a.COLOR_0);
    for(let i=0;i<pos.length;i+=3){
      const z=pos[i+2],y=pos[i+1];
      const hairline=1.526+Math.max(0,Math.min(.14,z+.016))*.99;
      const coverage=Math.max(0,Math.min(1,(y-hairline)/.01));
      for(let k=0;k<3;k++)color[i+k]+=( [.038,.023,.016][k]-color[i+k])*coverage;
    }
  }
  // Transfer the skirt hem and its binding to the thighs so they follow bent knees.
  if(m.name==='Cocktail'||m.name==='Binding'){
    const weights=read(a.WEIGHTS_0),joints=read(a.JOINTS_0);
    const legs=['LeftUpLeg','RightUpLeg'].map(name=>j.skins[0].joints.findIndex(n=>j.nodes[n].name===name));
    for(let i=0;i<pos.length/3;i++){
      const amount=Math.max(0,Math.min(1,(.91-pos[i*3+1])/.12));
      let sum=0;
      for(let k=i*4;k<i*4+4;k++){
        if(!legs.includes(joints[k]))weights[k]*=1-.995*amount;
        sum+=weights[k];
      }
      for(let k=i*4;k<i*4+4;k++)weights[k]/=sum;
    }
  }
  const [ids]=m.name==='Portrait'?opt.simplifyWithAttributes(indices,pos,3,read(a.COLOR_0),3,[.15,.15,.15],null,budget*3,1):opt.simplify(indices,pos,3,budget*3,1);
  const [remap,n]=opt.compactMesh(ids);
  for(const i of [a,...p.targets??[]].flatMap(x=>Object.values(x))){
    const arr=read(i),dim=arr.length/acc[i].count, out=new arr.constructor(n*dim);
    remap.forEach((to,from)=>{if(to<n)for(let c=0;c<dim;c++)out[to*dim+c]=arr[from*dim+c]});
    assign(i,out,n);
  }
  assign(p.indices,new ip.constructor(ids),ids.length);
  console.log(m.name,ids.length/3);
}
for(const [index,size] of [[0,1024],[1,512],[2,256]]){
  const view=j.images[index].bufferView;
  const path='work/beibei/texture'+index+'.png'; writeFileSync(path,raw(view));
  const output=execFileSync('ffmpeg',['-v','error','-i',path,'-vf','scale='+size+':'+size+':flags=lanczos','-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1'],{maxBuffer:8<<20});
  changes.set(view,output);unlinkSync(path);
}
const v=(...args)=>new Vector3(...args), quat=(...args)=>new Quaternion(...args);
const rot=(x=0,y=0,z=0)=>quat().setFromEuler(new Euler(x,y,z,'YXZ'));
const local=name=>v(...j.nodes.find(n=>n.name===name).translation);
const basis=(a,b)=>{
  const x=a.clone().normalize(),y=x.clone().cross(b).normalize();
  return quat().setFromRotationMatrix(new Matrix4().makeBasis(x,y,x.clone().cross(y)));
};
const align=(a,b,c,d)=>basis(c,d).multiply(basis(a,b).invert());
function insert(values,type,width,limit=false){
  const data=Float32Array.from(values),bufferView=views.length;
  views.push({buffer:0});
  const idx=acc.push({bufferView,type,componentType:5126,...(limit?{min:[0],max:[0]}:{})})-1;
  assign(idx,data,data.length/width);
  return idx;
}
// Source tracks share the same joint hierarchy and timing within each action.
const clips=Object.fromEntries(j.animations.map(a=>[a.name,a]));
const sample=(name,time)=>{
 const clip=clips[name],result={};
 for(const c of clip.channels){
   const s=clip.samplers[c.sampler], data=read(s.output), length=acc[s.input].count;
   const t=Math.min(time/acc[s.input].max[0],1)*(length-1);
   const i=Math.floor(t),k=Math.min(i+1,length-1),w=data.length/length;
   const left=data.subarray(w*i,w*i+w), right=data.subarray(w*k,w*k+w);
   result[j.nodes[c.target.node].name+'/'+c.target.path]=w===4?quat(...left).slerp(quat(...right),t-i).toArray():Array.from(left,(x,h)=>x+(right[h]-x)*(t-i));
 }
 for(const channel of clips.sway.channels){
   const joint=j.nodes[channel.target.node];
   if(channel.target.path==='rotation')result[joint.name+'/rotation']??=joint.rotation??[0,0,0,1];
 }
 return result;
};
function blend(a,b,t){
 for(const [k,x] of Object.entries(a))a[k]=x.length===4?quat(...x).slerp(quat(...b[k]),t).toArray():x.map((v,h)=>v+(b[k][h]-v)*t);
 return a;
}
const seated=new Set(['sit','shake','look','reveal']);
function pose(name,t,dur){
 const u=t/dur, phase=u*2*Math.PI, s=Math.sin(phase), c=Math.cos(phase);
 if(name==='performance'){
   if(t<4)return sample('dance',t);
   if(t<4.4)return blend(sample('dance',0),sample('sway',0),(t-4)/.4);
   if(t<7.6)return sample('sway',(t-4.4)*2.1/3.2);
   return blend(sample('sway',0),sample('dance',0),(t-7.6)/.4);
 }
 if(name==='talk'){
   let frame=t<3.2?sample('wave',t):t<6.8?sample('idle',(t-3.2)/3.6*4):sample('bow',(t-6.8)/(dur-6.8)*2.4);
   if(t>=3.2&&t<3.55)frame=blend(sample('wave',0),frame,(t-3.2)/.35);
   if(t>=6.8&&t<7.12)frame=blend(sample('idle',0),frame,(t-6.8)/.32);
   if(t>dur-.3)frame=blend(frame,sample('wave',0),(t-dur+.3)/.3);
   frame['Portrait/weights'][0]=.022+.064*(.5+.5*Math.sin(phase*31))*(1-Math.cos(phase*13));
   return frame;
 }
 const f=sample('idle',u*4);
 const set=(name,q)=>f[name+'/rotation']=q.toArray();
 const sit=seated.has(name), shake=name==='shake', look=name==='look', reveal=name==='reveal';
 const reach=shake||look||reveal;
 if(sit){
   f['Hips/translation']=[0,.634,.132];
   set('Hips',quat());set('Spine',rot(.04));set('Spine1',rot(.03));set('Spine2',rot(.025,0,s*.018));
   set('Head',rot(reach?.36+.055*s:.012+.03*c,reach?.08:.14*s));
 }else set('Head',rot(.14+.02*c,.08));
 for(const [side,sign] of [['Left',1],['Right',-1]]){
   if(sit){
     const thigh=align(local(side+'Leg'),v(0,0,1),v(-sign*.021,-.011,.392),v(0,1,0));
     const shin=align(local(side+'Foot'),v(0,0,1),v(-sign*.013,-.403,.031),v(0,0,1));
     set(side+'UpLeg',thigh);set(side+'Leg',thigh.clone().invert().multiply(shin));set(side+'Foot',shin.clone().invert().multiply(rot(0,.053*sign)));
   }
   if(!sit&&sign>0)continue;
   let upper=v(sign*.18,-.96,.27),lower=v(-sign*.42,-.13,.88);
   if(sign<0&&reach){
     upper=v(-.32,-.78,.64);
     lower=v(.44,shake?.42+s*.38:reveal?.65-.33*c:.23,1);
   }else if(!sit){
     upper=v(-.14,-.58,.85);lower=v(.36,.39-.12*c,1);
   }
   const palm=v(-sign*.7,.64,.18), hand=side+'Hand';
   const lateral=local(hand+'Index1').sub(local(hand+'Pinky1'));
   const a=align(local(side+'ForeArm'),local(hand),upper,v(0,0,1));
   const b=align(local(hand),lateral,lower,palm);
   const h=align(local(hand+'Middle1'),lateral,lower.clone().add(v(0,-.19,0)),palm);
   set(side+'Arm',a);set(side+'ForeArm',a.invert().multiply(b));set(hand,b.invert().multiply(h));
   if(sign<0&&reach){
     // Position the grip relative to the palm and keep the cup vertical in the room.
     const palmWorld=align(local(hand+'Middle1'),lateral,lower.clone().add(v(0,-.19,0)),palm);
     if (!j.nodes.some(n=>n.name==='DiceGrip')){
       const node=j.nodes.find(n=>n.name===hand);
       const grip=v(.089,-.073,.087).applyQuaternion(palmWorld.invert());
       node.children.push(j.nodes.push({name:'DiceGrip',translation:grip.toArray()})-1);
     }
   }
   if(!sit)set(hand+'Index1',quat());
 }
 return f;
}
for(const [name,dur] of Object.entries({sit:3.6,selectSong:1.2,shake:0.48,look:2.8,reveal:1.8,talk:9.4,performance:8})){
 const n=Math.round(dur*24);
 const frames=Array.from({length:n+1},(_,i)=>pose(name,dur*(i%n)/n,dur));
 const input=insert(frames.map((_,i)=>i*dur/n),'SCALAR',1,true), samplers=[], channels=[];
 for(const key of Object.keys(frames[0])){
   const [nodeName,path]=key.split('/'),node=j.nodes.findIndex(n=>n.name===nodeName);
   const data=frames.map(frame=>frame[key]);
   if(path==='rotation')for(let i=1;i<data.length;i++)if(data[i].reduce((sum,v,k)=>sum+v*data[i-1][k],0)<0)data[i]=data[i].map(x=>-x);
   const output=insert(data.flat(),path==='weights'?'SCALAR':path==='translation'?'VEC3':'VEC4',path==='weights'?1:data[0].length);
   channels.push({sampler:samplers.length,target:{node,path}});samplers.push({input,output,interpolation:'LINEAR'});
 }
 j.animations.push({name,samplers,channels});
}
j.asset.extras.character='beibei';j.asset.extras.displayName='贝贝';
for(const m of [...j.meshes,...j.nodes]){
 if(m.name==='Portrait')m.name='beibei-face';
 if(m.name==='Hair')m.name='beibei-hair';
}
const parts=[];let offset=0;
for(const [i,view] of views.entries()){
 const bytes=changes.get(i)??raw(i);
 const pad=(4-offset%4)%4;parts.push(Buffer.alloc(pad),bytes);
 view.byteOffset=offset+pad;view.byteLength=bytes.length;offset+=pad+bytes.length;
}
j.buffers[0].byteLength=offset;
writeFileSync('assets/characters/beibei.glb',writeGLB(j,Buffer.concat(parts)));
