// Visual state only. Seat ownership, action deadlines and music time come from the room.
const tau = 2 * Math.PI;
const strideLength = 1.12;
const clamp = n => Math.max(0,Math.min(1,n));
const smooth = n => { const t=clamp(n); return t*t*(3-2*t); };
const wrap = n => n-Math.floor(n);
const damp = (from,to,dt,seconds) => dt ? to+(from-to)*Math.exp(-dt/seconds) : to;

function phaseFor(id) {
  let seed=0;
  for(const c of id) seed=(Math.imul(seed,31)+c.charCodeAt(0))>>>0;
  return wrap(seed*.61803398875)*tau;
}

export function motionFrame(state,p,time) {
  const [x,,z]=p.position;
  const dt=time-state.time;
  const distance=Math.hypot(x-state.x,z-state.z);
  const continuous=dt>0 && dt<.28 && distance<1.5;
  const elapsed=continuous ? dt : 0;
  const offset=state.offset ??= phaseFor(p.id);
  const goal=p.angle || 0;
  const delta=Math.atan2(Math.sin(goal-state.angle),Math.cos(goal-state.angle));
  const turning=continuous && p.toastLift==null && p.bow==null;
  const angle=turning ? state.angle+delta*(1-Math.exp(-dt/.085)) : goal;
  const travel=p.walking && continuous && state.walking ? distance : 0;
  // Timeline catch-up may cover many metres in a single tick. Never spin the legs to catch up.
  // Beibei's authored walk travels 37.4 cm per support half-cycle.
  const distancePerCycle=p.asset==='beibei' ? .748 : strideLength;
  const cycle=p.walkPhase ?? (p.backStep!=null ? 1-p.backStep :
    wrap((continuous && state.walking ? state.cycle : 0)+Math.min(travel/distancePerCycle,elapsed*1.85)));
  const gaze=damp(state.gaze,p.chatSide || 0,elapsed,.115);
  const voice=damp(state.voice,p.active ? 1 : 0,elapsed,.12);
  const sit=clamp(p.sitAmount ?? (p.seated ? 1 : 0));
  const clock=time+offset;
  const breath=Math.sin(clock*1.58+.27*Math.sin(clock*.53));
  const shift=.72*Math.sin(clock*.81)+.28*Math.sin(clock*1.39+offset);
  const nod=Math.sin(clock*4.4+.45*Math.sin(clock*1.7));
  const motion={elapsed,cycle,gaze,voice,offset,breath,shift,nod,sit,clock};
  Object.assign(state,{time,x,z,angle,cycle,gaze,voice,walking:p.walking});
  return {...p,angle,motion,...(p.sitAmount!=null && {sitAmount:sit})};
}

// Solve a two-link sagittal leg. During support the ankle retreats by the
// distance travelled. The opposite leg lifts and rolls through to heel strike.
export function walkingLeg(cycle,length) {
  const t=wrap(cycle), swing=t>.5;
  const u=swing ? 2*t-1 : 2*t;
  const half=strideLength/4;
  const z=swing ? half*(2*smooth(u)-1) : half*(1-2*u);
  const lift=swing ? .108*Math.sin(Math.PI*u)**2 : 0;
  const drop=.016+.049*Math.cos(t*tau)**2;
  const down=length-drop-lift;
  const knee=2*Math.acos(Math.min(1,Math.hypot(down,z)/length));
  const hip=-Math.atan2(z,down)-knee/2;
  return {hip,knee,ankle:-hip-knee,drop};
}

export const danceCycle = (beat,beats) => wrap(beat/(tau*beats));

// Superimpose a longer phrase on short authored loops. The shoulder leads,
// the forearm and wrist follow; all components are continuous across beats.
export function dancePhrase(beat,style,side) {
  const phrase=.5-.5*Math.cos(beat/8);
  const lead=beat/2+side*1.1+style*.47;
  const wave=(.5+.5*Math.sin(lead))*(.35+.65*phrase);
  return {
    lift:.18+.82*wave,
    reach:.27*Math.sin(lead-.6)+.22*phrase,
    bend:.21+.42*(.5+.5*Math.cos(lead-1.1)),
    wrist:.16*Math.sin(lead-1.5),
    twist:.14*Math.sin(beat/2-.35)+.09*Math.sin(beat/4),
    sway:.065*Math.sin(beat/2-.6)
  };
}

// Save only the last local pose, before glass IK and prop overrides. An
// interrupted blend starts from what was visible, never from a bind pose.
export class PoseMixer {
  constructor(B,model,entries,rig) {
    this.B=B;
    this.model=model;
    this.rig=rig;
    this.bones=new Map();
    this.channels=[];
    for(const skeleton of entries.skeletons ?? []) for(const bone of skeleton.bones) {
      const node=bone.getTransformNode();
      if(!node?.rotationQuaternion) continue;
      const name=bone.name.split(':').at(-1);
      this.bones.set(name,node);
      if(!name.includes('Finger') && !name.includes('Bip01 M')) this.track(node.rotationQuaternion,node,'rotationQuaternion');
    }
    this.hips=this.bones.get('Hips');
    if(this.hips) this.track(this.hips.position,this.hips,'position');
    this.shortRig=this.bones.has('LShin');
    // Full-body captured performances already contain weight shifts and arm sweeps.
    this.authoredDance=this.shortRig && entries.animationGroups?.some(g=>g.name==='performance' || g.name.endsWith(':performance'));
    const footNames=rig ? ['Bip01 L Foot','Bip01 R Foot'] :
      this.shortRig ? ['LFoot','RFoot'] : ['LeftFoot','RightFoot'];
    this.feet=footNames.map(name=>this.bones.get(name));
    // Rest ankle heights of the shipped rigs, including Beibei's boot heels.
    this.ankleHeight=rig ? .102 : this.shortRig ? .105 : .137;
    for(const key of ['idle','sit']) {
      const group=entries.animationGroups?.find(g=>g.name.split(':').at(-1)===key);
      for(const {target,animation} of group?.targetedAnimations ?? []) {
        const path=animation.targetProperty;
        if(path!=='rotationQuaternion' && path!=='position') continue;
        const channel=this.channels.find(c=>c.node===target && c.path===path);
        if(channel) channel[key]=animation.getKeys()[0].value;
      }
    }
  }
  track(value,node,path) {
    this.channels.push({node,path,previous:value.clone(),from:value.clone()});
  }
  rotate(name,x,y,z) {
    const q=this.bones.get(name)?.rotationQuaternion;
    if(q) q.multiplyInPlace(this.B.Quaternion.FromEulerAngles(x,y,z));
  }
  mix(channel,from,to,w) {
    const output=channel.node[channel.path];
    if(channel.path==='position') this.B.Vector3.LerpToRef(from,to,w,output);
    else this.B.Quaternion.SlerpToRef(from,to,w,output);
  }
  pose(p,time,surface=0) {
    const {elapsed,sit}=p.motion;
    const state=p.sitAmount!=null && sit>0 && sit<1 ? 'rise' : p.action ??
      (p.walking?'walk':p.seated?'sit':p.active?'talk':'idle');
    const reset=this.state==null || !elapsed || p.bow!=null || p.toastLift!=null || p.walkPhase!=null || p.backStep!=null;
    if(reset) this.duration=0;
    else if(state!==this.state) {
      this.start=time;
      this.duration=state==='rise' ? .13 : (p.seated || this.state==='sit') ? .36 : p.walking ? .16 : .26;
      for(const c of this.channels) c.from.copyFrom(c.previous);
      this.fromY=this.lastY;
    }
    this.state=state;
    if(!this.rig && this.hips) this.layer(p);
    const weight=this.duration ? smooth((time-this.start)/this.duration) : 1;
    for(const c of this.channels) {
      const value=c.node[c.path];
      if(weight<1) this.mix(c,c.from,value,weight);
      c.previous.copyFrom(value);
    }
    if(this.rig && weight<1) this.model.position.y=this.fromY+(this.model.position.y-this.fromY)*weight;
    // Only the visual model follows the support foot, never the room anchor.
    if((p.choreo || p.walking || p.box && p.crouch) && this.feet.every(Boolean) && !sit) {
      const height=node=>node.computeWorldMatrix(true).getTranslation().y;
      const support=Math.min(height(this.feet[0]),height(this.feet[1]))-p.position[1]-surface;
      const correction=Math.max(-.095,Math.min(.075,this.ankleHeight-support));
      this.model.position.y+=correction*weight;
    }
    this.lastY=this.model.position.y;
  }
  layer(p) {
    const {clock,shift,breath,voice,nod,cycle,sit}=p.motion;
    if(p.bow!=null || p.toastLift!=null || p.diceMotion || p.selectingSong) return;
    if(p.sitAmount!=null && !p.walking) {
      for(const c of this.channels) if(c.idle && c.sit) this.mix(c,c.idle,c.sit,sit);
    }
    const turn=this.shortRig ? 'Chest':'Spine2';
    const rise=4*sit*(1-sit);
    if(p.choreo) {
      const {beat,style,duet}=p.choreo;
      if(duet) {
        const {phase,weight,bounce,hit,lead}=p.choreo.groove;
        const roll=.10*weight+.035*Math.sin(phase-.65);
        const twist=.14*hit+.08*lead*Math.cos(phase/2);
        this.rotate('Spine',.10*bounce-.045,twist,roll);
        this.rotate(turn,.075*Math.sin(phase-.85),-.42*twist,-.55*roll+.055*hit);
        this.rotate('Head',-(this.shortRig ? .28 : .19)*duet.close+.068*Math.sin(phase-1.15),
          -.47*twist+.25*duet.open,.08*Math.sin(phase/2-1.1));
        for(const side of [1,-1]){
          const prefix=this.shortRig ? (side===1?'L':'R') : (side===1?'Left':'Right');
          const lift=Math.max(0,side*weight)**2;
          const step=side*duet.stride;
          const bend=(this.shortRig ? .18 : -.115)+.40*bounce+.19*lift+
            (step>0 ? .32*duet.footLift : 0);
          const spread=side*(.067+.095*duet.open+.046*lift)-p.choreo.sideTravel/.8;
          const hip=-bend*.5+.083*bounce-step;
          this.rotate(prefix+(this.shortRig?'Thigh':'UpLeg'),hip,0,spread);
          this.rotate(prefix+(this.shortRig?'Shin':'Leg'),bend,0,0);
          this.rotate(prefix+'Foot',-hip-bend,0,-spread);
          this.rotate(prefix+'Arm',-.18*duet.close,0,.08*side);
          this.rotate(prefix+(this.shortRig?'Forearm':'ForeArm'),-.20-.36*duet.close,0,0);
        }
        return;
      }
      if(this.authoredDance) return;
      const phrase=dancePhrase(beat,style,1);
      this.rotate('Spine',.055+.043*Math.sin(beat-.25),-.06*Math.sin(beat/2),-.035*Math.sin(beat/2));
      this.rotate(turn,.04*Math.sin(beat-.4),phrase.twist,phrase.sway);
      this.rotate('Head',.035*Math.sin(beat-.85),-phrase.twist*.54,-phrase.sway*.75);
      for(const side of [1,-1]) {
        const a=side===1 ? phrase : dancePhrase(beat,style,side);
        const prefix=side===1 ? 'L':'R';
        if(this.shortRig) {
          const open=.105+.06*Math.sin(beat/2+side);
          const roll=side*open-(p.choreo.sideTravel ?? 0)/.785;
          const pitch=(p.choreo.reach ?? 0)/.785;
          // Soften both knees on the downbeat. The unweighted leg folds
          // further, while the supporting ankle cancels the shin angle.
          const accent=Math.max(0,side*Math.sin(beat/2-.3));
          const bend=.16+.13*Math.sin(beat-.48)+.32*accent*accent;
          this.rotate(prefix+'Thigh',pitch-bend*.5,0,roll);
          this.rotate(prefix+'Shin',bend,0,0);
          const pitchOf=part=>this.bones.get(prefix+part).rotationQuaternion.toEulerAngles().x;
          this.rotate(prefix+'Foot',-pitchOf('Thigh')-pitchOf('Shin'),0,-roll);
          this.rotate(prefix+'Arm',-a.reach,side*.09,side*a.lift);
          this.rotate(prefix+'Forearm',-a.bend,0,side*.11);
          this.rotate(prefix+'Hand',a.wrist,0,-side*a.wrist);
        } else this.rotate((side===1?'Left':'Right')+'Hand',a.wrist,0,side*.08);
      }
      return;
    }
    if(p.walking) {
      if(p.walkPhase!=null || p.backStep!=null) return;
      const swing=Math.cos(tau*cycle);
      this.rotate(turn,0,.095*swing,.035*Math.sin(tau*cycle));
      this.rotate('Head',.025,-.065*swing,0);
      if(!this.shortRig) return;
      for(const side of [1,-1]) {
        const prefix=side===1?'L':'R';
        const leg=walkingLeg(cycle+(side===1?0:.5),.785);
        this.hips.position.y=.89-leg.drop;
        for(const [part,pitch] of [['Thigh',leg.hip],['Shin',leg.knee],['Foot',leg.ankle]])
          this.bones.get(prefix+part).rotationQuaternion.copyFrom(this.B.Quaternion.FromEulerAngles(pitch,0,0));
        this.rotate(prefix+'Forearm',-.2+.07*side*swing,0,0);
      }
      return;
    }
    this.rotate('Spine',.205*rise-.075*sit+.016*breath,.048*shift,.046*shift);
    this.rotate(turn,.013*breath+.022*voice*nod,.045*Math.sin(clock*.87),-.022*shift);
    this.rotate('Head',.015*breath+.055*voice*nod+.018*shift,.076*Math.sin(clock*.74),-.045*shift);
    if(this.shortRig && (!p.active || p.seated)) {
      for(const side of [1,-1]) {
        const prefix=side===1?'L':'R';
        // Iris and Coco start with lowered arms. Luna starts in an A pose.
        const relaxed=this.bones.get('LForearm')?.position.x<.1;
        const gesture=p.chatSide===side ? p.chatGesture || 0 : 0;
        if(!sit && !p.active){
          const bend=.11+.075*side*shift;
          this.rotate(prefix+'Thigh',-bend*.5,0,0);
          this.rotate(prefix+'Shin',bend,0,0);
          this.rotate(prefix+'Foot',-bend*.5,side*.09,0);
        }
        this.rotate(prefix+'Arm',-(relaxed ? .10 : .24)*sit-.08*rise+.034*breath,0,-side*((relaxed?-.035:.09)+(relaxed ? .035 : .23)*sit+.035*shift));
        this.rotate(prefix+'Forearm',-.17-(relaxed ? .27 : .48)*sit-.39*gesture+.05*side*shift,-side*.35*sit,-side*(relaxed ? .19 : .48)*sit);
        this.rotate(prefix+'Hand',.15*sit+.04*breath,0,side*.07);
      }
    }
  }
}

// Girl02 has connected soles. Girl03 has a bridge from each wrist to the skirt.
// Keep the repair local to this mesh revision. Positions are in metres.
// Geometry is shared by Babylon clones and is rebuilt on a fresh asset load.
const repaired = new WeakSet();
export function repairCostume(model,url) {
  for(const mesh of model.getChildMeshes()) {
    if(repaired.has(mesh.geometry)) continue;
    const shoes=url.endsWith('/Girl02.glb');
    const vertices=mesh.getTotalVertices(), indicesCount=mesh.getTotalIndices();
    if(shoes ? vertices!==37338 || indicesCount!==164988 : vertices!==41377 || indicesCount!==164979) continue;
    const names=mesh.skeleton?.bones.map(b=>b.name.split(':').at(-1));
    if(names?.[0]!=='Hips' || names[9]!=='LHand' || names[15]!=='RHand') continue;
    if(shoes && (names[6]!=='LFoot' || names[12]!=='RFoot')) continue;
    const positions=mesh.getVerticesData('position');
    const joints=mesh.getVerticesData('matricesIndices').slice();
    const weights=mesh.getVerticesData('matricesWeights').slice();
    const islands=new Int8Array(mesh.getTotalVertices());
    const blend=(k,a,b,t)=>{
      joints[k]=a; joints[k+1]=b;
      weights[k]=1-t; weights[k+1]=t;
      weights[k+2]=weights[k+3]=0;
    };
    for(let i=0;i<islands.length;i++) {
      const x=positions[i*3], y=positions[i*3+1], z=positions[i*3+2];
      if(shoes) {
        if(y<.16) {
          islands[i]=x>0 ? 1 : -1;
          const ankle=x>0 ? 6 : 12;
          blend(i*4,ankle,ankle-1,smooth((y-.074)/.086));
        }
        continue;
      }
      if(y<.62 || y>1.235) continue;
      const lateral=Math.abs(x);
      const wrist=y<1.025 && y>.752 && lateral>.162 &&
        z>Math.max(.006,.034-(y-.82)*.19)-Math.max(0,y-.94)*.4;
      const elbow=y>=1.025 && lateral>Math.max(.105,.137-(y-1.025)*.19);
      const arm=wrist || elbow;
      islands[i]=arm?1:-1;
      const right=x<0;
      if(arm) {
        const shoulder=right?13:7;
        if(y<.99) blend(i*4,shoulder+2,shoulder+1,smooth((y-.837)/.074));
        else blend(i*4,shoulder+1,shoulder,smooth((y-1.036)/.102));
      } else if(y<.9) {
        blend(i*4,0,right?10:4,smooth((.9-y)/.17));
      } else if(y<1.07) {
        blend(i*4,0,1,smooth((y-.9)/.17));
      } else {
        blend(i*4,1,2,smooth((y-1.07)/.14));
      }
    }
    const indices=mesh.getIndices();
    const kept=[];
    for(let i=0;i<indices.length;i+=3){
      const a=indices[i],b=indices[i+1],c=indices[i+2];
      if(islands[a]*islands[b]<0 || islands[b]*islands[c]<0 || islands[c]*islands[a]<0) continue;
      kept.push(a,b,c);
    }
    mesh.setVerticesData('matricesIndices',joints,false,4);
    mesh.setVerticesData('matricesWeights',weights,false,4);
    mesh.setIndices(kept);
    repaired.add(mesh.geometry);
  }
}
