import { streetAtlas, streetPanels } from './street-art.js';
import { createCityTaxi } from './city-taxi.js';

const iron = '#141524',
  bronze = '#58403c',
  gold = '#ff922b',
  ivory = '#ffe0a0';
const accents = ['#ff1253', '#419aff', '#ff6111', '#ff922b', '#419aff', '#14dab1', '#ff6111', '#ff1253'];
const halo = ['halo0', 'halo1', 'halo2', 'halo2', 'halo1', 'halo3', 'halo2', 'halo0'];
const sides = [-1, 1];

// The main façades terminate at the two edges of the 14 m KTV frontage.
// The far sidewalk and towers remain visible when a guest looks around.
export function buildStreet(g, panel) {
  const front = (tile, x, y, z, w, h, mode) => panel(tile, [x, y, z], [w, 0, 0], [0, h, 0], mode);
  const ground = (tile, x, y, z, w, d, mode) => panel(tile, [x, y, z], [w, 0, 0], [0, 0, -d], mode);
  const lamp = (x, y, z, color = ivory) => {
    g.box(x, y, z, 0.27, 0.095, 0.47, color);
    front('halo2', x, y, z + 0.26, 2.1, 2.1, 'glow');
  };
  // Road surface, granite kerbs and the warm stone drop-off apron.
  g.box(-14, -3.61, 20, 128, 0.36, 80, iron);
  for (let i = -8; i < 6; i++) ground('asphalt', i * 9, -3.22, 21.38, 9, 9.18, 'road');
  for (const [z, width] of [
    [14.6, 4.42],
    [28.49, 5.04]
  ]) {
    // Keep the entrance stone clear from kerb to threshold, including its reflection.
    if (z < 20) {
      g.box(-38.5, -3.34, z - 0.26, 63, 0.29, width + 0.52, '#353447');
      g.box(24.5, -3.34, z, 35, 0.29, width, '#353447');
    } else g.box(-14, -3.34, z, 112, 0.29, width, '#353447');
    const edge = z < 20 ? 16.78 : 26;
    g.box(-14, -3.21, edge, 112, 0.05, 0.16, '#90868a');
    for (let x = -66; x < 42; x += 1.5)
      if (z > 20 || Math.abs(x) > 7) g.box(x, -3.192, z, 0.011, 0.01, width, iron);
  }
  for (let x = -66; x < 43; x += 4.5) g.box(x, -3.211, 21.55, 1.8, 0.01, 0.095, '#cbb993');
  for (const z of [17.08, 25.72]) g.box(-14, -3.213, z, 111, 0.008, 0.08, '#af8544');
  for (const x of [-47, -17, 15])
    for (let i = 0; i < 10; i++) g.box(x, -3.209, 17.64 + i * 0.83, 2.38, 0.012, 0.37, '#aaa8ab');
  for (const s of sides) {
    g.box(s * 6.96, -3.19, 15.94, 0.11, 0.045, 1.68, gold);
    for (const x of [2.68, 4.17, 5.66, 7.15]) {
      g.cylinder(s * x, -2.91, 16.48, 0.086, 0.59, iron, 10);
      g.cylinder(s * x, -2.68, 16.48, 0.089, 0.055, gold, 10);
    }
    ground('halo2', s * 3.95, -3.201, 18.63, 6.4, 3.42, 'glow');
  }

  function shop(x, z, id, side, upper) {
    const tint = accents[id],
      wash = halo[id];
    // The first eastern shop backs directly onto the stairwell.
    const depth = x === 12 && side === 1 ? 0.11 : side * 2.6;
    if (id === 0 || id === 6) {
      for (const dx of [-3.7, -2.2, 2.2, 3.7]) {
        g.cylinder(x + dx, -0.81, z + side * 0.86, 0.016, 0.52, iron, 6);
        g.orb(x + dx, -1.11, z + side * 0.86, 0.163, 0.25, 0.163, tint);
        front(wash, x + dx, -1.11, z + side * 1.06, 0.94, 1.25, 'glow');
      }
    }
    g.box(x, 0.65, z - depth, 9.98, 7.72, Math.abs(depth) * 2, id % 2 ? '#23233a' : '#322838');
    front('glass' + id, x, -1.84, z + side * 0.035, 9.74 * side, 2.69);
    front('sign' + id, x, 0.15, z + side * 0.4, 9.8 * side, 1.22);
    g.box(x, 0.15, z + side * 0.18, 9.93, 1.28, 0.39, iron);
    g.box(x, -0.55, z + side * 0.54, 9.97, 0.18, 1.23, iron);
    g.box(x, -0.54, z + side * 1.16, 9.87, 0.038, 0.04, tint);
    for (const dx of [-4.9, -2.44, 2.44, 4.9]) g.box(x + dx, -1.85, z + side * 0.12, 0.13, 2.74, 0.28, iron);
    const floor = upper ? 2.77 : 2.31;
    front('loft', x, floor, z + side * 0.055, 9.72 * side, 2.46);
    if (id % 2 === 0) {
      g.box(x - 2.88, floor, z + side * 0.57, 2.45, 2.35, 0.32, iron);
      front('poster' + (id % 4), x - 2.88, floor, z + side * 0.76, 2.38 * side, 2.27);
      front(wash, x - 2.88, floor, z + side * 0.8, 4, 4, 'glow');
    }
    for (let i = -4; i <= 4; i++) g.box(x + i * 1.18, floor, z + side * 0.1, 0.067, 2.56, 0.17, bronze);
    g.box(x, floor - 1.25, z + side * 0.36, 9.95, 0.16, 0.81, iron);
    g.box(x, floor - 1.25, z + side * 0.78, 9.96, 0.027, 0.03, tint);
    if (upper)
      front('sign' + (id === 4 ? 6 : (id + 4) % 8), x + side * 1.15, 1.11, z + side * 0.13, 5.9 * side, 0.53);
    else front('sign' + ((id + 1) % 8), x, 4.02, z + side * 0.2, 8.63 * side, 0.87);
    for (const dx of [-4.83, 4.83]) {
      g.box(x + dx, floor, z + side * 0.22, 0.11, 2.7, 0.16, tint);
      front(wash, x + dx, floor, z + side * 0.31, 1.7, 4.6, 'glow');
    }
    front(wash, x, 0.08, z + side * 0.54, 11, 2.62, 'glow');
    ground(wash, x, -3.181, z + side * 2.32, 10, 4.52, 'glow');
    if (side === 1) {
      // Coloured spill thins out where the amber entrance lighting takes over.
      for (const dx of [-3.8, 0.7, 3.6]) ground(wash, x + dx, -3.202, 19.45, dx < 0 ? 2 : 3.3, 5.08, 'glow');
    }
  }
  for (const [i, id] of [1, 7, 5, 3, 0, 4].entries()) shop(-62 + i * 10, 12.32, id, 1, i % 2);
  for (const [i, id] of [6, 1, 2].entries()) shop(12 + i * 10, 12.68, id, 1, i % 2);
  for (let i = 0; i < 10; i++) shop(-61 + i * 10, 30.83, [2, 4, 0, 5, 6, 1, 7, 3][i % 8], -1, i % 2);
  // Layered residential towers beyond the low retail podiums.
  for (const side of sides)
    for (let i = 0; i < 14; i++) {
      const x = -66 + i * 8,
        z = side > 0 ? -7 - (i % 3) * 3 : 39 + (i % 3) * 3;
      const h = 10 + ((i * 13) % 19);
      g.box(x, h / 2 + 2, z - 3 * side, 7.8, h, 6, iron);
      front('tower', x, h / 2 + 2, z + 0.02 * side, 7.76 * side, h);
      for (const s of sides) panel('tower', [x + s * 3.92, h / 2 + 2, z - 3 * side], [0, 0, 6], [0, h, 0]);
      g.box(x, h + 2, z, 7.65, 0.04, 0.11, i % 3 ? '#419aff' : gold);
    }
  for (const end of [-67, 37])
    for (let n = 0; n < 4; n++) {
      const z = 11 + n * 6;
      panel('tower', [end, 7, z], [0, 0, 6], [0, 20, 0]);
    }

  // Bar terraces and patrons are street scenery, independent of the room cast.
  function patron(x, z, i, facing) {
    const h = 1.62 + (i % 4) * 0.058,
      base = -3.19;
    const coat = [iron, '#7b3c48', '#334367', '#b09583', '#222336'][i % 5];
    // Tapered sections keep each distant person under 170 triangles.
    const joint = (dx, y, dz, width, depth) => [x + dx * facing, base + y * h, z + dz, width, depth];
    function form(stations, color) {
      const ring = ([cx, cy, cz, w, d]) =>
        Array.from({ length: 6 }, (_, k) => {
          const a = (k * Math.PI) / 3;
          return [cx + w * Math.cos(a), cy, cz + d * Math.sin(a)];
        });
      let last = ring(stations[0]);
      for (const station of stations.slice(1)) {
        const next = ring(station);
        for (let k = 0; k < 6; k++) {
          const j = (k + 1) % 6;
          g.triangle(last[k], next[k], last[j], color);
          g.triangle(next[k], next[j], last[j], color);
        }
        last = next;
      }
    }
    const lean = i % 2 ? 0.055 : 0;
    for (const s of sides) {
      const step = s * (i % 3) * 0.05;
      form(
        [
          joint(step, 0.016, s * 0.112, 0.065, 0.07),
          joint(step, 0.26, s * 0.092, 0.073, 0.084),
          joint(0, 0.51, s * 0.078, 0.104, 0.102)
        ],
        iron
      );
      const hand = s === 1 && i % 2 ? 0.76 : 0.61;
      form(
        [
          joint(lean, 0.815, s * 0.156, 0.078, 0.079),
          joint(0.033, 0.634, s * 0.203, 0.061, 0.056),
          joint(0.225, hand, s * 0.155, 0.045, 0.044)
        ],
        coat
      );
    }
    form(
      [
        joint(0, 0.43, 0, 0.155, 0.204),
        joint(0.01, 0.62, 0, 0.133, 0.169),
        joint(lean, 0.81, 0, 0.157, 0.241),
        joint(lean, 0.86, 0, 0.076, 0.105)
      ],
      coat
    );
    form(
      [
        joint(lean + 0.055, 0.854, 0, 0.073, 0.067),
        joint(lean + 0.05, 0.913, 0, 0.122, 0.122),
        joint(lean + 0.035, 0.982, 0, 0.095, 0.106)
      ],
      '#a96f53'
    );
    form(
      [
        joint(lean - 0.023, i % 3 ? 0.884 : 0.76, 0, 0.081, 0.134),
        joint(lean + 0.03, 0.955, 0, 0.138, 0.145),
        joint(lean + 0.03, 1, 0, 0.069, 0.082),
        joint(lean, 0.999, 0, 0, 0)
      ],
      iron
    );
  }
  for (const x of [-53, -43, -33, -23, -13, 11, 22, 32]) {
    const i = Math.abs(x);
    for (const dx of [-2.8, 1.67]) {
      const px = x + dx;
      g.cylinder(px, -2.72, 13.96, 0.042, 0.96, iron, 6);
      g.cylinder(px, -2.21, 13.96, 0.485, 0.054, bronze, 12);
      g.cylinder(px, -2.1, 13.96, 0.065, 0.17, gold, 8);
      patron(px - 0.76, 13.85, i + (dx > 0 ? 1 : 2), 1);
      patron(px + 0.76, 14.07, i + (dx > 0 ? 3 : 0), -1);
      g.box(px, -2.25, 14.87, 3, 0.052, 0.068, iron);
      for (let j = -1; j <= 1; j++) g.box(px + j * 1.47, -2.72, 14.87, 0.045, 0.94, 0.045, iron);
    }
    // An overhead festoon, sagging between the patio posts.
    for (let j = 0; j < 18; j++) {
      const y = -0.23 - 0.36 * Math.sin((j * Math.PI) / 17);
      const bx = x - 4.27 + j * 0.5;
      g.box(bx, y, 14.61, 0.055, 0.086, 0.055, ivory);
      front('halo2', bx, y, 14.66, 0.42, 0.42, 'glow');
      if (j < 17) {
        const top = -0.17 - 0.36 * Math.sin(((j + 1) * Math.PI) / 17);
        panel('cord', [bx + 0.25, (y + 0.06 + top) / 2, 14.61], [0.5, top - y - 0.06, 0], [0, 0.016, 0]);
      }
    }
    for (const s of sides) g.box(x + s * 4.28, -1.73, 14.61, 0.051, 3.04, 0.051, iron);
  }
  for (const x of [-57, -47, -37, -27, -17, -7.85, 7.87, 17, 27]) {
    g.box(x, -2.975, 15.74, 1.65, 0.43, 1.13, iron);
    g.box(x, -2.91, 16.31, 1.64, 0.032, 0.02, gold);
    g.cylinder(x, -1.21, 15.74, 0.116, 3.34, bronze, 7);
    for (const y of [-2.31, -2.04, -1.77, -1.5, -1.23, -0.96, -0.69, -0.42])
      g.cylinder(x, y, 15.74, 0.12, 0.025, gold, 7);
    front('tree', x, 1.06, 15.75, 5.56, 4.51, 'cutout');
    panel('tree', [x, 1.04, 15.72], [1.6, 0, 3], [0, 3.5, 0], 'cutout');
    front('tree', x, -2.62, 15.79, 1.85, 0.76, 'cutout');
    g.box(x + 0.86, -1.02, 16.36, 0.071, 4.34, 0.071, iron);
    g.box(x + 0.86, 1.12, 16.76, 0.092, 0.07, 0.91, iron);
    lamp(x + 0.86, 1.05, 17.12);
  }
  // Direction sign mounted on the lamp beside the waiting cabs.
  g.box(-36.12, -0.79, 16.35, 2.15, 1.05, 0.089, iron);
  front('road', -36.14, -0.79, 16.41, 2.09, 1.02);
}

export function createNightStreet(renderer, group) {
  const { B, scene } = renderer;
  const atlas = streetAtlas(B, scene);
  const root = new B.TransformNode('night-street', scene);
  const { panel, finish } = streetPanels(B, scene, root, atlas);
  const buildings = group('night-blocks', (g) => buildStreet(g, panel));
  buildings.parent = root;
  finish();
  const taxi = createCityTaxi(renderer, group, atlas, root);
  const sky = B.MeshBuilder.CreateSphere(
    'dusk-sky',
    { diameter: 155, segments: 12, sideOrientation: B.Mesh.BACKSIDE },
    scene
  );
  const night = new B.StandardMaterial('nightfall', scene);
  night.disableLighting = true;
  night.fogEnabled = false;
  night.emissiveColor = B.Color3.FromHexString('#11172e');
  sky.material = night;
  sky.isPickable = false;
  sky.parent = root;
  sky.position.set(-14, 0, 20);

  // Street-only reflection pass. Never include the interior or the road itself.
  const mirror = new B.MirrorTexture('wet-street', 512, scene, true);
  mirror.mirrorPlane = new B.Plane(0, -1, 0, -3.2);
  mirror.renderList = root
    .getChildMeshes()
    .filter(
      (m) =>
        m.material?.name === 'night-street-solid' ||
        (m.isDescendantOf(taxi.root) && !m.material.needAlphaBlending())
    );
  const wet = new B.StandardMaterial('street-reflection', scene);
  wet.disableLighting = true;
  wet.reflectionTexture = mirror;
  wet.alpha = 0.18;
  const road = B.MeshBuilder.CreateGround('road-polish', { width: 99, height: 9.06 }, scene);
  road.position.set(-14, -3.207, 21.43);
  road.parent = root;
  road.isPickable = false;
  road.material = wet;
  return (cab) => {
    root.setEnabled(!!cab);
    if (cab) taxi.update(cab);
  };
}
