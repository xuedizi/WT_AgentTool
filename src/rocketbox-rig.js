import { walkingLeg, dancePhrase } from './character-motion.js';

const clamp=value=>Math.max(0,Math.min(1,Number.isFinite(value)?value:0));
export function rocketboxMotion(p,time){
 const stepPhase=p.motion ? (p.motion.cycle-.25)*Math.PI*2 : p.backStep==null?time*8:-p.backStep*Math.PI*2;
 const sit=clamp(p.sitAmount??(p.seated?1:0)),stride=p.walking?Math.sin(stepPhase)*.38*(1-sit):0;
 const clock=p.motion?.clock ?? time, phase=((clock%4.5)+4.5)%4.5,blink=p.blinkAmount===undefined?(phase<.18?Math.sin(phase/.18*Math.PI):0):clamp(p.blinkAmount);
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
 holdGlass(left){this.curlFingers(left,1);}
 curlFingers(left,amount){
  // The phalanges on both hands flex around their local Z axis.
  const side=left?'L':'R';
  for(let finger=0;finger<5;finger++){
   const curl=finger===0?[0,.36,.25]:[.53,.84,.46];
   for(let joint=0;joint<3;joint++){
    const item=this.nodes.get('Bip01 '+side+' Finger'+finger+(joint||''));
    if(item)item.node.rotationQuaternion=item.rotation.multiply(
      this.B.Quaternion.RotationAxis(this.B.Axis.Z,curl[joint]*amount));
   }
  }
 }
 pose(p,time){
  const motion=rocketboxMotion(p,time);
  const {sit}=motion;
  const {breath=0,shift=0,nod=0,voice=0,clock=time}=p.motion ?? {};
  const walking=p.motion && p.walking && p.backStep==null && p.walkPhase==null;
  const duet=p.choreo?.duet;
  const groove=p.choreo?.groove;
  const dance=p.choreo && this.nodes.has('Bip01 L Foot');
  const free=p.toastLift==null && !p.diceMotion && !p.carrying && !p.usher && !p.box;
  const rise=4*sit*(1-sit);
  const idle=free && !p.walking && !p.choreo && !sit;
  this.model.position.y=motion.offsetY;
  for(const {node,rotation}of this.nodes.values())node.rotationQuaternion.copyFrom(rotation);
  for(const [side,sign]of [['L',1],['R',-1]]){
   const key=side==='L'?'left':'right';
   let hip=motion.legs[key], knee=motion.knees[key], ankle=0;
   if(walking){
    const leg=walkingLeg(p.motion.cycle+(sign===1?0:.5),.8);
    this.model.position.y-=leg.drop/2;
    hip=leg.hip; knee=leg.knee; ankle=leg.ankle;
   }else if(duet){
    const lift=Math.max(0,-sign*groove.weight)**2;
    const step=-sign*duet.stride;
    knee=.23+.39*groove.bounce+.16*lift+(step>0 ? .32*duet.footLift : 0);
    hip=-knee*.5+.08*groove.bounce-step;
    ankle=-hip-knee;
   }else if(dance){
    const beat=p.choreo.beat;
    const lift=Math.max(0,sign*Math.sin(beat/2))**2;
    knee=.31+.16*Math.sin(beat-.38)+.47*lift;
    hip=-knee*.5-.13*lift+(p.choreo.reach ?? 0)/.8;
    ankle=-hip-knee;
   }else if(idle){
    knee=.095+.065*sign*shift;
    hip=-.5*knee;
    ankle=-.5*knee;
   }else if(free && sit){
    hip+=sit*(.05*sign+.023*shift);
    knee+=sit*(-.12*sign+.035*breath);
    ankle=.09*sign*sit;
   }
   this.rotate('Bip01 '+side+' Thigh',[1,0,0],hip);
   this.rotate('Bip01 '+side+' Calf',[1,0,0],knee);
   this.rotate('Bip01 '+side+' Foot',[1,0,0],ankle);
   if(idle)this.rotate('Bip01 '+side+' Foot',[0,1,0],sign*(.10+.03*sign));
   if(dance){
    const roll=sign*(duet ? .076+.10*duet.open : .105)-(p.choreo.sideTravel ?? 0)/.8;
    this.rotate('Bip01 '+side+' Thigh',[0,0,1],roll);
    this.rotate('Bip01 '+side+' Foot',[0,0,1],-roll);
   }
   if(free)this.curlFingers(sign===1,.34+.08*shift+.04*sign*breath);
   if(p.legYaw)this.rotate(`Bip01 ${side} Thigh`,[0,1,0],p.legYaw);
   const seatedArm=p.relaxed ? .77 : p.legYaw != null ? .54 : p.toastLift != null ? .70 : .37;
   this.rotate(`Bip01 ${side} UpperArm`,[0,0,1],-sign*(.62+(seatedArm-.62)*motion.sit));
   this.rotate(`Bip01 ${side} UpperArm`,[1,0,0],-sign*motion.stride*.55-(p.active?.1*Math.sin(time*3):0));
   this.rotate(`Bip01 ${side} Forearm`,[1,0,0],-.15-.4*motion.sit);
   if(p.relaxed){
    const gesture = p.chatSide===sign ? p.chatGesture ?? 0 : 0;
    this.rotate(`Bip01 ${side} Forearm`,[1,0,0],-.24-.57*gesture);
    this.rotate(`Bip01 ${side} Forearm`,[0,1,0],-sign*.46);
   }
   if(duet){
    this.rotate('Bip01 '+side+' UpperArm',[1,0,0],-.27*duet.close);
    this.rotate('Bip01 '+side+' Forearm',[1,0,0],-.22-.41*duet.close);
   }else if(dance){
    const a=dancePhrase(p.choreo.beat,p.choreo.style,sign);
    this.rotate('Bip01 '+side+' UpperArm',[0,0,1],sign*(.03+1.05*a.lift));
    this.rotate('Bip01 '+side+' UpperArm',[1,0,0],-.39-a.reach);
    this.rotate('Bip01 '+side+' Forearm',[1,0,0],-.5-a.bend);
    this.rotate('Bip01 '+side+' Hand',[0,0,1],sign*a.wrist);
   }else if(free && !walking){
    const rest=p.relaxed ? 0 : sit;
    this.rotate('Bip01 '+side+' UpperArm',[0,0,1],-sign*(.32*rest+.045*shift));
    this.rotate('Bip01 '+side+' UpperArm',[1,0,0],-.12*rest-.1*rise+.026*breath);
    this.rotate('Bip01 '+side+' Forearm',[1,0,0],-.31*rest-.12*(1-sit)-.09*voice*nod);
    this.rotate('Bip01 '+side+' Forearm',[0,1,0],-sign*.36*rest);
    this.rotate('Bip01 '+side+' Hand',[1,0,0],-.085*sit+.035*shift);
   }
   if(p.usher && side==='L'){
    this.rotate('Bip01 L UpperArm',[0,0,1],.62*p.usher);
    this.rotate('Bip01 L Forearm',[1,0,0],-.52*p.usher);
   }
  }
  if(duet){
   const {phase,weight,bounce,hit,lead}=groove;
   const twist=-.15*hit-.065*lead*Math.cos(phase/2);
   this.rotate('Bip01 Spine',[1,0,0],.098*bounce-.028);
   this.rotate('Bip01 Spine1',[0,0,1],-.10*weight);
   this.rotate('Bip01 Spine1',[0,1,0],twist);
   this.rotate('Bip01 Spine2',[0,0,1],.064*weight-.054*hit);
   this.rotate('Bip01 Spine2',[0,1,0],-.42*twist);
   this.rotate('Bip01 Head',[1,0,0],.18*duet.close+.078*Math.sin(phase-1.15));
   this.rotate('Bip01 Head',[0,1,0],-.48*twist-.25*duet.open);
  }else if(dance){
   const a=dancePhrase(p.choreo.beat,p.choreo.style,1);
   this.rotate('Bip01 Spine2',[0,0,1],a.sway);
   this.rotate('Bip01 Spine1',[0,1,0],a.twist);
   this.rotate('Bip01 Head',[1,0,0],.046*Math.sin(p.choreo.beat-.52));
   this.rotate('Bip01 Head',[0,1,0],-a.twist*.58);
  }else if(free){
   this.rotate('Bip01 Spine',[1,0,0],.23*rise-.105*sit+.019*breath);
   this.rotate('Bip01 Spine1',[0,0,1],.052*shift);
   this.rotate('Bip01 Spine2',[0,1,0],walking?-.27*motion.stride:.064*shift);
   this.rotate('Bip01 Head',[0,1,0],.087*Math.sin(clock*.92));
   this.rotate('Bip01 Head',[1,0,0],.068*sit+.015*breath+.045*voice*nod);
   this.rotate('Bip01 Head',[0,0,1],-.037*shift);
  }
  if(p.id==='waiter' && p.bow){
   // On the suit skeleton both thighs descend from Spine. Keep the feet planted
   // while flexing the knees and leaning across the table edge.
   const bend=.45*p.crouch;
   for(const side of ['L','R']){
    this.rotate('Bip01 '+side+' Thigh',[1,0,0],-p.bow*.68-bend);
    this.rotate('Bip01 '+side+' Calf',[1,0,0],2*bend);
    this.rotate('Bip01 '+side+' Foot',[1,0,0],-bend);
   }
   this.model.position.y-=.80*(1-Math.cos(bend))+.033*p.crouch;
   this.rotate('Bip01 Spine',[1,0,0],p.bow*.68);
   this.rotate('Bip01 Spine1',[1,0,0],p.bow*.32);
   this.rotate('Bip01 Head',[1,0,0],p.bow*.26);
  }
  if(p.box) this.rotate('Bip01 Head',[1,0,0],.42*p.box.hold);
  const gaze=p.motion?.gaze ?? p.chatSide;
  if(Math.abs(gaze)>.001){
   this.rotate('Bip01 Head',[0,1,0],gaze*.46);
   this.rotate('Bip01 Head',[1,0,0],Math.abs(gaze)*((p.chatPitch ?? .09)+Math.sin(time*4.3)*.033));
  }
  if(p.toastInward){
   const side=p.toastInward[0]*Math.cos(p.angle)+p.toastInward[2]*Math.sin(p.angle);
   this.rotate('Bip01 Head',[0,1,0],side*.34*p.toastLift*(1-p.toastSip));
  }
  if(p.toastSip)this.rotate('Bip01 Head',[1,0,0],-.12*p.toastSip);
  const weights={'AK_09_EyeBlinkLeft':motion.blink,'AK_10_EyeBlinkRight':motion.blink,'AA_VI_10_aa':motion.mouth,'AK_44_MouthSmileLeft':motion.smile,'AK_45_MouthSmileRight':motion.smile};
  for(const manager of this.morphs)for(let i=0;i<manager.numTargets;i++){const target=manager.getTarget(i);target.influence=weights[target.name]||0;}
 }
}
