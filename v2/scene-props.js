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
  function sign(parent, text, width, height, x, y, z, background, ink) {
    const plane = B.MeshBuilder.CreatePlane(
      text,
      { width, height, sideOrientation: B.Mesh.DOUBLESIDE },
      scene
    );
    const tex = new B.DynamicTexture(text, { width: 1024, height: 192 }, scene, false);
    const c = tex.getContext();
    c.fillStyle = background;
    c.fillRect(0, 0, 1024, 192);
    c.fillStyle = ink;
    c.font = '600 100px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, 512, 101, 950);
    tex.update();
    const m = new B.StandardMaterial(text, scene);
    m.emissiveTexture = tex;
    m.disableLighting = true;
    m.backFaceCulling = false;
    plane.material = m;
    plane.parent = parent;
    plane.position.set(x, y, z);
    return plane;
  }
  const stairHall = group('stair-hall', (g) => {
    g.box(9.12, 0.1, 7.2, 0.19, 7.0, 10.45, '#443944');
    g.box(5.8, -3.37, 9.4, 7.5, 0.24, 5.9, '#4c4047');
    const panel = '#39313a', ceiling = '#242027';
    // Wrap the opening from reception to the foot of the staircase.
    g.box(5.08, -1.42, 7.99, 0.16, 3.68, 3.62, panel);
    g.box(5.08, -1.42, 13.56, 0.16, 3.68, 2.63, panel);
    g.box(7.09, 0.18, 12.33, 4.18, 7.0, 0.16, panel);
    g.box(5.85, 0.18, 9.76, 1.56, 7, 0.16, panel);
    g.box(6.56, 0.18, 6.39, 0.16, 7, 6.89, panel);
    g.box(5.06, 2.02, 11.01, 0.16, 3.32, 2.63, panel);
    g.box(7.11, 3.66, 7.71, 4.2, 0.12, 9.31, ceiling);
    for (const z of [5.0, 7.8, 10.6]) {
      g.box(7.79, 3.58, z, 0.64, 0.06, 0.19, '#b39a70');
      g.box(7.79, 3.54, z, 0.53, 0.035, 0.12, '#ffe0a0');
    }
    // The upper hall bends west before meeting the lounge door.
    g.box(6.26, 3.68, -5.0, 5.63, 0.12, 2.27, ceiling);
    g.box(6.26, -0.13, -5.0, 5.63, 0.22, 2.3, '#493b47');
    g.box(3.53, 1.8, -5.0, 0.16, 3.81, 2.29, panel);
    g.box(5.71, 1.8, -3.94, 1.82, 3.81, 0.16, panel);
    g.box(6.55, 1.8, -3.65, 0.15, 3.81, 0.66, panel);
    g.box(5.63, 3.59, -5.0, 0.63, 0.035, 0.12, '#ffe0a0');
    for (let i = 0; i < 16; i++) {
      const z = 3.15 + i * 0.55,
        floor = -(z - 3) * 0.4;
      g.box(8.99, floor + 1.4, z, 0.055, 3.1, 0.06, '#776267');
      if (i % 3 === 0) {
        g.box(8.91, floor + 1.8, z, 0.12, 0.36, 0.17, '#b99166');
        g.box(8.84, floor + 1.8, z, 0.035, 0.25, 0.1, '#ffe0a0');
      }
    }
  });
  const street = group('night-street', (g) => {
    g.box(-14, -3.65, 18, 160, 0.4, 110, '#322e39');
    g.box(-15, -3.37, 19, 120, 0.3, 11, '#383345');
    for (let i = -18; i <= 10; i++) {
      const x = i * 3.5;
      g.box(x, -3.21, 20.9, 1.7, 0.018, 0.09, '#cbb993');
      if (x > -7 && x < 12) continue; // Reception and its stairwell fill this block.
      const height = 4 + Math.abs((i * 7) % 9);
      g.box(x, height / 2 - 3.2, 10, 3.4, height, 4, '#353444');
      g.box(x, -1.8, 12.09, 3.2, 2.6, 0.18, i % 2 ? '#45415a' : '#4a3640');
      g.box(x, -0.89, 12.2, 2.8, 0.09, 0.1, i % 2 ? '#ffe0a0' : '#bf829b');
      for (let floor = 1; floor < height / 1.35; floor++)
        for (const dx of [-0.92, 0, 0.92])
          g.box(x + dx, floor * 1.25 - 0.9, 12.04, 0.54, 0.52, 0.06, (floor + i) % 3 ? '#8b7978' : '#e1c094');
      if (i % 2 === 0) {
        g.cylinder(x, -1.15, 14.1, 0.045, 4.2, '#685d67');
        g.box(x, 0.92, 14.32, 0.44, 0.1, 0.7, '#e1c094');
      }
    }
    // Opposite sidewalk and low-rise shopfronts continue past both ends of the ride.
    g.box(-14, -3.22, 28.4, 103, 0.27, 5.5, '#51484a');
    for (let i = -10; i <= 6; i++) {
      const x = i * 6, height = 5 + Math.abs((i * 3) % 7);
      const face = i % 2 ? '#45415a' : '#4a3640';
      g.box(x, height / 2 - 3.2, 33.5, 5.93, height, 6, '#353444');
      g.box(x, -1.72, 30.47, 5.76, 2.72, 0.14, face);
      g.box(x, -0.54, 30.30, 5.54, 0.12, 0.40, i % 3 ? '#bf829b' : '#ffe0a0');
      for (const dx of [-1.9, 0, 1.9]) {
        g.box(x + dx, -1.81, 30.33, 1.58, 1.70, 0.11, '#374252');
        for (let y = 0.58; y < height - 3.6; y += 1.8)
          g.box(x + dx, y, 30.45, 0.92, 0.68, 0.13, i % 3 ? '#8b7978' : '#e1c094');
      }
      if (i % 2 === 0) {
        g.cylinder(x, -1.03, 26.4, 0.05, 4.18, '#685d67');
        g.box(x, 1.03, 26.49, 0.27, 0.12, 0.61, '#ffe0a0');
      }
    }
    for (const end of [-67, 41]) {
      for (let i = 0; i < 4; i++) {
        const height = 5.6 + (i % 3) * 1.85, z = 11.8 + i * 5.75;
        g.box(end, height / 2 - 3.2, z, 4.1, height, 5.68, '#45415a');
        for (let y = -0.8; y < height - 3.6; y += 1.4)
          g.box(end - Math.sign(end) * 2.07, y, z, 0.09, 0.46, 3.7, '#8b7978');
      }
    }
  });
  const sky = B.MeshBuilder.CreateSphere(
    'dusk-sky',
    { diameter: 155, segments: 24, sideOrientation: B.Mesh.BACKSIDE },
    scene
  );
  const skyPaint = new B.StandardMaterial('sky-gradient', scene);
  const skyMap = new B.DynamicTexture('nightfall', { width: 16, height: 256 }, scene, false);
  const skyCanvas = skyMap.getContext(),
    gradient = skyCanvas.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, '#232437');
  gradient.addColorStop(0.46, '#56455d');
  gradient.addColorStop(0.63, '#34344c');
  gradient.addColorStop(1, '#222338');
  skyCanvas.fillStyle = gradient;
  skyCanvas.fillRect(0, 0, 16, 256);
  skyMap.update();
  skyPaint.emissiveTexture = skyMap;
  skyPaint.disableLighting = true;
  skyPaint.fogEnabled = false;
  sky.material = skyPaint;
  sky.isPickable = false;
  sky.parent = street;
  sky.position.set(-14, 0, 20);
  sign(street, '今 夜 有 约   K T V', 5.45, 0.63, 0, 0.66, 15.05, '#2d2028', '#f1d2a3');
  const taxi = group('city-taxi', (g) => {
    const paint = '#b88548',
      gold = '#d5a453',
      trim = '#332f37',
      glass = '#475361';
    g.roundedBox(0, 0.57, 0, 4.55, 0.69, 1.83, 0.2, paint);
    g.roundedBox(0.04, 0.79, 0, 4.22, 0.36, 1.78, 0.13, gold);
    g.roundedBox(-0.12, 1.06, 0, 2.43, 0.77, 1.5, 0.23, trim);
    g.roundedBox(-0.14, 1.16, 0, 2.21, 0.58, 1.53, 0.18, glass);
    g.roundedBox(-0.1, 1.47, 0, 1.92, 0.1, 1.56, 0.045, gold);
    g.roundedBox(-0.1, 1.61, 0, 0.64, 0.21, 0.4, 0.05, '#ffe0a0');
    for (const s of [-1, 1]) {
      g.box(0.18, 1.15, s * 0.77, 0.1, 0.57, 0.035, trim);
      g.box(-1.86, 0.65, s * 0.91, 0.51, 0.09, 0.035, '#d0ad79');
      g.box(1.97, 0.76, s * 0.8, 0.42, 0.17, 0.12, '#ffe0a0');
      g.box(-2.12, 0.7, s * 0.78, 0.16, 0.2, 0.2, '#b65352');
      for (const x of [-1.4, 1.4]) {
        g.orb(x, 0.4, s * 0.87, 0.41, 0.41, 0.14, '#23232a');
        g.orb(x, 0.4, s * 0.98, 0.245, 0.245, 0.045, '#929398');
        g.orb(x, 0.4, s * 1.015, 0.09, 0.09, 0.02, '#4c4b52');
      }
    }
    g.box(2.25, 0.52, 0, 0.05, 0.16, 0.81, trim);
    g.box(2.29, 0.48, 0, 0.04, 0.15, 0.38, '#bdac79');
  });
  sign(taxi, 'T A X I', 0.57, 0.14, -0.1, 1.61, 0.207, '#efd295', '#292537');
  const carDoor = group('taxi-door', (g) => {
    g.roundedBox(-0.51, 0, 0, 1.04, 0.52, 0.075, 0.035, '#cb954b');
    g.roundedBox(-0.51, 0.43, 0, 1.01, 0.46, 0.065, 0.03, '#374252');
    g.box(-0.51, 0.66, 0, 1.03, 0.045, 0.08, '#c99a62');
    g.box(-0.84, 0.11, 0.06, 0.16, 0.04, 0.025, '#e1c094');
  });
  carDoor.parent = taxi;
  for (const mesh of taxi.getChildMeshes()) mesh.isPickable = true;
  carDoor.position.set(0.18, 0.72, 0.91);
  const tray = group('welcome-tray', (g) => {
    g.roundedBox(0, 0.026, 0, 0.94, 0.045, 0.55, 0.02, '#bd9a6d');
    g.cylinder(-0.2, 0.065, 0, 0.22, 0.05, '#ece0c7', 18);
    for (let i = 0; i < 9; i++)
      g.orb(
        -0.2 + Math.cos(i * 2.4) * 0.15,
        0.12 + (i === 8 ? 0.1 : 0),
        Math.sin(i * 2.4) * 0.14,
        0.076,
        0.072,
        0.07,
        ['#a85358', '#cf984a', '#718553'][i % 3]
      );
    for (const z of [-0.12, 0.12]) {
      g.cylinder(0.22, 0.18, z, 0.062, 0.27, '#547455', 12);
      g.cylinder(0.22, 0.34, z, 0.029, 0.085, '#547455', 12);
      g.cylinder(0.22, 0.2, z, 0.064, 0.09, '#ddc285', 12);
      g.cylinder(0.22, 0.389, z, 0.033, 0.022, '#b99166', 12);
    }
  });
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
  key.intensity = 46;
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
  return (frame) => {
    stairHall.setEnabled(!frame.hall && (!!frame.taxi || frame.journey === 'arrival' || frame.door > 0));
    if (hallFurniture) hallFurniture.setEnabled(frame.hall);
    terminal.setEnabled(layout.hall ? frame.hall : frame.journey === 'seated' || frame.journey === 'arrival');
    if (terminal.isEnabled()) drawSongMenu(frame.songSelection);
    display.setEnabled(!frame.hall && frame.journey === 'seated');
    if (display.isEnabled()) drawScreen(frame.dance);
    street.setEnabled(!frame.hall && (!!frame.taxi || frame.journey === 'arrival'));
    taxi.setEnabled(!!frame.taxi);
    key.setEnabled(!!frame.taxi);
    if (frame.taxi) {
      taxi.position.set(frame.taxi.x, -3.2, 18.8);
      key.position.x = frame.taxi.x + 1.8;
      carDoor.rotation.y = frame.taxi.door * 1.04;
    }
    tray.setEnabled(!!frame.tray);
    if (frame.tray) tray.position.set(...frame.tray);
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
      if (!item || (item.entries && !item.rig)) continue;
      const parts = item.standin.parts;
      if (['suit', 'casual', 'street', 'waiter'].includes(person.asset) && !item.dressed) {
        const outfit = person.asset;
        const details = group(person.id + '-clothes', (g) => {
          const fabric = person.color,
            shirt = outfit === 'street' ? '#4a4348' : '#e7dfcf';
          g.roundedBox(0, 0.015, 0, 0.44, 0.48, 0.27, 0.08, fabric);
          g.box(0, 0.07, 0.147, 0.14, 0.34, 0.025, shirt);
          g.box(-0.16, -0.12, 0.151, 0.08, 0.028, 0.012, shirt);
          if (outfit === 'suit' || outfit === 'waiter') {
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

      if (person.carrying) {
        parts['arm-1'].rotation.x = -1.0;
        parts.arm1.rotation.x = -1.0;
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
      if (!person.choreo) continue;
      applyChoreography(item, person);
    }
  };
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
