import { pathLength, samplePath } from '../src/journey.js';
import { armJoints, reach } from './toast-motion.js';

const clamp = t => Math.min(1, Math.max(0,t));
const smooth = t => { const v=clamp(t); return v*v*(3-2*v); };
const mix = (a,b,t) => a.map((n,i) => n+(b[i]-n)*t);
const raised = ([x,y,z],height) => [x,y+height,z];
const turnTo = (a,b,t) => a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*smooth(t);
const facing = (from,to) => Math.atan2(from[0]-to[0], to[2]-from[2]);

function travel(route, progress) {
  const length = pathLength(route);
  const d = length * (progress < .84 ? progress : .92 - (1-progress)**2/.32) / .92;
  const point = delta => samplePath(route, Math.max(0, d + delta)).position;
  return {position:point(0), pathAngle:facing(point(-.52),point(.52))};
}

export function serveTable(frame, layout, guest, { approach, after, greeting }, waiter) {
  const { entrance, threshold, hall } = layout;
  const [x, , z] = frame.tray;
  const mark = [x + (hall ? .77 : .865), 0, z];
  const route = [entrance, threshold, hall ? [0, 0, 13.22] : [2.7, 0, -1.45], mark];
  // Brake into the last half-step and accelerate only after the farewell turn.
  const progress = clamp(after >= 3350 ? (8300 - after) / 4950 : approach / 5800);
  const { position, pathAngle } = travel(route, progress);
  const faceTable = Math.PI / 2;
  const faceGuest = facing(mark,guest);
  const angle = after >= 2600 ? turnTo(faceGuest,pathAngle + Math.PI,(after-2600)/750)
    : after >= 0 ? turnTo(faceTable,faceGuest,(after-350)/660)
    : turnTo(pathAngle,faceTable,(approach-5150)/780);
  const lower = smooth((approach-5920)/1280);
  const lean = lower * (1-smooth((after-140)/720));
  const bow = .70*lean + .19*smooth((after-950)/480)*(1-smooth((after-1590)/640));
  const grip = 1-smooth((after-110)/600);
  const walking = approach < 5800 || after >= 3350;
  frame.people.push(waiter({position, angle, walking, bow, crouch:lean, carrying:grip > 0, grip, active:greeting}));
  frame.target = raised(position, 1.23 - .18*lean);
  frame.door = 1;
  if (after < 0) {
    const hand = [position[0] - .43*Math.sin(angle), 1.08, position[2] + .43*Math.cos(angle)];
    frame.tray = mix(hand, frame.tray, lower);
    frame.tray[1] += .048*Math.sin(Math.PI*lower);
    frame.trayAngle = angle;
  } else frame.trayAngle = faceTable;
}

// The guest can be wearing this same suit. Tint only the attendant's jacket vertices.
function dressWaiter(B, item, group) {
  for (const mesh of item.model.getChildMeshes()) {
    if (!mesh.skeleton) continue;
    // In portrait the extended arms can be visible beyond the suit's bind-pose bounds.
    mesh.alwaysSelectAsActiveMesh = true;
    if (!mesh.material?.name?.endsWith('_body')) continue;
    const joints = mesh.getVerticesData('matricesIndices');
    if (!joints) continue;
    const xyz = mesh.getVerticesData('position');
    const colors = new Float32Array(joints.length).fill(1);
    for (let i=0; i<joints.length; i+=4) {
      const v = i*3/4;
      if (Math.abs(xyz[v]) < .09 && xyz[v+1] > .62) continue; // White collar
      const bone = mesh.skeleton.bones[joints[i]]?.name;
      if (/Spine|Clavicle|UpperArm|Forearm/.test(bone)) colors.set([2.2,.42,.59],i);
    }
    mesh.makeGeometryUnique();
    mesh.setVerticesData('color',colors);
  }
  const chest = item.rig.nodes.get('Bip01 Spine2')?.node;
  if (!chest) return true;
  const uniform = group('waiter-uniform', g => {
    const white = '#fff5e6', satin = '#18131c', gold = '#dca759';
    for (const s of [-1,1]) {
      g.triangle([0,-.062,.168],[s*.094,.17,.135],[0,.176,.146],white);
      g.triangle([0,-.086,.171],[s*.126,.158,.114],[s*.082,.168,.123],satin);
      g.triangle([0,-.086,.172],[s*.126,.158,.115],[s*.12,.156,.116],gold);
      g.triangle([s*.099,.193,.105],[s*.05,.108,.154],[0,.171,.147],white);
      g.orb(s*.046,.148,.158,.049,.038,.022,satin);
    }
    g.orb(0,.148,.168,.024,.026,.019,'#33212b');
    for (const y of [.087,.04,-.007]) g.orb(0,y,.161-.17*y,.008,.008,.007,satin);
    g.roundedBox(.126,.028,.126,.09,.031,.009,.004,gold,.32);
    g.box(.126,.028,.132,.052,.006,.006,satin,.32);
    g.triangle([-.16,.04,.123],[-.115,.069,.132],[-.084,.041,.146],white);
  });
  uniform.parent = chest;
  // Rocketbox's chest uses centimetres with local X up and Y forward.
  uniform.scaling.setAll(100);
  uniform.rotationQuaternion = new B.Quaternion(-.5,-.5,-.5,.5);
  return uniform;
}

export function prepareUniform(B, item, group) {
  if (item?.rig && !item.uniform) item.uniform = dressWaiter(B, item, group);
}

export function poseWaiter(B, item, person, frame, group) {
  if (!item.model) return;
  prepareUniform(B, item, group);
  if (!person.grip) return;
  const { Vector3 } = B;
  const box = person.box;
  const angle = box ? person.angle : frame.trayAngle ?? 0;
  const forward = new Vector3(-Math.sin(angle),0,Math.cos(angle));
  const lateral = new Vector3(Math.cos(angle),0,Math.sin(angle));
  for (const side of [-1,1]) {
    const arm = armJoints(item, person, side);
    if (!arm?.[2]) continue;
    const outside = lateral.scale(side);
    const handle = Vector3.FromArray(box ? box.hands[side] :
      offset(frame.tray, angle, side*.306, .035*person.crouch, -.19));
    const rest = arm[2].computeWorldMatrix(true).getTranslation();
    const grip = Vector3.Lerp(rest,handle,person.grip);
    // Let the elbow fold behind the wrist as the opener goes back to the hip.
    const pole = box && side>0 ? outside.scale(.45).subtract(forward.scale(box.hold)) : null;
    if (pole) pole.y = -1;
    reach(B,arm,grip,forward,outside,item.model,pole);
    item.rig?.curlFingers(side>0,(.34+.56*(box?.hold ?? 0))*person.grip);
  }
}

function offset([x,y,z], angle, across, up, forward) {
  const c=Math.cos(angle), s=Math.sin(angle);
  return [x+c*across-s*forward,y+up,z+s*across+c*forward];
}

function beerStop(layout, slot, extra = 0) {
  const { entrance, threshold, hall } = layout;
  const [guestX,guestZ] = layout.seats[slot-1].guest;
  if (hall) {
    const side = Math.sign(guestX), z = guestZ+.20;
    // Set the case down beside the table, clear of the return path. Pivot to serve.
    const mark = [side*2.12,0,z-.5*extra];
    return {floor:[mark[0],0,mark[2]-.56], table:[side*2.84,.799,z-.105*extra],
      route:[entrance,threshold,[side*1.49,0,13.52],[side*1.65,0,mark[2]+.64],mark]};
  }
  // One long table in the fallback lounge. Leave a separate space on the carpet per seat.
  const x = (Math.floor((slot-1)/2)-2)*.71, rear = slot%2 === 0;
  const z = rear ? 2.12 : -.92;
  const mark = [x+.22,0,z+(rear?1:-1)*.41*extra];
  return {floor:[x-.22,.1005,mark[2]],table:[x+.09*extra,.813,rear ? 1.49 : -.29],
    route:[entrance,threshold,[2.65,0,-1.45],...(rear ? [[2.55,0,z]] : []),mark]};
}

// Follow the same moving flap edges as the meshes, then withdraw both hands.
function boxHandle(box, side) {
  const {outer, inner, lift, change} = box;
  const support = [side*.222,.082,-.066];
  const wide = [side*(.219-.158*Math.cos(outer)),.256+.158*Math.sin(outer),-.052];
  const end = [side*.068,.249+.106*Math.sin(inner),side*(.153-.106*Math.cos(inner))];
  const overRim = mix(support,[side*.237,.29,-.06],smooth(lift*1.8));
  const grip = mix(mix(overRim,wide,smooth((lift-.44)/.56)),end,change);
  grip[1] += .024*Math.sin(Math.PI*lift)+.094*Math.sin(Math.PI*change);
  return grip;
}

// The moving bottle replaces column 2, row 0 in the carton. All targets are in
// world space, so reconnecting mid-service needs no previous hand or mesh state.
function serveBottle(box, mark, angle, table, ms) {
  const {position,scale} = box;
  const local = ([x,y,z]) => offset(position,box.angle,x*scale,y*scale,z*scale);
  const take = smooth(ms/600);
  const lift = smooth((ms-600)/1250);
  const reachCap = smooth((ms-1700)/600);
  const pry = smooth((ms-2400)/320);
  const remove = smooth((ms-2720)/400);
  const stow = smooth((ms-3120)/600);
  const setDown = smooth((ms-3200)/1000);
  const release = smooth((ms-4200)/490);
  const packed = local([-.0355,.0105,-.1095]);
  const chest = offset(mark,angle,-.065,1.065,.405);
  const bottom = mix(mix(packed,chest,smooth((lift-.27)/.73)),table,setDown);
  bottom[1] = (packed[1]+(chest[1]-packed[1])*lift)*(1-setDown)+table[1]*setDown;
  bottom[1] += .085*Math.sin(Math.PI*setDown);
  const cap = raised(bottom,.223*scale);
  const opener = mix(offset(mark,angle,.29,.93,.20),cap,reachCap);
  opener[1] += .08*Math.sin(Math.PI*reachCap);
  const raisedCap = offset(opener,angle,.19*remove,.10*remove,-.06*remove);
  const lever = mix(raisedCap,offset(mark,angle,.245,.96,.245),stow);
  const tilt = .78*pry*(1-stow);
  box.bottle = {position:ms>=4200 ? table : bottom, cap:ms<2720};
  box.hold = take*(1-release);
  if (ms>=1650 && ms<3720) box.opener = {position:lever, angle, tilt, cap:ms>=2720};
  box.hands = {};
  for (const side of [-1,1]) {
    const flap = local(boxHandle(box,side));
    const handle = side<0
      ? offset(bottom,angle,-.018,.151*scale,-.012)
      : offset(lever,angle,.077*Math.cos(tilt),.077*Math.sin(tilt),-.018);
    const rest = offset(mark,angle,side*.30,.97,.275);
    const hand = mix(flap,side<0 ? handle : mix(local([.28,.40,-.22]),handle,lift),take);
    hand[1] += .12*Math.sin(Math.PI*take);
    box.hands[side] = side<0 ? mix(hand,rest,release) : hand;
  }
}

export function deliverBeer(frame, layout, orders, now, focusSlot, waiter, fromSeat, ready = true) {
  frame.beerCases = [];
  for (const order of orders) {
    const {slot, startsAt, placedAt, openedAt, endsAt} = order;
    if (now < startsAt) {
      if (ready && slot === focusSlot && startsAt-now<=650) {
        frame.eye = fromSeat;
        frame.deliveryView = true;
        frame.target = raised(layout.entrance,1.22);
        frame.cameraSegment += '/delivery/'+slot;
      }
      break;
    }
    if (order.returnAt != null && now >= endsAt) continue;
    const {route,floor,table} = beerStop(layout,slot,order.extra);
    const mark = route.at(-1), face = facing(mark,floor), tableAngle = facing(mark,table);
    const scale = layout.hall ? 1 : .78;
    const recall = order.returnAt != null && now >= order.returnAt;
    const elapsed = recall ? now-order.returnAt : 0;
    const time = recall ? order.returnAt-Math.max(0,elapsed-850) : now;
    const placed = time >= placedAt, after = time-placedAt;
    if (!ready && !placed) continue;
    // Old snapshots have no servedAt. Keep their original departure deadline.
    const servedAt = order.servedAt ?? openedAt + Math.min(4200,(endsAt-openedAt)*.5);
    const served = time >= servedAt;
    const box = {slot, key:order.extra ? slot+"-"+order.extra : slot, position:floor, angle:face, scale,
      outer:2.93*smooth((after-620)/890), inner:2.85*smooth((after-2020)/(openedAt-placedAt-2020)),
      lift:smooth((after-110)/510), change:smooth((after-1510)/510),
      bottle:served ? {position:table,cap:false} : null};
    frame.beerCases.push(box);
    if (!ready || now >= endsAt) {
      if (time<openedAt) box.outer = box.inner = 0;
      continue;
    }

    const arrive = placedAt-1400, leave = servedAt+1650;
    const progress = clamp(time < leave ? (time-startsAt)/(arrive-startsAt) : (endsAt-time)/(endsAt-leave));
    const {position,pathAngle} = travel(route,progress);
    const inbound = turnTo(pathAngle,face,(time-arrive+570)/660);
    const ms = time<openedAt ? time-openedAt : served ? 4200+time-servedAt : 4200*(time-openedAt)/(servedAt-openedAt);
    const angle = recall ? turnTo(inbound,pathAngle+Math.PI,(elapsed-260)/590)
      : time < leave-760 ? turnTo(inbound,tableAngle,(ms-950)/1050)
      : turnTo(tableAngle,pathAngle+Math.PI,(time-leave+760)/760);
    const lower = smooth((time-arrive-100)/1300)*(1-smooth(elapsed/320));
    if (!placed) {
      const center = offset(position,angle,0,.996,.395);
      box.position = mix(center,floor,lower);
      box.position[1] += .071*Math.sin(Math.PI*lower);
      box.angle = angle;
    }
    serveBottle(box,mark,angle,table,ms);
    // Lift the neck clear of the partition before fully straightening the knees.
    const squat = lower*(1-smooth((ms-675)/1175));
    const open = smooth((after-120)/480);
    const lean = smooth((ms-3200)/1000)*(1-smooth((ms-4280)/660));
    const grip = 1-smooth((ms-4430)/510);
    const crouch = squat*(2.66-.23*open+.12*box.hold)+.80*lean;
    const bow = squat*(1.27-.15*open)+.66*lean;
    frame.people.push(waiter({position,angle,grip,crouch,bow,box,carrying:!placed,
      walking:recall ? elapsed>=850 && time<arrive : time<arrive || time>=leave}));
    frame.door = 1;
    if (!recall && slot === focusSlot) {
      const close = smooth((now-arrive+1200)/2100)*(1-smooth((now-servedAt-750)/1200));
      const side = Math.sign(table[0]);
      const rise = smooth((ms-590)/1320);
      const detail = smooth((ms-1470)/700)*(1-smooth((ms-3100)/1150));
      const place = smooth((ms-3100)/1150);
      const eye = layout.hall ? [side*(1.27+.78*rise+.94*detail+.65*place),1.21+.24*rise+.08*detail,
        mark[2]-1.53+.48*rise+.68*detail] : fromSeat;
      const aim = mix(raised(floor,.36),raised(box.bottle.position,.19),rise);
      frame.eye = mix(fromSeat,eye,close);
      frame.eye[1] += .48*Math.sin(Math.PI*close);
      frame.deliveryView = true;
      frame.target = mix(raised(position,1.22),aim,close*(1-.23*place));
      frame.cameraSegment += '/delivery/'+slot;
    }
  }
}
