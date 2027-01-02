import { armJoints, reach } from './toast-motion.js';
import { tossPose, tossVertex } from './dress-toss.js';

function ease(x) {
  const t = Math.min(1, Math.max(0, x));
  return t*t*(3-2*t);
}

// Use absolute musical counts, independent of the repeating sixteen-beat clip.
export function dressCue({phase, skipped, danceElapsedMs, bpm}) {
  if (skipped || phase!=='dance') return;
  const seconds = danceElapsedMs/1000;
  const phrase = 60*Math.round(bpm/15)/bpm;
  if (!(phrase>0) || !Number.isFinite(seconds)) return;
  const count = seconds/phrase;
  const released = seconds - 4.75*phrase;
  const top = 1.26-.12*ease((count-3)/.72)-.115*ease((count-4)/.73);
  const letGo = 1-ease(released/.34);
  return {
    fall: Math.max(0,released), off: released>=.72,
    strapLeft: ease((count-.78)/.55), strapRight: ease((count-1.78)/.55),
    left: top-.10*ease((count-1.22)/.58),
    right: top-.10*ease((count-2.22)/.58),
    gripLeft: ease((count-.44)/.33)*letGo,
    gripRight: ease((count-1.44)/.33)*letGo
  };
}

const mix = (a,b,t) => a+(b-a)*t;
const channels = ['position','normal','matricesIndices','matricesWeights'];
const boneNames = ['Hips','Spine','Spine1','Spine2','LeftUpLeg','RightUpLeg','LeftLeg','RightLeg'];

// Reassign cloth to the bones it passes. Otherwise the hem still follows
// the knees after it reaches the boots and the neckline stays on the chest.
function bind(data, i, x, y, joints, side=0) {
  const ids=data.matricesIndices, weights=data.matricesWeights;
  const k=i*4;
  if (y<.9) {
    const left=side ? +(side>0) : ease(.5+2.3*x);
    const hip=ease((y-.78)/.12), shin=ease((.58-y)/.30);
    ids[k]=joints[4]; ids[k+1]=joints[5];
    ids[k+2]=hip ? joints[0] : joints[6]; ids[k+3]=joints[7];
    weights[k]=left*(1-hip-shin); weights[k+1]=(1-left)*(1-hip-shin);
    weights[k+2]=hip+left*shin; weights[k+3]=(1-left)*shin;
  } else {
    const level = y<1.05 ? 0 : y<1.16 ? 1 : 2;
    const weight=ease((y-[.96,1.05,1.16][level])/[.09,.11,.125][level]);
    ids[k]=joints[level]; ids[k+1]=joints[level+1];
    ids[k+2]=ids[k+3]=0;
    weights[k]=1-weight; weights[k+1]=weight;
    weights[k+2]=weights[k+3]=0;
  }
}

// One seamless embroidered rosette over an opaque black diamond weave.
// Mipmaps keep the fine threads from flickering at lounge camera distances.
function laceTexture(B,scene) {
  const size=128, pixels=new Uint8Array(size*size*4);
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const u=(x+.5)/size-.5, v=(y+.5)/size-.5;
    const radius=Math.hypot(u,v), angle=Math.atan2(v,u);
    const petal=.215+.115*Math.cos(angle*6);
    const net=Math.max(Math.cos(14*Math.PI*(u+v)),Math.cos(14*Math.PI*(u-v)));
    const leaf=Math.hypot((Math.abs(u)-.42)*1.8,Math.abs(v)-.205);
    const thread=Math.min(Math.abs(radius-petal),Math.abs(radius-.64*petal),
      Math.abs(radius-.067),Math.abs(Math.abs(v)-.395-.059*Math.cos(u*Math.PI*4)),
      Math.abs(leaf-.145));
    const shade=14+15*ease((net-.6)/.4)+20*ease((petal-radius)/.04)
      +65*(1-ease(thread/.032))+32*ease((Math.abs(v)-.46)/.025);
    pixels.set([shade,shade,shade*1.1,255],4*(x+y*size));
  }
  return new B.RawTexture(pixels,size,size,B.Engine.TEXTUREFORMAT_RGBA,scene,true,false,
    B.Texture.TRILINEAR_SAMPLINGMODE);
}

// Skin ends at the old neckline and resumes above the knees. Generate the
// covered sections and the missing waist and thighs on the same skeleton.
function dancewear(B, dress, skin, joints) {
  const pieces=[];
  const satin=new B.PBRMaterial('beibei:satin',dress.getScene());
  satin.backFaceCulling=false;
  satin.twoSidedLighting=true;
  satin.albedoTexture=laceTexture(B,dress.getScene());
  satin.albedoTexture.wrapU=B.Texture.WRAP_ADDRESSMODE;
  satin.metallic=.08;
  satin.roughness=.67;
  const fabric=[1,1,1,1], trim=[.42,.42,.48,1];
  const n=48;
  function piece(name,material,rows,sides=[0]) {
    const mesh=new B.Mesh('beibei:'+name,dress.getScene());
    mesh.parent=dress.parent;
    mesh.sideOrientation=dress.sideOrientation;
    mesh.skeleton=dress.skeleton;
    mesh.material=material;
    mesh.isPickable=false;
    const data=new B.VertexData();
    data.positions=[]; data.indices=[]; data.normals=[];
    if (material===satin) { data.colors=[]; data.uvs=[]; }
    data.matricesIndices=[]; data.matricesWeights=[];
    for (const side of sides) {
      for (const [row,section] of rows.entries()) {
        const start=data.positions.length/3;
        for (let j=0;j<=n;j++) {
          const [x,y,z,color=fabric]=section(j*2*Math.PI/n,side);
          data.positions.push(x,y,z);
          // The shared edge must use the same weights on both sides.
          bind(data,start+j,x,y,joints,row===0 ? 0 : side);
          if (data.colors) {
            data.colors.push(...color);
            data.uvs.push(j/n*10+.5,row/(rows.length-1));
          }
          const i=start+j, prev=i-n-1;
          if (row>0 && j<n) data.indices.push(prev,i,prev+1,prev+1,i,i+1);
        }
      }
    }
    B.VertexData.ComputeNormals(data.positions,data.indices,data.normals,{useRightHandedSystem:true});
    for (const key of ['positions','normals','colors','uvs','matricesIndices','matricesWeights']) {
      if (data[key]) data[key]=Float32Array.from(data[key]);
    }
    data.applyToMesh(mesh);
    pieces.push(mesh);
  }

  // Cross sections in metres, from top to bottom in bind pose.
  const ring=(y,width,depth,z,offset=0)=>(angle,side)=>
    [offset*side+width*Math.sin(angle),y,z+depth*Math.cos(angle)];
  const band=(y,width,depth,z,color)=>angle=>{
    const s=Math.sin(angle), c=Math.cos(angle);
    const upper=ease((y-1.18)/.065);
    const curve=.012*upper*Math.sin(3*angle)**2*Math.max(0,c);
    const contour=c>0 ? .075 : .031;
    return [width*s,y+curve,z+(depth+contour*upper*s*s)*c,color];
  };
  piece('Bra',satin,[
    band(1.268,.116,.093,.046,trim),band(1.265,.148,.121,.046,trim),
    band(1.26,.149,.123,.047,trim),band(1.257,.149,.124,.048),
    band(1.232,.143,.13,.05),band(1.21,.128,.12,.06),
    band(1.175,.112,.094,.061),band(1.159,.109,.09,.062),
    band(1.156,.109,.09,.062,trim),band(1.151,.108,.089,.062,trim)
  ]);
  piece('Waist',skin.material,[
    ring(1.17,.105,.086,.062),ring(1.14,.103,.083,.063),
    ring(1.09,.098,.079,.064),ring(1.06,.099,.08,.062),
    ring(1.04,.104,.082,.06),ring(.99,.121,.089,.05),
    ring(.945,.135,.095,.035),ring(.906,.14,.098,.027)
  ]);

  // Each half of the curved leg opening is also the upper edge of a thigh.
  // Close the inside of each leg along the same centre line.
  const opening=angle=>{
    const s=Math.sin(angle), c=Math.cos(angle);
    return [.158*s,.743+(.104+.012*c)*Math.abs(s)**1.65,.027+c*(.055+.052*Math.abs(s)),trim];
  };
  const edge=(lift,color)=>angle=>{
    const [x,y,z]=opening(angle);
    return [x,y+lift,z,color];
  };
  piece('Briefs',satin,[
    band(.927,.144,.104,.033,trim),band(.917,.147,.106,.031,trim),
    band(.913,.148,.107,.03),band(.89,.154,.11,.024),
    band(.867,.157,.11,.023),edge(.03,fabric),edge(.009,fabric),
    edge(.006,trim),opening
  ]);
  function thighTop(angle,side) {
    const t=side>0 ? angle : (2*Math.PI-angle)%(2*Math.PI);
    if (t<=Math.PI) return opening(side*t);
    return [0,.743+.014*Math.sin(t),.027+.055*Math.cos(t)];
  }
  // Map the inner half of the top ring onto the inner arc of the thigh.
  const thigh=(...args)=>{
    const section=ring(...args);
    return (angle,side)=>{
      const t=side>0 ? angle : (2*Math.PI-angle)%(2*Math.PI);
      const arc=t<Math.PI ? 1.5*t-Math.PI/4 : .5*t+3*Math.PI/4;
      return section(arc*side,side);
    };
  };
  piece('Thighs',skin.material,[
    thighTop,thigh(.722,.078,.084,.033,.088),thigh(.68,.071,.075,.039,.1),
    thigh(.635,.065,.066,.048,.11),thigh(.601,.06,.059,.054,.115),thigh(.57,.049,.047,.057,.12)
  ],[1,-1]);
  pieces[0].onDisposeObservable.addOnce(()=>satin.dispose(false,true));
  return pieces;
}

function prepare(B,item) {
  const meshes=item.model.getChildMeshes();
  const find=name=>meshes.find(m=>m.name==='beibei:'+name);
  const dress=find('Cocktail'), skin=find('Skin'), parts=[dress,find('Binding'),find('Straps')];
  if (!skin || !dress?.skeleton || !parts.every(m=>m?.skeleton===dress.skeleton)) return;
  const joints=boneNames.map(name=>dress.skeleton.bones.find(b=>b.name===name)?.getIndex());
  if (!joints.every(i=>i>=0)) return;
  const pieces=dancewear(B,dress,skin,joints);
  const cloth=parts.map(mesh=>{
    // Babylon instances share their source geometry. Preserve the original
    // buffers and edit only the live actor's private copy.
    mesh.makeGeometryUnique();
    const rest={}, live={};
    for (const key of channels) {
      rest[key]=mesh.getVerticesData(key).slice();
      live[key]=new Float32Array(rest[key]);
      mesh.setVerticesData(key,live[key],true);
    }
    return {mesh,rest,live};
  });
  // Track the actual front of each strap through the same skin weights as
  // the fabric. The closest vertex is fixed in the rest pose.
  const straps=cloth[2].rest.position;
  const grips=[1,-1].map(side=>{
    let index=0, best=Infinity;
    for (let i=0;i<straps.length;i+=3) {
      const distance=Math.hypot(straps[i]-.103*side,straps[i+1]-1.356,straps[i+2]-.105);
      if (distance<best) { index=i/3; best=distance; }
    }
    return {index,side};
  });
  const bones=[];
  for (const bone of dress.skeleton.bones) bones[bone.getIndex()]=bone;
  // The last triangles cap the underside of the hem. Stop drawing that
  // panel as the skirt passes the boots so the feet can emerge through it.
  const panel=dress.subMeshes[0], closed=panel.indexCount;
  const indices=dress.getIndices(), positions=cloth[0].rest.position;
  let open=closed;
  for (let i=0;i<closed;i+=3) {
    const a=indices[i]*3,b=indices[i+1]*3;
    if (positions[a+1]<.61 && Math.abs(positions[a]-positions[b])>.14) {
      open=i;
      break;
    }
  }
  return {pieces,cloth,joints,bones,grips,panel,closed,open};
}

// Fit the original dress to its new height. Keep the neckline, straps,
// binding and hem on the same surface even at their disconnected UV seams.
const fit = [
  [0,.40,.35,.036],[.4,.296,.245,.046],[.58,.24,.19,.045],[.7,.207,.158,.033],
  [.80,.187,.137,.026],[.88,.174,.126,.024],[.95,.154,.115,.037],
  [1.06,.119,.10,.061],[1.14,.123,.103,.062],[1.22,.151,.139,.058],[1.29,.155,.14,.05]
];

function slide(B,part,joints,cue,floor,toss) {
  const {rest,live,mesh}=part;
  const drop=toss ? .32*ease(cue.fall/.5) : 4.905*cue.fall**2;
  const point=new B.Vector3();
  for (let i=0,k=0;i<rest.position.length;i+=3,k++) {
    const x=rest.position[i], y=rest.position[i+1], z=rest.position[i+2];
    const left=ease(.5+5*x);
    const strap=mix(cue.strapRight,cue.strapLeft,left);
    const top=mix(cue.right,cue.left,left);
    const pull=1.26-top;
    const shoulder=ease((y-1.265)/.15);
    const unhook=strap*shoulder;
    const seam=Math.min(1,Math.max(0,(1.26-y)/.69));
    const height=y-pull*(1-.41*seam)-unhook*.18-drop;
    const amount=ease(pull/.075+unhook);
    // Shoulder straps slide outward and fold against the side seams.
    const originZ=.03+.03*ease((y-.88)/.18)-.02*ease((y-1.26)/.12);
    const angle=Math.atan2(x,z-originZ);
    const sin=Math.sin(angle), cos=Math.cos(angle);
    if (toss) {
      tossVertex(B,toss,point,sin,cos,seam);
      if (toss.gather===1) {
        point.toArray(live.position,i);
        live.matricesIndices[k*4]=joints[0];
        live.matricesWeights[k*4]=1;
        live.matricesWeights[k*4+1]=live.matricesWeights[k*4+2]=live.matricesWeights[k*4+3]=0;
        continue;
      }
    }
    let section=fit.length-2;
    while (section && height<fit[section][0]) section--;
    const [lo,w,d,center]=fit[section], [hi,w2,d2,center2]=fit[section+1];
    const t=Math.max(0,Math.min(1,(height-lo)/(hi-lo)));
    const ripple=.009*Math.sin(8*angle+seam*3)*ease((.84-height)/.48);
    const fold=.005*(1+Math.cos(54*seam+3*sin))*ease(pull/.30);
    const width=mix(w,w2,t)+ripple+fold;
    const depth=mix(d,d2,t)+ripple+fold;
    const loosen=.011*ease(cue.strapLeft/.55)*ease((y-1.14)/.1)*(1-amount);
    const px=mix(x,sin*width,amount)+Math.sign(x)*.28*unhook*(1-strap)+loosen*sin;
    live.position[i]=px;
    live.position[i+1]=height;
    live.position[i+2]=mix(z,mix(center,center2,t)+cos*depth,amount)+loosen*cos;
    bind(live,k,px,height,joints);
    if (toss) {
      const gather=ease(toss.gather*(3.4-2.4*seam));
      live.position[i]=mix(px,point.x,gather);
      live.position[i+1]=mix(height,point.y,gather);
      live.position[i+2]=mix(live.position[i+2],point.z,gather);
      live.matricesIndices[k*4+2]=joints[0];
      live.matricesWeights[k*4]*=1-gather;
      live.matricesWeights[k*4+1]*=1-gather;
      live.matricesWeights[k*4+2]=mix(live.matricesWeights[k*4+2],1,gather);
      live.matricesWeights[k*4+3]*=1-gather;
    }
    if (floor && height<.18) {
      // Spread the fallen fabric around the boots instead of leaving a
      // flattened disc attached to the shins.
      const pool=ease((.18-height)/.16);
      const radius=.29+.18*seam+.023*Math.sin(6*angle+seam);
      point.set(radius*sin,.028+.012*Math.sin(25*seam+angle),radius*cos+.045);
      B.Vector3.TransformCoordinatesToRef(point,floor,point);
      live.position[i]=mix(px,point.x,pool);
      live.position[i+1]=mix(height,point.y,pool);
      live.position[i+2]=mix(live.position[i+2],point.z,pool);
      live.matricesIndices[k*4]=joints[0];
      live.matricesWeights[k*4]=pool;
      live.matricesIndices[k*4+1]=x>0 ? joints[6] : joints[7];
      live.matricesWeights[k*4+1]=1-pool;
      live.matricesWeights[k*4+2]=live.matricesWeights[k*4+3]=0;
    }
  }
  B.VertexData.ComputeNormals(live.position,mesh.getIndices(),live.normal,{useRightHandedSystem:true});
  for (const key of channels) mesh.updateVerticesData(key,live[key],key==='position');
}

function pull(B,item,person,{index,side}) {
  const cue=person.dressMotion;
  const weight=side>0 ? cue.gripLeft : cue.gripRight;
  if (!weight) return;
  const arm=armJoints(item,person,side);
  if (!arm.every(joint=>joint?.rotationQuaternion)) return;
  const {Vector3,Quaternion}=B;
  const anchor=item.anchor.computeWorldMatrix(true);
  const outside=Vector3.TransformNormal(new Vector3(side,0,0),anchor);
  const forward=Vector3.TransformNormal(new Vector3(0,0,1),anchor);
  const top=side>0 ? cue.left : cue.right;
  const low=ease((1.18-top)/.23);
  const {cloth,bones,moved}=item.costume;
  const data=moved ? cloth[2].live : cloth[2].rest;
  const grip=forward.scale(.018+.012*low);
  const local=Vector3.FromArray(data.position,index*3);
  for (let i=index*4;i<index*4+4;i++) {
    if (!data.matricesWeights[i]) continue;
    const bone=bones[data.matricesIndices[i]];
    const point=Vector3.TransformCoordinates(local,bone.getAbsoluteInverseBindMatrix());
    Vector3.TransformCoordinatesToRef(point,bone.getTransformNode().computeWorldMatrix(true),point);
    grip.addInPlace(point.scaleInPlace(data.matricesWeights[i]));
  }
  const rest=arm.slice(0,3).map(joint=>joint.rotationQuaternion.clone());
  const pole=outside.scale(.74).subtract(forward.scale(.36));
  pole.y=-1;
  const palm=forward.scale(-.6+.33*low).subtract(outside.scale(.36-.23*low));
  palm.y=-.36-.68*low;
  reach(B,arm,grip,palm,outside,true,pole);
  rest.forEach((q,i)=>{
    arm[i].rotationQuaternion=Quaternion.Slerp(q,arm[i].rotationQuaternion,weight);
  });
}

export function poseDress(B,item,person,people) {
  const requested=person?.dressMotion;
  // The owner can be behind the dance camera. Compile their skin shaders
  // before the tracking shot first brings the sofa into the frustum.
  const owner=people?.get(requested?.ownerId);
  if (owner?.model && !owner.dressReady) {
    const skins=owner.model.getChildMeshes().filter(mesh=>mesh.skeleton);
    owner.dressReady=skins.length>0 && skins.every(mesh=>mesh.isReady(true));
  }
  if (requested && item.costume===undefined) item.costume=prepare(B,item) ?? null;
  const costume=item.costume;
  if (!costume || (!requested && !costume.moved)) return;
  // A late join may need a few frames for the skinned materials to compile.
  // Keep the original dress intact until the complete outfit can render.
  if (!costume.ready) costume.ready=costume.pieces.every(piece=>piece.isReady(true));
  const cue=costume.ready && requested;
  const moving=cue && cue.strapLeft>0;
  costume.panel.indexCount=cue?.fall>0 ? costume.open : costume.closed;
  let floor;
  const toss=cue?.toss && owner && !owner.offstage && tossPose(B,item,person,owner);
  if (!toss && cue?.fall>0 && !cue.off) {
    const hip=costume.bones[costume.joints[0]];
    const world=hip.getAbsoluteInverseBindMatrix().multiply(hip.getTransformNode().computeWorldMatrix(true));
    floor=item.anchor.computeWorldMatrix(true).multiply(world.invert());
  }
  for (const piece of costume.pieces) piece.setEnabled(!!cue && cue.strapLeft>.5);
  for (const part of costume.cloth) {
    part.mesh.alwaysSelectAsActiveMesh=!!toss;
    part.mesh.setEnabled(!!toss || !cue?.off);
    if (!part.mesh.isEnabled()) continue;
    if (moving) slide(B,part,costume.joints,cue,floor,toss);
    else if (costume.moved) {
      for (const key of channels) part.mesh.updateVerticesData(key,part.rest[key],key==='position');
    }
  }
  costume.moved=moving;
  if (cue) for (const grip of costume.grips) {
    if (!toss || grip.side>0) pull(B,item,person,grip);
  }
}
