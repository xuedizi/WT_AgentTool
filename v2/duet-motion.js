import { armJoints, reach, aim } from './toast-motion.js';

function ease(t) {
  const u=Math.min(1,Math.max(0,t));
  return u*u*(3-2*u);
}
function accent(t,start,end,ramp) {
  return ease((t-start)/ramp)*ease((end-t)/ramp);
}

// Work in musical counts, including for late arrivals. Each four-count
// changes the lead, the hand contact or the direction of the step.
export const duetLane=.86;
export function duetPose(stage,seg,style) {
  const {danceElapsedMs:ms,bpm}=seg;
  const count=ms*bpm/60000;
  const beat=count*Math.PI*2;
  const left=seg.returnAt-seg.danceAt-ms;
  const approach=ease((ms-480)/2800);
  const release=1-ease(left/2250);
  const close=approach*(1-release);
  const stride=Math.sin((approach+release)*Math.PI*2)*.14;
  const footLift=Math.sin((approach+release)*Math.PI*2)**2;
  const bar=count%16;
  const open=accent(bar,7.1,12.6,1.45)*close;
  const pull=accent(bar,3,6.3,1.35)*close;
  const response=accent(bar,7.3,15.9,1.3);
  const swap=accent(count%32,16,32,2);
  const active=ease(ms/440)*ease(left/520);
  const turn=close*(.43*Math.sin(beat/8-.48)+.12*Math.sin(beat/4+.22));
  const x=Math.cos(turn), z=Math.sin(turn);
  const bass=.5+.5*Math.cos(beat-.55);
  const sway=Math.sin(beat/2-.4);
  const gap=(style===3 ? .399 : .35)+.031*bass+.17*pull+.31*open;
  const half=duetLane+(gap/2-duetLane)*close;
  const travel=(.094*sway+.033*Math.sin(beat/4))*close;
  const drift=.075*Math.sin(beat/4-.4)*close;
  const center=[stage[0]-travel*z+drift*x,stage[1],stage[2]+travel*x+drift*z];
  const hold=ease((close-.50)/.46);
  // Clear the shoulder before the wrist rises. Allow a full beat to reconnect.
  const embrace=1-accent(bar,2.55,13.86,1.44);
  const duet={close,hold,turn,beat,stride,footLift,open,pull,embrace,active};
  function dancer(sign) {
    const guest=sign>0;
    // The answering dancer follows by about an eighth of a beat.
    const answer=response+(1-2*response)*swap;
    const lead=guest ? answer : 1-answer;
    const phase=beat-(1-lead)*.76;
    const weight=Math.sin(phase/2-.25);
    const bounce=(.5+.5*Math.cos(phase-.5))*(.84+.16*lead);
    const hit=Math.sin(phase/2+.55);
    const first=accent(bar,5.82,10.08,1.45);
    const second=accent(bar,9.5,12.65,1.2);
    const lift=guest ? second+(first-second)*swap : first+(second-first)*swap;
    const groove={lead,phase,weight,bounce,hit,lift};
    const angle=turn+sign*(Math.PI/2-.86*open-.115*weight)-.16*close;
    const stagger=.069*close;
    const position=[center[0]+sign*(half*x+stagger*z),center[1],
      center[2]+sign*(half*z-stagger*x)];
    return {position,angle,actionTime:ms/1000,
      choreo:{beat,style,duet,groove,lean:.07,sideTravel:sign*travel}};
  }
  return {guest:dancer(1),companion:dancer(-1),close,open};
}

// Use each model's real shoulder and arm lengths. Leave a hand free for
// accents instead of locking both dancers into a two-handed frame.
export function poseDuet(B,items,people) {
  const dancers=people.filter(p=>p.choreo?.duet);
  if(dancers.length!==2) return;
  const lead=dancers.find(p=>p.id.startsWith('member-'));
  const follow=dancers.find(p=>p!==lead);
  if(!lead || !follow) return;
  const {hold,turn,beat,open,pull,active,embrace}=lead.choreo.duet;
  if(!active) return;
  const {Vector3,Quaternion}=B;
  const axis=new Vector3(Math.cos(turn),0,Math.sin(turn));
  const side=new Vector3(-axis.z,0,axis.x);
  const world=node=>node.computeWorldMatrix(true).getTranslation();
  const pair=[lead,follow].map((p,i)=>{
    const item=items.get(p.id);
    if(!item?.model || item.offstage) return;
    const sign=i===0 ? 1 : -1;
    const near=armJoints(item,p,sign), far=armJoints(item,p,-sign);
    if(![...near.slice(0,3),...far.slice(0,3)].every(node=>node?.rotationQuaternion)) return;
    return {near,far,sign,groove:p.choreo.groove};
  });
  if(!pair.every(Boolean)) return;
  // Blend targets before solving. Blending independently solved arms can
  // reverse the elbow when the two rotations cross a half turn.
  function guide(arm,point,direction,outside,forward,contact) {
    const rest=active<1 && arm.slice(0,3).map(node=>node.rotationQuaternion.clone());
    const pole=outside.scale(.42+.25*contact).subtract(forward.scale(1-.86*contact));
    pole.y=-.98;
    reach(B,arm,point,direction,outside,true,pole);
    const palm=arm[3] ?? {position:new Vector3(0,-1,0)};
    const along=world(arm[2]).subtract(world(arm[1])).normalize();
    aim(B,arm[2],palm,Vector3.Lerp(along,direction,.23+.55*contact).normalize());
    if(rest) rest.forEach((q,i)=>{
      arm[i].rotationQuaternion=Quaternion.Slerp(q,arm[i].rotationQuaternion,active);
    });
  }
  for(const {near,far,sign,groove} of pair){
    const guest=sign>0;
    const other=pair[guest?1:0];
    const forward=axis.scale(-sign);
    const {phase,lift,bounce,hit}=groove;
    const up=Vector3.Up();
    // Sweep past the outside of the shoulder, then reach above the head.
    // The elbow follows the wrist through the arc without crossing the face.
    const arc=lift*Math.PI;
    const outside=.084+.135*Math.sin(arc)+.04*Math.sin(phase/2);
    const height=-.31+.083*hit+.069*bounce+lift*(guest ? .45 : .63);
    const free=world(near[0]).add(side.scale(outside)).add(up.scale(height))
      .add(forward.scale(.162+.092*Math.sin(phase/2-.6)-.19*lift-.065*open));
    const palm=forward.scale(.4).add(up.scale(2*lift-.7)).add(side.scale(.38*Math.sin(phase/2))).normalize();

    const touch=hold*embrace;
    const hand=world(other.near[0]).add(forward.scale(guest ? .086 : .025));
    hand.y+=guest ? -.19 : .038;
    hand.addInPlace(side.scale(.13*(1-touch)));
    const weight=guest ? touch**1.4 : touch*(1.45-.45*touch);
    const direction=Vector3.Lerp(palm,forward.subtract(side.scale(.46)),weight).normalize();
    guide(near,Vector3.Lerp(free,hand,weight),direction,side,forward,weight);
    // The inside hand maintains the connection during the step out.
    const farHand=world(other.far[0]).add(forward.scale(.035-.18*pull));
    farHand.y+=guest ? -.16 : .025;
    const loose=world(far[0]).add(forward.scale(.145+.045*hit))
      .add(side.scale(.105*open)).add(up.scale(-.34+.09*Math.sin(beat/2)));
    const contact=hold*(1-open);
    guide(far,Vector3.Lerp(loose,farHand,contact),forward,side.scale(-1),forward,contact);
  }
}
