import { createNightStreet } from './night-street.js';
import { createArrivalDecor, stairEnclosure } from './arrival-decor.js';
import { poseDuet } from './duet-motion.js';
import { poseDress } from './beibei-dance.js';
import { poseWaiter, prepareUniform } from './table-service.js';
import { caseDisplay } from './beer-case.js';
import { poseToast } from './toast-motion.js';
import { defaultLayout } from '../src/scene-layout.js';
import { roomSurfaceOffset } from '../src/world.js';
import { Geometry } from '../src/geometry.js';
import { geometryMeshes } from '../src/babylon-world.js';
import { introductions } from '../src/lounge-program.js';

export function createProps(renderer, layout = defaultLayout) {
  const { B, scene, material } = renderer;
  function group(id, build) {
    const root = new B.TransformNode(id, scene),
      g = new Geometry();
    build(g);
    for (const mesh of geometryMeshes(B, scene, g.data, material, id)) {
      mesh.unfreezeWorldMatrix();
      mesh.parent = root;
    }
    return root;
  }
  let street, arrivalDecor, stairHall;
  const tray = group('welcome-tray', (g) => {
    g.roundedBox(0, .021, 0, .68, .04, .43, .018, '#b78b54');
    g.roundedBox(0, .041, 0, .665, .014, .417, .006, '#35212b');
    for (const side of [-1,1]) {
      g.roundedBox(side*.319,.064,-.136,.021,.023,.133,.009,'#be9254');
      for (const z of [-.191,-.081]) g.box(side*.319,.044,z,.018,.05,.018,'#be9254');
    }
    g.cylinder(0, .064, .012, .20, .03, '#ebdcbc', 28);
    for (let i = 0; i < 12; i++) {
      const a = i*Math.PI/6;
      const x = Math.cos(a)*.156, z = .012 + Math.sin(a)*.143;
      g.orb(x, .105, z, .043, .042, .043, ['#c94750','#edab45','#95b94d'][i%3]);
    }
    for (let i=0; i<15; i++) {
      const r = .08 - i*.005;
      g.orb(r*Math.sin(i*2.4), .113+i*.005, .012 + r*Math.cos(i*2.4), .03,.03,.03,'#713453');
    }
  });
  const showCases = caseDisplay(B, scene, group);
  // Lightweight table props are created only on first use in this scene.
  const partyProps = {};
  function partyProp(type) {
    if (type === 'table') return group('party-tray', g => {
      g.cylinder(0, -0.024, 0, 0.31, 0.04, '#b98b54', 36);
      g.cylinder(0, -0.004, 0, 0.295, 0.008, '#205148', 36);
      g.cylinder(0, -0.6, 0, 0.036, 1.12, '#856441', 16);
    });
    if (type === 'bottle') {
      const bottle = group('spin-bottle', (g) => {
        g.cylinder(0, 0, 0, 0.063, 0.24, '#25836d', 20);
        g.cylinder(0, 0.16, 0, 0.032, 0.13, '#25836d', 18);
        g.cylinder(0, 0.23, 0, 0.036, 0.025, '#ffd88b', 18);
        g.cylinder(0, 0, 0, 0.065, 0.1, '#f9dfad', 20);
      });
      bottle.rotation.x = Math.PI / 2;
      return bottle;
    }
    if (type === 'crown')
      return group('king-crown', (g) => {
        g.cylinder(0, 0, 0, 0.14, 0.05, '#edac45', 18);
        for (let i = 0; i < 8; i++) {
          const x = 0.115 * Math.cos((i * Math.PI) / 4),
            z = 0.115 * Math.sin((i * Math.PI) / 4);
          g.box(x, 0.055, z, 0.04, 0.095, 0.04, '#ffce63');
          g.box(x, 0.11, z, 0.026, 0.026, 0.026, '#db425d');
        }
      });
    return group(type, (g) => {
      const color = type === 'closed' ? '#e9ae63' : '#f9d491';
      g.roundedBox(0, 0, 0, 0.145, 0.137, 0.085, 0.025, color);
      for (let i = 0; i < 4; i++) {
        const h = type === 'closed' ? 0.052 : 0.115 - 0.012 * Math.abs(i - 1);
        g.roundedBox((i - 1.5) * 0.035, 0.057 + h / 2, 0, 0.032, h, 0.041, 0.011, color);
      }
      g.roundedBox(0.081, 0, 0, 0.04, 0.092, 0.056, 0.016, color);
    });
  }
  function updatePartyProp(prop) {
    for (const node of Object.values(partyProps)) node.setEnabled(false);
    if (!prop) return;
    const hands = prop.type === 'hands';
    if (hands && !prop.revealed) return;
    for (const side of hands ? [-1, 1] : [0]) {
      const type = hands
        ? prop.value === 10 || (prop.value === 5 && side === 1)
          ? 'open'
          : 'closed'
        : prop.type;
      const key = type + side;
      const node = (partyProps[key] ??= partyProp(type));
      node.setEnabled(true);
      node.position.set(...prop.position);
      node.rotation.y = prop.angle;
      if (hands) {
        node.position.x += side * 0.16 * Math.cos(prop.angle);
        node.position.z -= side * 0.16 * Math.sin(prop.angle);
        node.scaling.x = -side;
      }
    }
  }

  let glasses;
  function createGlass(id) {
    const root = new B.TransformNode(id, scene);
    function lathe(name, profile, color, alpha = 1) {
      const shape = profile.map(([radius, height]) => new B.Vector3(radius, height, 0));
      const mesh = B.MeshBuilder.CreateLathe(name, { shape, tessellation:32, sideOrientation:B.Mesh.DOUBLESIDE }, scene);
      const finish = new B.StandardMaterial(name, scene);
      const tint = B.Color3.FromHexString(color);
      finish.diffuseColor = tint.scale(.18);
      finish.emissiveColor = tint.scale(.45);
      finish.specularColor = new B.Color3(.08, .075, .07);
      finish.specularPower = 84;
      finish.alpha = alpha;
      mesh.material = finish;
      mesh.parent = root;
      mesh.isPickable = false;
    }
    lathe('goblet-stem', [[0,-.065],[.041,-.065],[.041,-.061],[.012,-.054],[.006,-.046],
      [.006,.038],[.015,.049],[0,.05]], '#fce5ad');
    lathe('goblet-bowl', [[0,.041],[.023,.046],[.04,.059],[.05,.081],[.051,.1],[.043,.146]], '#ffe8cd', .18);
    lathe('goblet-rim', [[.043,.144],[.044,.147],[.041,.148],[.041,.145]], '#ffdf96');
    lathe('goblet-wine', [[0,.045],[.022,.05],[.037,.062],[.047,.082],[.048,.102],[0,.102]], '#922039');
    return root;
  }

  const cup = group('dice-cup', (g) => {
    g.cylinder(0, 0.09, 0, 0.09, 0.18, '#70434e', 12);
    g.cylinder(0, 0.015, 0, 0.1, 0.025, '#c2a170', 12);
  });
  const terminal = B.MeshBuilder.CreatePlane('song-console-screen',
    { width: 0.85, height: 0.44, sideOrientation: B.Mesh.DOUBLESIDE }, scene);
  const [screenX, screenY, screenZ] = layout.consoleScreen;
  terminal.position.set(screenX, screenY, screenZ + 0.053);
  terminal.isPickable = false;
  const hallFurniture = layout.hall && group('hall-furniture', g => {
    g.roundedBox(screenX, .5, screenZ, .74, 1, .46, .055, '#38303a');
    g.box(screenX, 1, screenZ, .94, .08, .59, '#ad8b64');
    g.box(screenX, 1.12, screenZ - .065, .15, .27, .12, '#252734');
    g.roundedBox(screenX, screenY, screenZ, .93, .52, .1, .035, '#252734');
    const [x, y, z] = layout.tray;
    g.roundedBox(x, .38, z, .86, .76, .54, .06, '#44333c');
    g.roundedBox(x, y - .044, z, 1.16, .085, .74, .04, '#b99166');
  });
  const songMenu = new B.DynamicTexture('song-console-menu', { width: 512, height: 256 }, scene, false);
  const menuSurface = new B.StandardMaterial('song-console-display', scene);
  menuSurface.emissiveTexture = songMenu;
  menuSurface.disableLighting = true;
  terminal.material = menuSurface;
  let selectedTitle;
  function drawSongMenu(selection) {
    const title = selection?.title || '';
    if (selectedTitle === title) return;
    selectedTitle = title;
    const ctx = songMenu.getContext();
    ctx.fillStyle = '#183238';
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#f4deb1';
    ctx.font = 'bold 58px sans-serif';
    ctx.fillText('点歌台', 32, 82);
    ctx.fillStyle = '#365658';
    ctx.fillRect(26, 111, 460, 108);
    ctx.fillStyle = '#ffefd4';
    ctx.font = '500 40px sans-serif';
    ctx.fillText(title || '选择曲目', 44, 180, 424);
    songMenu.update();
  }
  const display = B.MeshBuilder.CreatePlane(
    'lounge-led',
    { width: 4.41, height: 1.86, sideOrientation: B.Mesh.DOUBLESIDE },
    scene
  );
  display.position.set(0, 2.5, -3.5);
  const panel = new B.DynamicTexture('lounge-program', { width: 768, height: 320 }, scene, false);
  const surface = new B.StandardMaterial('lounge-display', scene);
  surface.emissiveTexture = panel;
  surface.disableLighting = true;
  display.material = surface;
  display.isPickable = false;
  const screen = panel.getContext();
  let screenKey = '';
  function drawScreen(dance) {
    const stamp = dance ? dance.id + '-' + Math.floor(dance.beat * 2) : 'idle';
    if (screenKey === stamp) return;
    screenKey = stamp;
    const palette = dance?.palette ?? ['#30262f', '#947767'];
    const gradient = screen.createLinearGradient(0, 320, 768, 0);
    gradient.addColorStop(0, palette[0]);
    gradient.addColorStop(0.58, palette[0]);
    gradient.addColorStop(1, palette[1]);
    screen.fillStyle = gradient;
    screen.fillRect(0, 0, 768, 320);
    screen.strokeStyle = palette[1];
    screen.globalAlpha = 0.65;
    const wave = dance ? dance.beat / 6 : 0;
    for (let i = 0; i < 18; i++) {
      screen.beginPath();
      screen.moveTo(-10, 300 + i * 5);
      screen.bezierCurveTo(220, 240 + i * 7, 300, 100 + Math.sin(wave) * 23 + i * 8, 800, 50 + i * 10);
      screen.stroke();
    }
    screen.globalAlpha = 1;
    screen.fillStyle = '#e7d9c7';
    screen.textAlign = 'left';
    screen.font = '500 18px sans-serif';
    screen.fillText(dance ? '今 夜 有 约  /  LIVE' : '今 夜 有 约', 44, 56);
    screen.font = 'italic 60px Georgia,serif';
    screen.fillText(dance ? dance.title : 'Private Lounge', 40, 153, 680);
    screen.font = '400 22px sans-serif';
    if (dance)
      screen.fillText([introductions[dance.id].name, dance.artist].filter(Boolean).join('  /  '), 45, 203, 680);
    panel.update();
  }
  const key = new B.PointLight('taxi-key', new B.Vector3(0, 0.2, 20.4), scene);
  key.diffuse = B.Color3.FromHexString('#ffddae');
  key.intensity = 9;
  key.range = 9;
  const stageLight = new B.SpotLight(
    'stage-spot',
    new B.Vector3(layout.stage[0] - 0.8, layout.stage[1] + 3.65, layout.stage[2] + 1.45),
    new B.Vector3(0.3, -1, -0.43),
    1.4,
    2,
    scene
  );
  stageLight.range = 8;
  return (frame, resolvedLayout = layout) => {
    if (resolvedLayout !== layout) {
      // A hall import may fail after the taxi is already on screen.
      layout = resolvedLayout;
      const [x,y,z] = layout.consoleScreen;
      terminal.position.set(x,y,z+.053);
      stageLight.position.set(layout.stage[0]-.8, layout.stage[1]+3.65, layout.stage[2]+1.45);
    }
    const outside = !frame.hall && (!!frame.taxi || frame.journey === 'arrival');
    const showStairs = outside || (!frame.hall && frame.door > 0);
    if (showStairs && !stairHall) stairHall = group('stair-hall', stairEnclosure);
    stairHall?.setEnabled(showStairs);
    if (outside && !arrivalDecor) arrivalDecor = createArrivalDecor(renderer, group);
    arrivalDecor?.(outside, frame);
    if (hallFurniture) hallFurniture.setEnabled(frame.hall);
    terminal.setEnabled(layout.hall ? frame.hall : frame.journey === 'seated' || frame.journey === 'arrival');
    if (terminal.isEnabled()) drawSongMenu(frame.songSelection);
    display.setEnabled(!frame.hall && frame.journey === 'seated');
    if (display.isEnabled()) drawScreen(frame.dance);
    const cab = frame.taxi ?? frame.parkedTaxi;
    if (cab && !street) street = createNightStreet(renderer, group);
    street?.(cab);
    key.setEnabled(!!cab);
    if (cab) key.position.x = cab.x + 1.8;
    const attendant = renderer.people.get('waiter');
    if (attendant?.offstage) prepareUniform(B, attendant, group);
    showCases(frame.beerCases);
    tray.setEnabled(!!frame.tray);
    if (frame.tray) {
      tray.position.set(...frame.tray);
      tray.rotation.y = -(frame.trayAngle ?? 0);
    }
    updatePartyProp(frame.partyProp);
    const table = frame.partyTable && (partyProps.table ??= partyProp('table'));
    if (table) {
      table.position.set(...frame.partyTable);
      table.setEnabled(true);
    }
    cup.setEnabled(!!frame.cup);
    if (frame.cup) {
      cup.position.set(...frame.cup);
      cup.scaling.setAll(1);
      const player = frame.people.find(person => person.diceMotion);
      const item = renderer.people.get(player?.id);
      if (item?.entries && item.definition?.animations?.[player.diceMotion]) {
        // A named socket on the animated hand keeps the cup attached while shaking or revealing.
        item.diceGrip ??= item.model.getDescendants().find(node => node.name === player.id + ':DiceGrip') ?? null;
        if (item.diceGrip) {
          cup.position.copyFrom(item.diceGrip.computeWorldMatrix(true).getTranslation());
          cup.scaling.setAll(.72);
          if (table) table.setEnabled(false);
        }
      }
    }
    stageLight.setEnabled(!!frame.dance);
    if (frame.dance) {
      stageLight.diffuse = B.Color3.FromHexString(frame.dance.light);
      stageLight.intensity = frame.dance.lightScale * (11 + 3 * Math.cos(frame.dance.beat));
    }
    for (const person of frame.people) {
      const item = renderer.people.get(person.id);
      if (!item) continue;
      if (person.id === 'waiter') {
        poseWaiter(B, item, person, frame, group);
        continue;
      }
      if (item.entries && !item.rig) {
        if (person.chatSide || item.chatting) poseConversation(B, item, person, frame.time);
        continue;
      }
      const parts = item.standin.parts;
      if (!item.model && item.standin.root.isEnabled() && !item.dressed && ['suit', 'casual', 'street'].includes(person.asset)) {
        const outfit = person.asset;
        const details = group(person.id + '-clothes', (g) => {
          const fabric = person.color,
            shirt = outfit === 'street' ? '#4a4348' : '#e7dfcf';
          g.roundedBox(0, 0.015, 0, 0.44, 0.48, 0.27, 0.08, fabric);
          g.box(0, 0.07, 0.147, 0.14, 0.34, 0.025, shirt);
          g.box(-0.16, -0.12, 0.151, 0.08, 0.028, 0.012, shirt);
          if (outfit === 'suit') {
            g.box(0, 0.1, 0.175, 0.038, 0.24, 0.018, '#59444f');
            for (const dir of [-1, 1]) g.box(dir * 0.08, 0.14, 0.158, 0.065, 0.24, 0.02, fabric, dir * 0.15);
          } else {
            for (const dir of [-1, 1])
              g.box(dir * 0.1, 0.02, 0.155, 0.025, 0.36, 0.016, outfit === 'street' ? '#d9946f' : '#d5c8ae');
          }
        });
        details.parent = parts.body;
        const trousers = outfit === 'street' ? '#4d4b40' : outfit === 'casual' ? '#55606b' : '#3c3943';
        for (const dir of [-1, 1]) {
          const leg = parts['leg' + dir],
            shin = parts['shin' + dir];
          for (const mesh of leg.getChildMeshes(true)) mesh.material = material(trousers);
          for (const mesh of shin.getChildMeshes(true)) {
            if (mesh.name === person.id + '-shin') mesh.material = material(trousers);
          }
          const upper = group(person.id + '-trouser-' + dir, (g) =>
            g.roundedBox(0, -0.18, 0, 0.175, 0.39, 0.19, 0.06, trousers)
          );
          upper.parent = leg;
          const lower = group(person.id + '-cuff-' + dir, (g) =>
            g.roundedBox(0, -0.16, 0, 0.15, 0.34, 0.15, 0.045, trousers)
          );
          lower.parent = shin;
        }
        const collar = group(person.id + '-collar', (g) => {
          g.cylinder(0, 0.325, 0, 0.082, 0.16, '#ba907a', 12);
          g.orb(0, -0.29, 0, 0.2, 0.11, 0.137, trousers);
        });
        collar.parent = parts.body;
        const face = group(person.id + '-features', (g) => {
          for (const dir of [-1, 1]) {
            g.orb(dir * 0.161, 0.045, 0, 0.028, 0.041, 0.023, '#bd9580');
            g.box(dir * 0.07, 0.108, 0.143, 0.046, 0.009, 0.012, '#4d3733');
          }
          g.orb(0, 0.047, 0.149, 0.025, 0.035, 0.033, '#c29b86');
          g.box(0, -0.008, 0.152, 0.065, 0.01, 0.012, '#956e67');
        });
        face.parent = parts.head;

        if (outfit === 'street') {
          const cap = group(person.id + '-cap', (g) => {
            g.orb(0, 0.21, -0.005, 0.195, 0.13, 0.17, '#493f44');
            g.roundedBox(0, 0.17, 0.135, 0.28, 0.028, 0.22, 0.012, '#5c4a4c');
          });
          cap.parent = parts.head;
        }
        item.dressed = true;
      }
      if (!person.choreo) {
        parts.body.rotation.z = 0;
        parts['arm-1'].rotation.z = 0;
        parts.arm1.rotation.z = 0;
      }

      if (person.selectingSong) {
        const tap = Math.sin(frame.time * 3.9);
        parts.arm1.rotation.x = -1.38 - 0.12 * tap;
        item.rig?.rotate('Bip01 R UpperArm', [1, 0, 0], -0.82 - 0.11 * tap);
        item.rig?.rotate('Bip01 R Forearm', [1, 0, 0], -0.29);
        item.rig?.rotate('Bip01 Head', [1, 0, 0], 0.16);
      }
      if (person.diceMotion) {
        const roll = person.diceMotion === 'shake' ? 0.16 * Math.sin(frame.time * 18) : 0;
        parts.arm1.rotation.x = -1.0 + roll;
        item.rig?.rotate('Bip01 R Forearm', [1, 0, 0], -0.9 + roll);
        item.rig?.rotate('Bip01 Head', [1, 0, 0], 0.18);
      }
      // Production Rocketbox guests dance inside the pose mixer so the
      // transition and floor constraint see the final ankles exactly once.
      if (!person.choreo || item.rig?.nodes.has('Bip01 L Foot')) continue;
      applyChoreography(item, person);
    }
    const beibei = renderer.people.get('beibei');
    if (beibei?.model) poseDress(B, beibei, frame.people.find(p => p.id === 'beibei'),renderer.people);
    if (frame.dance) poseDuet(B,renderer.people,frame.people);
    if (frame.toastView) glasses ??= [createGlass('toast-glass'), createGlass('toast-guest-glass')];
    if (glasses) {
      const visible = frame.toastView && poseToast(B, renderer.people, frame.people, glasses);
      for (const glass of glasses) glass.setEnabled(!!visible);
      if (visible) return frame.clinkId;
    }
  };
}

// The sit clips animate Head every frame. Layer gaze and a small nod onto the
// sampled rotation while keeping the seated hips and legs on their original clip.
function poseConversation(B, item, person, time) {
  if (!item.chatMouths) {
    item.chatHead = item.model.getDescendants().find(n => n.name === person.id + ':Head');
    const managers = new Set(item.model.getChildMeshes().map(mesh => mesh.morphTargetManager));
    item.chatMouths = [];
    for (const manager of managers) {
      for (let i = 0; i < (manager?.numTargets ?? 0); i++) {
        const target = manager.getTarget(i);
        if (['Mouth','AA_VI_10_aa'].includes(target.name)) item.chatMouths.push(target);
      }
    }
  }
  const gaze=item.motion?.gaze ?? (person.chatSide || 0);
  item.chatting = Math.abs(gaze)>.001;
  for (const target of item.chatMouths)
    target.influence = person.chatSide && person.active ? .05 + .21 * Math.abs(Math.sin(time * 11)) : 0;
  const head = item.chatHead;
  if (!item.chatting || !head?.rotationQuaternion) return;
  const inverse = B.Matrix.Invert(head.computeWorldMatrix(true));
  const axis = vector => B.Vector3.TransformNormal(vector, inverse).normalize();
  const lateral = new B.Vector3(Math.cos(person.angle), 0, Math.sin(person.angle));
  const nod = (person.active ? .046 : .025) * Math.sin(time * 4.6) - .045;
  head.rotationQuaternion = head.rotationQuaternion
    .multiply(B.Quaternion.RotationAxis(axis(B.Vector3.Up()), gaze * .48))
    .multiply(B.Quaternion.RotationAxis(axis(lateral), Math.abs(gaze)*nod));
}

export function applyChoreography(item, person) {
  const parts = item.standin.parts;
  const { beat, style } = person.choreo,
    sway = Math.sin(beat / 2),
    pulse = Math.sin(beat);
  const rig = item.rig;
  const lean = person.choreo.lean * sway;
  parts.body.rotation.z = lean;
  rig?.rotate('Bip01 Spine2', [0, 0, 1], lean);
  // Sample ankle heights in the current neutral pose before moving the
  // chain. Counter-rotate each foot so its sole stays parallel to the rug.
  const ankles = ['Left', 'Right'].map((side) => rig?.nodes.get('mixamorig_' + side + 'Foot')?.node);
  const height = (node) => node.computeWorldMatrix(true).getTranslation().y;
  const neutral = rig && ankles.every(Boolean) ? ankles.map(height) : null;
  for (const [side, dir] of [
    ['L', 1],
    ['R', -1]
  ]) {
    const accent = Math.max(0, dir * sway);
    const shoulder =
      style === 0
        ? 0.95 + 0.65 * Math.sin(beat / 2 + dir)
        : style === 1
          ? 0.45 + 0.32 * dir * sway
          : 0.66 + 0.6 * Math.sin(beat + dir);
    const elbow =
      style === 0 ? -0.65 - 0.38 * pulse : style === 1 ? -1.15 + 0.42 * dir * sway : -0.62 + 0.48 * pulse;
    const thigh =
      style === 0 ? -0.37 * accent : style === 1 ? -0.27 - 0.19 * pulse - 0.13 * accent : -0.64 * accent;
    const knee =
      style === 0 ? 0.65 * accent : style === 1 ? 0.55 + 0.36 * pulse + 0.18 * accent : 0.83 * accent;
    parts['arm' + dir].rotation.z = dir * shoulder;
    parts['arm' + dir].rotation.x = elbow * 0.55;
    parts['leg' + dir].rotation.x = thigh;
    parts['shin' + dir].rotation.x = knee;
    rig?.rotate('Bip01 ' + side + ' UpperArm', [0, 0, 1], dir * shoulder);
    rig?.rotate('Bip01 ' + side + ' Forearm', [1, 0, 0], elbow);
    rig?.rotate('Bip01 ' + side + ' Thigh', [1, 0, 0], thigh);
    rig?.rotate('Bip01 ' + side + ' Calf', [1, 0, 0], knee);
    rig?.rotate('mixamorig_' + (dir === 1 ? 'Left' : 'Right') + 'Foot', [1, 0, 0], -thigh - knee);
  }
  if (neutral) {
    // The three authored shoe meshes extend 6 mm below their rig's bind origin.
    item.model.position.y += 0.006 - Math.min(...ankles.map((node, i) => height(node) - neutral[i]));
  } else {
    const shoes = (item.shoes ??= item.standin.root
      .getChildMeshes()
      .filter((mesh) => mesh.name.endsWith('-shoe')));
    const sole = Math.min(
      ...shoes.map((mesh) => {
        mesh.computeWorldMatrix(true);
        return mesh.getBoundingInfo().boundingBox.minimumWorld.y;
      })
    );
    if (Number.isFinite(sole)) item.standin.root.position.y += person.position[1] + roomSurfaceOffset(person.position) - sole;
  }
}
