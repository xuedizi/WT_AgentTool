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
  const arm=parts[`arm${side}`]=joint(`shoulder-${side}`,side*.29,1.32,0);sphere('arm',0,-.2,0,.13,.42,.14,cloth,arm);sphere('hand',0,-.43,.01,.1,.15,.1,skin,arm);
 }
 return {root,parts,pose(p,time){
  root.position.set(...p.position);root.rotation.y=-p.angle||0;
  const sit=p.sitAmount??(p.seated?1:0),stride=p.walking?Math.sin(time*8)*.55:0;
  parts.body.position.y=1.1-.29*sit;parts.head.position.y=1.56-.29*sit;parts.head.rotation.y=p.active?Math.sin(time*1.8)*.08:0;
  for(const side of [-1,1]){const hip=parts[`leg${side}`];hip.position.y=.81-.29*sit;hip.rotation.x=-Math.PI/2*sit+side*stride*(1-sit);parts[`shin${side}`].rotation.x=Math.PI/2*sit;const arm=parts[`arm${side}`];arm.position.y=1.32-.29*sit;arm.rotation.x=-side*stride*.65-(p.active?.16:0);}
 },dispose(){root.dispose(false);}};
}
