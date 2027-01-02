import { paintPanels } from './arrival-finishes.js';

const brass = '#b39a70',
  ink = '#211926',
  amber = '#ff6111',
  light = '#ff922b';
const sides = [-1, 1];

export function stairEnclosure(g) {
  g.box(9.12, 0.1, 7.2, 0.19, 7.0, 10.45, '#39313a');
  const panel = '#39313a',
    ceiling = '#242027';
  // Wrap the opening from reception to the foot of the staircase.
  g.box(5.08, -1.42, 7.99, 0.16, 3.68, 3.62, panel);
  g.box(5.08, -1.42, 13.56, 0.16, 3.68, 2.63, panel);
  g.box(7.09, 0.18, 12.33, 4.18, 7.0, 0.16, panel);
  g.box(5.85, 0.18, 9.76, 1.56, 7, 0.16, panel);
  g.box(6.56, 0.18, 6.39, 0.16, 7, 6.89, panel);
  g.box(5.06, 2.02, 11.01, 0.16, 3.32, 2.63, panel);
  g.box(7.11, 3.66, 7.71, 4.2, 0.12, 9.31, ceiling);
  // The upper hall bends west before meeting the lounge door.
  g.box(6.26, 3.68, -5.0, 5.63, 0.12, 2.27, ceiling);
  g.box(3.53, 1.8, -5.0, 0.16, 3.81, 2.29, panel);
  g.box(5.71, 1.8, -3.94, 1.82, 3.81, 0.16, panel);
  g.box(6.55, 1.8, -3.65, 0.15, 3.81, 0.66, panel);
}

// Each panel uses local right/up vectors so the same drawing can wrap a wall,
// lie flat on a floor or follow the folded ceiling.
export function buildArrivalDecor(g) {
  const panels = {};
  function panel(kind, center, right, up) {
    const point = (u, v) => center.map((n, i) => n + (right[i] * u + up[i] * v) / 2);
    (panels[kind] ??= []).push([point(-1, -1), point(1, -1), point(1, 1), point(-1, 1)]);
  }
  const front = (kind, x, y, z, w, h) => panel(kind, [x, y, z], [w, 0, 0], [0, h, 0]);
  const side = (kind, x, y, z, w, h) => panel(kind, [x, y, z], [0, 0, w], [0, h, 0]);
  const floor = (x, y, z, w, d) => panel('inlay', [x, y, z], [w, 0, 0], [0, 0, -d]);
  function pendant(x, y, z, r) {
    for (const [dy, scale, height, color] of [
      [0.117, 0.93, 0.03, brass],
      [0, 1, 0.2, light],
      [-0.11, 0.97, 0.03, brass],
      [-0.145, 0.75, 0.04, amber]
    ])
      g.cylinder(x, y + dy, z, r * scale, height, color, r > 0.5 ? 32 : 12);
  }
  function sconce(x, y, z) {
    g.box(x, y, z, 0.12, 0.76, 0.19, brass);
    front('glow', x, y, z + 0.137, 1.18, 1.46);
    g.cylinder(x, y, z, 0.125, 0.55, light, 10);
    for (const dy of [-0.29, 0.29]) g.cylinder(x, y + dy, z, 0.136, 0.04, brass, 10);
  }

  // Bronze fascia, deep cornices and a set-back glazed entrance.
  for (const [y, width, depth] of [
    [0.48, 14.6, 1.56],
    [2.67, 14.3, 0.92],
    [3.54, 15, 1.42]
  ]) {
    g.box(0, y, 14.96, width, 0.23, depth, ink);
    g.box(0, y + 0.12, 14.96, width + 0.15, 0.055, depth + 0.08, brass);
    g.box(0, y - 0.08, 14.96, width + 0.03, 0.029, depth + 0.04, amber);
    g.box(0, y - 0.18, 14.94, width - 0.28, 0.05, depth - 0.25, brass);
  }
  front('sign', 0, 1.55, 14.96, 7.35, 1.88);
  for (let i = -2; i <= 2; i++) front('onyx', i * 2.8, 3.08, 14.93, 2.8, 0.76);
  for (const s of sides) {
    front('flutes', 5.34 * s, 1.55, 14.94, 3.32, 1.92);
    front('flutes', 4.51 * s, -1.41, 14.94, 4.96, 3.57);
    front('silk', 4.45 * s, -1.4, 15.05, 2.25, 3.28);
    for (const x of [2.14, 3.26, 5.64, 6.72]) {
      g.box(s * x, -1.41, 15.04, 0.17, 3.58, 0.36, ink);
      g.box(s * x, -1.41, 15.23, 0.046, 3.52, 0.026, amber);
      for (const y of [-3.02, 0.17]) g.box(s * x, y, 15.06, 0.26, 0.1, 0.43, brass);
    }
    g.box(s * 4.45, -3.01, 15.26, 4.86, 0.38, 0.64, ink);
    g.box(s * 4.45, -2.82, 15.26, 4.86, 0.035, 0.63, amber);
    for (const x of [2.6, 6.16]) {
      front('glow', s * x, -2.07, 15.55, 1.52, 1.52);
      g.box(s * x, -2.52, 15.27, 0.42, 0.59, 0.42, brass);
      pendant(s * x, -2.07, 15.27, 0.26);
    }
    g.box(s * 1.98, -1.41, 15.09, 0.07, 3.58, 0.62, brass);
    g.box(s * 1.94, -1.41, 15.42, 0.04, 3.57, 0.04, light);
  }
  g.box(0, 0.32, 15.42, 3.92, 0.04, 0.04, light);
  front('glow', 0, 2.63, 15.48, 12, 0.57);

  // A moon window above the desk and paired lattice screens behind the bench.
  front('window', -2.5, -1.34, 6.39, 3.5, 3.48);
  front('flutes', 2.17, -1.38, 6.38, 5.36, 3.5);
  for (const x of [-4.53, -0.39, 1.37, 3.1, 4.55]) {
    g.box(x, -1.4, 6.47, 0.18, 3.6, 0.24, ink);
    g.box(x, -1.4, 6.6, 0.032, 3.54, 0.03, amber);
  }
  for (const x of [0.49, 3.85]) front('silk', x, -1.38, 6.46, 1.38, 3.23);
  front('lattice', 2.23, -1.38, 6.46, 1.48, 3.23);
  sconce(2.23, -1.35, 6.65);
  g.box(2.23, -1.35, 6.52, 0.15, 0.26, 0.3, brass);
  front('onyx', -2.62, -2.61, 8.54, 3.46, 0.94);
  front('sign', -2.62, -2.56, 8.56, 1.76, 0.45);
  for (const y of [-2.79, -2.33]) g.box(-2.62, y, 8.57, 1.8, 0.017, 0.03, brass);
  for (const s of sides) {
    side('onyx', -2.62 + s * 1.74, -2.61, 8, 1.05, 0.94);
    g.cylinder(-2.62 + s * 1.43, -1.86, 8, 0.108, 0.16, brass, 12);
    pendant(-2.62 + s * 1.43, -1.7, 8, 0.16);
  }
  for (const z of [7.4, 9.45, 11.5, 13.55]) {
    side('lattice', -4.86, -1.4, z, 2.04, 3.55);
    if (z === 9.45 || z === 13.55) side('silk', -4.8, -1.4, z, 1.27, 3.2);
    else {
      sconce(-4.67, -1.29, z);
      g.box(-4.78, -1.29, z, 0.29, 0.26, 0.15, brass);
    }
    g.box(-4.7, -1.4, z - 0.97, 0.28, 3.6, 0.14, ink);
    g.box(-4.55, -1.4, z - 0.97, 0.02, 3.56, 0.035, amber);
  }
  for (const z of [8.4, 12.52]) {
    floor(0.82, -3.19, z, 4.13, 4.12);
    panel('canopy', [0, 0.38, z], [8.98, 0, 0], [0, 0, 4.12]);
    g.box(0, 0.24, z - 2.03, 9.74, 0.26, 0.17, ink);
    g.box(0, 0.1, z - 2.03, 9.74, 0.03, 0.055, amber);
  }
  for (const x of [-4.45, -1.94, 1.94, 4.45]) {
    g.box(x, 0.23, 10.5, 0.2, 0.29, 8.2, ink);
    g.box(x, 0.075, 10.5, 0.05, 0.025, 8.2, light);
  }
  g.cylinder(0, -0.02, 10.5, 0.21, 0.66, brass, 16);
  pendant(0, -0.085, 10.5, 1.16);
  pendant(0, -0.38, 10.5, 0.74);
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12;
    g.box(1.16 * Math.cos(a), -0.082, 10.5 + 1.16 * Math.sin(a), 0.022, 0.24, 0.022, brass, a);
  }
  for (const [z, w] of [
    [8.1, 3.34],
    [13.48, 2.28]
  ])
    side('lattice', 4.97, -1.42, z, w, 3.48);
  for (const z of [9.88, 12.18]) {
    g.box(4.93, -1.4, z, 0.28, 3.58, 0.17, ink);
    g.box(4.78, -1.4, z, 0.035, 3.5, 0.05, light);
  }
  front('silk', 5.86, -1.4, 9.87, 1.3, 3.4);
  floor(5.96, -3.19, 11.04, 2.22, 2.24);
  side('lattice', 8.97, -1.32, 11.63, 1.27, 3.68);
  sconce(8.73, -1.41, 11.62);
  g.box(8.87, -1.41, 11.62, 0.31, 0.28, 0.14, brass);
  panel('flutes', [7.04, -1.4, 12.21], [-4, 0, 0], [0, 3.6, 0]);
  g.box(7.04, -2.99, 12.17, 4, 0.032, 0.04, amber);

  // Continue the same bays up the stair and along the upper promenade.
  const axis = 7.8;
  for (let i = 0; i < 8; i++) {
    const z = 10 - i * 2,
      level = Math.min(0, (3 - z) * 0.4);
    for (const s of sides) {
      // Leave the west turn at the end of the corridor open.
      if (i === 7 && s === -1) continue;
      const x = axis + s * 1.125;
      const bottom = Math.min(0, level - 0.4);
      const height = 3.56 - bottom;
      const cut = i === 0 && s === -1 ? 0.38 : 0;
      side('flutes', x, bottom + height / 2, z - cut / 2, 2 - cut, height);
      const center = z - cut / 2;
      const halfWidth = 0.79 - cut / 2;
      side(i % 2 ? 'lattice' : 'silk', axis + s * 1.105, level + 1.62, center, halfWidth * 2, 2.96);
      for (const dz of [-halfWidth, halfWidth])
        g.box(axis + s * 1.09, level + 1.62, center + dz, 0.055, 3, 0.034, brass);
      for (const y of [level + 0.13, level + 3.11])
        g.box(axis + s * 1.09, y, center, 0.055, 0.04, 2 * halfWidth, brass);
      g.box(axis + s * 1.066, bottom + height / 2, z - 1, 0.14, height, 0.16, ink);
      g.box(axis + s * 0.988, bottom + height / 2, z - 1, 0.02, height, 0.033, amber);
      sconce(axis + s * 0.905, level + 1.85, z - 1);
      for (const y of [3.01, 3.12]) g.box(axis + s * 1.05, y, z - 1, 0.26, 0.032, 0.24, amber);
      if (level === 0) g.box(axis + s * 1.07, 0.14, z, 0.04, 0.025, 2, amber);
    }
    for (const s of sides) {
      panel('canopy', [axis + s * 0.53, 3.39, z], [1.06, -s * 0.36, 0], [0, 0, 2]);
      g.box(axis + s * 1.04, 3.16, z, 0.15, 0.18, 2, ink);
      g.box(axis + s * 0.96, 3.12, z, 0.02, 0.028, 2, amber);
    }
    g.box(axis, 3.49, z, 0.12, 0.16, 2, ink);
    g.box(axis, 3.1, z - 1, 2.15, 0.14, 0.12, ink);
    g.box(axis, 3.02, z - 1, 2.1, 0.02, 0.04, amber);
    if (i % 2 === 0) {
      g.cylinder(axis, 3.28, z, 0.023, 0.4, brass);
      pendant(axis, 3.02, z, 0.31);
    }
    if (level === 0) floor(axis, 0.009, z, 2.24, 2);
    if (i % 2)
      for (const s of sides) {
        g.box(axis + s * 0.78, 3.01, z - 1, 0.15, 0.16, 0.18, ink);
        g.cylinder(axis + s * 0.78, 2.917, z - 1, 0.05, 0.018, '#419aff', 8);
        front('blue', axis + s * 0.78, 2.91, z - 0.88, 0.97, 1.25);
      }
  }
  front('window', axis, 1.87, -6, 2.3, 2.3);
  front('flutes', axis, 0.36, -6.01, 2.3, 0.72);
  for (const x of [4.44, 5.96]) {
    front('silk', x, 1.72, -6.01, 1.5, 3.42);
    g.box(x + 0.73, 1.77, -5.94, 0.045, 3.52, 0.045, amber);
    floor(x - 0.04, 0.009, -4.98, 1.52, 1.98);
  }
  side('flutes', 3.65, 1.8, -5.02, 2, 3.58);
  side('window', 3.66, 1.72, -5.02, 1.91, 1.91);
  panel('canopy', [5.1, 3.59, -5], [3, 0, 0], [0, 0, 2]);
  g.cylinder(5.17, 3.47, -5, 0.025, 0.3, brass);
  pendant(5.17, 3.24, -5, 0.38);
  front('lattice', 5.71, 1.73, -4.05, 1.76, 3.43);
  return panels;
}

export function createArrivalDecor(renderer, group) {
  const { B, scene } = renderer;
  let panels;
  const root = group('arrival', (g) => {
    panels = buildArrivalDecor(g);
  });
  paintPanels(B, scene, root, panels);

  // Only the public architecture is reflected. The two floors never need
  // simultaneous reflections, and neither pass should run inside the suite.
  const mirror = new B.MirrorTexture('arrival-reflection', 256, scene, true);
  mirror.renderList = root.getChildMeshes().filter((mesh) => !mesh.material.needAlphaBlending());
  const polish = new B.StandardMaterial('arrival-polish', scene);
  polish.disableLighting = true;
  polish.alpha = 0.26;
  polish.reflectionTexture = mirror;
  const floor = B.MeshBuilder.CreateGround('arrival-polish', { width: 1, height: 1 }, scene);
  floor.isPickable = false;
  floor.material = polish;
  floor.parent = root;
  let previousLevel;
  return (visible, frame) => {
    root.setEnabled(visible);
    if (!visible) return;
    const z = frame.eye[2];
    const upstairs = z < 4;
    floor.setEnabled(upstairs || (z > 9 && (!frame.taxi || frame.taxi.x > -12)));
    if (upstairs === previousLevel) return;
    previousLevel = upstairs;
    const height = upstairs ? 0.016 : -3.18;
    floor.position.set(upstairs ? 7.8 : 0, height, upstairs ? -1.5 : 11.52);
    floor.scaling.set(upstairs ? 2.24 : 9.74, 1, upstairs ? 9 : 10.18);
    mirror.mirrorPlane = new B.Plane(0, -1, 0, height);
  };
}
