const clamp=value=>Math.max(0,Math.min(1,Number.isFinite(value)?value:0));
export function rocketboxMotion(p,time){
 const sit=clamp(p.sitAmount??(p.seated?1:0)),stride=p.walking?Math.sin(time*8)*.38*(1-sit):0;
 const phase=((time%4.5)+4.5)%4.5,blink=p.blinkAmount===undefined?(phase<.18?Math.sin(phase/.18*Math.PI):0):clamp(p.blinkAmount);
 return {sit,offsetY:-.392*sit,legs:{left:(-Math.PI/2*sit+stride)||0,right:(-Math.PI/2*sit-stride)||0},knees:{left:Math.PI/2*sit+Math.max(0,-stride)*.7,right:Math.PI/2*sit+Math.max(0,stride)*.7},stride,blink,mouth:p.active?.18+Math.abs(Math.sin(time*9))*.3:0,smile:.07};
}
// Original procedural sample motion, not motion capture or phoneme-aligned lip sync.
export class RocketboxRig{
 constructor(B,model,entries){
  this.B=B;this.model=model;this.nodes=new Map();this.morphs=[];
  for(const skeleton of entries.skeletons||[])for(const bone of skeleton.bones){const node=bone.getTransformNode();if(node){node.rotationQuaternion??=B.Quaternion.FromEulerVector(node.rotation);this.nodes.set(bone.name.split(':').pop(),{node,rotation:node.rotationQuaternion.clone()});}}
  if(!this.nodes.has('Bip01 Head')||!this.nodes.has('Bip01 L Thigh'))throw Error('角色缺少 Rocketbox 骨骼');
  for(const mesh of model.getChildMeshes())if(mesh.morphTargetManager&&!this.morphs.includes(mesh.morphTargetManager))this.morphs.push(mesh.morphTargetManager);
 }
 rotate(name,axis,angle){
  if(!angle)return;const item=this.nodes.get(name);if(!item)return;const B=this.B;
  const worldAxis=B.Vector3.TransformNormal(new B.Vector3(...axis),this.model.computeWorldMatrix(true)).normalize();
  const localAxis=B.Vector3.TransformNormal(worldAxis,B.Matrix.Invert(item.node.computeWorldMatrix(true))).normalize();
  item.node.rotationQuaternion=item.node.rotationQuaternion.multiply(B.Quaternion.RotationAxis(localAxis,angle));item.node.computeWorldMatrix(true);
 }
 pose(p,time){
  const motion=rocketboxMotion(p,time);this.model.position.y=motion.offsetY;
  for(const {node,rotation}of this.nodes.values())node.rotationQuaternion.copyFrom(rotation);
  for(const [side,sign]of [['L',1],['R',-1]]){
   const key=side==='L'?'left':'right';this.rotate(`Bip01 ${side} Thigh`,[1,0,0],motion.legs[key]);this.rotate(`Bip01 ${side} Calf`,[1,0,0],motion.knees[key]);
   this.rotate(`Bip01 ${side} UpperArm`,[0,0,1],-sign*(.62-.25*motion.sit));
   this.rotate(`Bip01 ${side} UpperArm`,[1,0,0],-sign*motion.stride*.55-(p.active?.1*Math.sin(time*3):0));
   this.rotate(`Bip01 ${side} Forearm`,[1,0,0],-.15-.4*motion.sit);
  }
  this.rotate('Bip01 Head',[0,1,0],Math.sin(time*1.1)*.025);this.rotate('Bip01 Spine2',[1,0,0],Math.sin(time*1.8)*.006);
  const weights={'AK_09_EyeBlinkLeft':motion.blink,'AK_10_EyeBlinkRight':motion.blink,'AA_VI_10_aa':motion.mouth,'AK_44_MouthSmileLeft':motion.smile,'AK_45_MouthSmileRight':motion.smile};
  for(const manager of this.morphs)for(let i=0;i<manager.numTargets;i++){const target=manager.getTarget(i);target.influence=weights[target.name]||0;}
 }
}
