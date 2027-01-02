// Resolve the near arm on either side of the sofa after the seated clip is sampled.
const world = node => node.computeWorldMatrix(true).getTranslation();

export function armJoints(item, person, side) {
  if (!item.model) {
    item.standin.parts['bend' + -side](false);
    return item.standin.parts['bend' + side](true);
  }
  item.toastArms ??= {};
  if (!item.toastArms[side]) {
    const short = side > 0 ? 'L' : 'R';
    const long = side > 0 ? 'Left' : 'Right';
    const names = item.rig
      ? ['UpperArm', 'Forearm', 'Hand', 'Finger2'].map(part => 'Bip01 ' + short + ' ' + part)
      : person.id === 'beibei'
        ? ['Arm', 'ForeArm', 'Hand', 'HandMiddle1'].map(part => long + part)
        : ['Arm', 'Forearm', 'Hand'].map(part => short + part);
    const nodes = item.model.getDescendants();
    const find = name => nodes.find(node => node.name === person.id + ':' + name);
    item.toastArms[side] = names.map(find);
    item.toastHead = find(item.rig ? 'Bip01 MBottomLip' : 'Head');
  }
  return item.toastArms[side];
}

function lips(B, item, person, forward) {
  if (!item.model) return B.Vector3.TransformCoordinates(
    new B.Vector3(0, -.008, .157), item.standin.parts.head.computeWorldMatrix(true));
  const point = world(item.toastHead);
  if (item.rig) return point;
  point.y += person.id === 'beibei' ? .008 : .025;
  return point.add(forward.scale(person.id === 'beibei' ? .093 : .115));
}

// Rotate in joint space so mirrored skeletons and the procedural avatar share the same solver.
export function aim(B, joint, tip, direction) {
  const { Vector3, Matrix, Quaternion } = B;
  const target = Vector3.TransformNormal(direction, Matrix.Invert(joint.computeWorldMatrix(true))).normalize();
  const rest = tip.position.clone().normalize();
  const axis = Vector3.Cross(rest, target);
  if (axis.lengthSquared() < 1e-10) return;
  const angle = Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(rest, target))));
  joint.rotationQuaternion ??= Quaternion.FromEulerVector(joint.rotation);
  joint.rotationQuaternion = joint.rotationQuaternion.multiply(Quaternion.RotationAxis(axis.normalize(), angle));
}

export function reach(B, [shoulder, elbow, wrist, fingers], grip, forward, outside, model, elbowPole) {
  const { Vector3 } = B;
  const palm = forward.subtract(outside.scale(.4)).normalize();
  const start = world(shoulder);
  const upper = Vector3.Distance(start, world(elbow));
  const lower = Vector3.Distance(world(elbow), world(wrist));
  const delta = grip.subtract(start).subtract(palm.scale(fingers ? .065 : model ? .023 : 0));
  const length = upper + lower;
  const target = Math.max(.001, delta.length());
  // Keep a small bend as a dancing hand nears full extension.
  const distance = elbowPole && target > length-.045
    ? length - .045 * Math.exp(-(target - length + .045) / .045)
    : Math.min(length, target);
  const axis = delta.normalize();
  // Intersect both bone lengths, keeping the elbow below and outside the wrist.
  const along = (distance ** 2 + upper ** 2 - lower ** 2) / (2 * distance);
  const drop = Math.sqrt(Math.max(0, upper ** 2 - along ** 2));
  const pole = elbowPole ?? outside.scale(.32);
  if (!elbowPole) pole.y = -1;
  const bend = pole.subtract(axis.scale(Vector3.Dot(pole, axis))).normalize();
  const arm = axis.scale(along).add(bend.scale(drop));
  aim(B, shoulder, elbow, arm);
  aim(B, elbow, wrist, axis.scale(distance).subtract(arm));
  if (fingers) aim(B, wrist, fingers, palm);
}

function pose(B, item, person, glass) {
  const { Vector3, Quaternion } = B;
  const { angle, toastLift:lift, toastClink:clink, toastSip:sip } = person;
  const forward = new Vector3(-Math.sin(angle), 0, Math.cos(angle));
  const lateral = new Vector3(Math.cos(angle), 0, Math.sin(angle));
  const contact = Vector3.FromArray(person.toastRim);
  const inward = Vector3.FromArray(person.toastInward);
  const side = Vector3.Dot(inward, lateral) > 0 ? 1 : -1;
  const outside = lateral.scale(side);
  const arm = armJoints(item, person, side);
  if (!arm?.[0] || !arm[1] || !arm[2] || (item.model && !item.toastHead)) return false;
  const mouth = lips(B, item, person, forward);
  const rest = Vector3.FromArray(person.position).add(forward.scale(.33)).add(outside.scale(.09));
  rest.y = world(arm[0]).y - .12;
  const raised = contact.subtract(inward.scale(.126)).subtract(forward.scale(.076));
  raised.y -= .048;
  const rim = Vector3.Lerp(Vector3.Lerp(rest, raised, lift), contact, clink);
  // Tilt about the near lip of the goblet, keeping that edge at the mouth.
  const tilt = .86 * sip;
  const drinking = forward.add(inward.scale(.56)).normalize();
  const drink = mouth.add(drinking.scale(.043 * Math.cos(tilt)));
  drink.y += .043 * Math.sin(tilt);
  const up = Vector3.Up();
  const rotation = Quaternion.RotationAxis(Vector3.Cross(up, inward), .14 * clink)
    .multiply(Quaternion.RotationAxis(Vector3.Cross(up, drinking), -tilt));
  glass.rotationQuaternion = rotation;
  const handle = new Vector3(0, .147, 0);
  handle.rotateByQuaternionToRef(rotation, handle);
  const grip = Vector3.Lerp(rim, drink, sip).subtract(handle);
  glass.position.copyFrom(grip);
  reach(B, arm, grip, forward, outside, item.model);
  item.rig?.holdGlass(side > 0);
  return true;
}

export function poseToast(B, items, people, glasses) {
  const pair = people.filter(person => person.toastLift != null);
  if (pair.length !== 2) return false;
  return pair.every(person => {
    const item = items.get(person.id);
    // A container can finish loading before its first skin shader is ready.
    if (item?.model && !item.toastReady) {
      const skins = item.model.getChildMeshes().filter(mesh => mesh.skeleton);
      item.toastReady = skins.length > 0 && skins.every(mesh => mesh.isReady());
      if (!item.toastReady) return false;
    }
    const glass = glasses[person.id.startsWith('member-') ? 1 : 0];
    return item && !item.offstage && (item.model || item.standin.root.isEnabled()) && pose(B, item, person, glass);
  });
}
