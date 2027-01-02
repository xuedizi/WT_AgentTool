import { armJoints, reach } from './toast-motion.js';

const clamp=x=>Math.min(1,Math.max(0,x));
const ease=x=>{const t=clamp(x); return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*t;
const release=1.32, flight=1.12;

// Derive every position from the room clock, including the release point.
// An observer joining in flight does not need a previous hand position.
export function stageDressToss(stage,owner,time) {
  const [x,y,z]=owner.position;
  const angle=Math.atan2(stage[0]-x,z-stage[2]);
  const sin=Math.sin(angle), cos=Math.cos(angle);
  const progress=clamp((time-release)/flight);
  const start=[stage[0]-.42*sin-.23*cos,stage[1]+1.56,stage[2]+.42*cos-.23*sin];
  const end=[x-.14*Math.sin(owner.angle),y+1.10,z+.14*Math.cos(owner.angle)];
  const point=start.map((v,i)=>mix(v,end[i],progress));
  point[1]+=4.905*flight**2*progress*(1-progress);
  let shot;
  if (time>release+.08 && time<release+flight+1.42) {
    const follow=ease((progress-.32)/.68);
    const direction=owner.angle+Math.sign(Math.sin(owner.angle-angle)||1)*.82*(1-follow);
    const distance=2.85-1.09*follow;
    const target=[point[0],point[1]-.13,point[2]];
    shot={target,eye:[target[0]-distance*Math.sin(direction),target[1]+.47,
      target[2]+distance*Math.cos(direction)]};
  }
  return {ownerId:owner.id,angle,seatAngle:owner.angle,time,progress,point,shot,
    turn:clamp(time/.95)*clamp((release+flight+.8-time)/.88)};
}

// Draw back the right elbow, sweep forward and let the original dance clip
// take over as the arm follows through. The dress stays in the moving hand.
function swing(B,item,person,toss,forward,across) {
  const arm=armJoints(item,person,-1);
  if (!arm.every(n=>n?.rotationQuaternion)) return;
  const {Vector3,Quaternion}=B;
  const t=toss.time;
  const weight=1-ease((t-release)/.68);
  if (!weight) return;
  const throwMix=ease((t-.78)/.54);
  const out=.10+.24*Math.sin(Math.PI*clamp(t/release));
  const draw=ease(t/.56);
  const anchor=item.anchor.computeWorldMatrix(true);
  const start=Vector3.TransformCoordinates(new Vector3(-.125,.89,.15),anchor);
  const right=Vector3.TransformNormal(new Vector3(-1,0,0),anchor);
  const aim=ease((t-.62)/.54);
  Vector3.LerpToRef(right,across.scale(-1),aim,right);
  const heading=Vector3.TransformNormal(new Vector3(0,0,1),anchor);
  Vector3.LerpToRef(heading,forward,aim,heading);
  const target=arm[0].computeWorldMatrix(true).getTranslation()
    .add(right.scale(out)).add(heading.scale(mix(-.18,.45,throwMix)));
  target.y+=mix(-.39,.21,throwMix);
  Vector3.LerpToRef(start,target,draw,target);
  const palm=Vector3.TransformNormal(new Vector3(.13,-1,-.27),anchor);
  Vector3.LerpToRef(palm,heading.scale(.74),draw,palm);
  palm.y=mix(-1,.55,throwMix);
  const pole=right.scale(.8);
  pole.y=-1;
  const rest=arm.slice(0,3).map(n=>n.rotationQuaternion.clone());
  reach(B,arm,target,palm,right,true,pole);
  rest.forEach((q,i)=>{arm[i].rotationQuaternion=Quaternion.Slerp(q,arm[i].rotationQuaternion,weight);});
  return arm[3].computeWorldMatrix(true).getTranslation();
}

export function tossPose(B,item,person,owner) {
  const toss=person.dressMotion.toss;
  const {Vector3}=B;
  const forward=new Vector3(-Math.sin(toss.angle),0,Math.cos(toss.angle));
  const across=new Vector3(forward.z,0,-forward.x);
  const hand=swing(B,item,person,toss,forward,across);
  const point=Vector3.FromArray(toss.point);
  if (hand && toss.time<release) Vector3.LerpToRef(hand,point,ease((toss.time-release+.18)/.18),point);
  const landing=ease((toss.progress-.73)/.27);
  const neck=owner?.rig?.nodes.get('Bip01 Neck')?.node;
  const shoulder=owner?.rig?.nodes.get('Bip01 L UpperArm')?.node;
  const front=new Vector3(-Math.sin(toss.seatAngle),0,Math.cos(toss.seatAngle));
  const side=new Vector3(front.z,0,-front.x);
  if (landing && neck && shoulder) {
    const contact=Vector3.Lerp(neck.computeWorldMatrix(true).getTranslation(),
      shoulder.computeWorldMatrix(true).getTranslation(),.68);
    contact.y+=.065;
    Vector3.LerpToRef(point,contact,landing,point);
  }
  // Turn the hanging panels towards the seated chest before contact. Only
  // the lower edge keeps swinging once the neckline reaches the shoulder.
  const settle=ease((toss.progress-.74)/.26);
  const impact=Math.max(0,toss.time-release-flight);
  const sway=.076*Math.sin(impact*11)*Math.exp(-5*impact);
  const spin=2*Math.PI*toss.progress;
  const gather=clamp(toss.time/.52);
  const flutter=Math.sin(Math.PI*toss.progress);
  const hip=item.costume.bones[item.costume.joints[0]];
  const inverse=hip.getAbsoluteInverseBindMatrix().multiply(hip.getTransformNode().computeWorldMatrix(true)).invert();
  // Express the moving fabric in the original mesh's single hip joint so
  // UVs, stitching and materials stay on the same three GLB components.
  return {gather,inverse,point,front,side,across,forward,settle,flutter,sway,
    cos:Math.cos(spin),sin:Math.sin(spin)};
}

export function tossVertex(B,pose,point,sin,cos,seam) {
  const {front,side,across,forward,settle,flutter}=pose;
  const pleat=Math.sin(9*sin+seam*3);
  const width=sin*(.032+.132*seam+.012*pleat+.058*flutter);
  const down=.51*seam-.022*pleat*seam+.03*sin;
  const depth=cos*(.042+.035*seam)+.07*flutter*Math.sin(7*seam);
  const along=depth*pose.cos-down*pose.sin;
  const vertical=-down*pose.cos-depth*pose.sin;
  // Fold the neckline over the shoulder and let the hem hang down the chest.
  const drape=.046+.21*ease(seam/.37)+.035*cos+.018*pleat+pose.sway*seam;
  const lateral=width-.153*seam+.051*sin*(1-seam);
  const overShoulder=.03-.49*seam+.012*pleat-.053*sin*sin*(1-seam);
  point.set(
    pose.point.x+mix(across.x*width+forward.x*along,side.x*lateral+front.x*drape,settle),
    pose.point.y+mix(vertical,overShoulder,settle),
    pose.point.z+mix(across.z*width+forward.z*along,side.z*lateral+front.z*drape,settle)
  );
  B.Vector3.TransformCoordinatesToRef(point,pose.inverse,point);
}
