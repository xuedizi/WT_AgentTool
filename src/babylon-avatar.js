// Articulated procedural stand-in. Replace through scene.json for production realism.
export function createAvatar(B,scene,id,material,color,female=false){
 const root=new B.TransformNode(id,scene),parts={},skin=material('#c7a18b'),hair=material('#30252b'),cloth=material(color),dark=material('#211e27');
 const sphere=(name,x,y,z,sx,sy,sz,mat,parent=root)=>{
  const m=B.MeshBuilder.CreateSphere(`${id}-${name}`,{diameter:1,segments:12},scene);m.parent=parent;m.position.set(x,y,z);m.scaling.set(sx,sy,sz);m.material=mat;m.isPickable=false;return m;
 };
 const joint=(name,x,y,z)=>{const n=new B.TransformNode(`${id}-${name}`,scene);n.parent=root;n.position.set(x,y,z);return n;};
 parts.body=joint('body',0,1.1,0);sphere('torso',0,0,0,.47,.6,.29,cloth,parts.body);
 parts.head=joint('head',0,1.56,0);sphere('face',0,.06,0,.34,.44,.31,skin,parts.head);sphere('hair',0,.17,-.025,.36,.27,.33,hair,parts.head);
 if(female)sphere('back-hair',0,-.02,-.12,.34,.45,.15,hair,parts.head);
 for(const side of [-1,1]){
  sphere(`eye-${side}`,side*.068,.08,.149,.035,.018,.018,dark,parts.head);
  const leg=parts[`leg${side}`]=joint(`hip-${side}`,side*.115,.81,0);sphere('thigh',0,-.18,0,.18,.4,.2,female?skin:cloth,leg);
  const shin=parts[`shin${side}`]=new B.TransformNode(`${id}-knee-${side}`,scene);shin.parent=leg;shin.position.y=-.39;sphere('shin',0,-.18,0,.14,.36,.16,female?skin:dark,shin);sphere('shoe',0,-.36,.06,.18,.1,.3,dark,shin);
  const arm=parts[`arm${side}`]=joint(`shoulder-${side}`,side*.29,1.32,0);
  const sleeve=sphere('arm',0,-.2,0,.13,.42,.14,cloth,arm);
  const hand=sphere('hand',0,-.43,.01,.1,.15,.1,skin,arm);
  // Split the sleeve at the elbow only when the avatar needs to hold a glass.
  let elbow;
  parts['bend'+side]=enabled=>{
   if(enabled && !elbow){
    elbow=new B.TransformNode(id+'-elbow-'+side,scene);elbow.parent=arm;elbow.position.y=-.3;
    sphere('forearm',0,-.15,0,.115,.38,.12,cloth,elbow);
   }
   if(!elbow)return;
   arm.rotationQuaternion=elbow.rotationQuaternion=null;
   elbow.setEnabled(enabled);
   sleeve.position.y=enabled?-.15:-.2;sleeve.scaling.y=enabled ? .4 : .42;
   hand.parent=enabled?elbow:arm;hand.position.set(0,enabled?-.32:-.43,enabled?0:.01);
   return [arm,elbow,hand];
  };
 }
 return {root,parts,pose(p,time){
  root.position.set(...p.position);root.rotation.y=-p.angle||0;
  const phase=p.motion ? p.motion.cycle*2*Math.PI-Math.PI/2 : p.backStep==null?time*8:-p.backStep*Math.PI*2;
  const sit=p.sitAmount??(p.seated?1:0),stride=p.walking?Math.sin(phase)*.55:0;
  parts.body.position.y=1.1-.29*sit;parts.head.position.y=1.56-.29*sit;parts.head.rotation.y=p.active?Math.sin(time*1.8)*.08:0;
  const bow=p.bow||0;
  parts.head.rotation.x=bow-(p.toastSip||0)*.13;parts.body.rotation.x=bow;
  parts.head.scaling.setAll(p.toastLift != null ? .76 : 1);
  if(p.toastLift != null)parts.head.position.y-=.067;
  parts.head.position.z=.74*Math.sin(bow);parts.body.position.z=.28*Math.sin(bow);
  parts.head.position.y-=.74*(1-Math.cos(bow));
  for(const side of [-1,1]){
   const hip=parts[`leg${side}`];
   hip.position.y=.81-.29*sit;
   hip.rotation.y=p.legYaw||0;
   hip.rotation.x=-Math.PI/2*sit+side*stride*(1-sit);
   parts[`shin${side}`].rotation.x=Math.PI/2*sit;
   const arm=parts[`arm${side}`];
   if(p.toastLift == null)parts['bend'+side](false);
   arm.position.set(side*(p.toastLift != null ? .235 : .29),1.32-.29*sit,.51*Math.sin(bow));
   arm.rotation.x=-side*stride*.65-(p.active?.16:0);
  }
 },dispose(){root.dispose(false);}};
}
