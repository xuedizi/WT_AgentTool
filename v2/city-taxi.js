import { streetPanels } from './street-art.js';

const paint = '#f88a06',
  trim = '#11131d',
  glass = '#18283d',
  chrome = '#a2a4b2';

function sedan(g) {
  g.roundedBox(0, 0.56, 0, 4.53, 0.65, 1.78, 0.17, paint);
  g.roundedBox(-0.18, 0.795, 0, 4.02, 0.28, 1.76, 0.12, paint);
  const quad = (a, b, c, d, col) => {
    g.triangle(a, b, c, col);
    g.triangle(c, d, a, col);
  };
  // Taper the cabin toward the roof in both directions.
  for (const s of [-1, 1]) {
    const z = s * 0.842,
      top = s * 0.684;
    quad([-1.56, 0.88, z], [1.13, 0.88, z], [0.43, 1.4, top], [-0.94, 1.4, top], glass);
    for (const [x, dx] of [
      [-1.56, 0.62],
      [-0.24, 0.025],
      [1.04, -0.65]
    ])
      quad(
        [x, 0.88, z + s * 0.01],
        [x + 0.1, 0.88, z + s * 0.01],
        [x + dx + 0.1, 1.4, top + s * 0.01],
        [x + dx, 1.4, top + s * 0.01],
        x < -1 ? paint : trim
      );
    g.box(-0.2, 0.93, s * 0.849, 2.62, 0.034, 0.034, chrome);
    g.box(0, 0.288, s * 0.866, 3.72, 0.061, 0.04, trim);
    g.box(0, 0.642, s * 0.892, 2.09, 0.094, 0.018, trim);
    for (let i = 0; i < 22; i++)
      g.box(-0.983 + i * 0.093, 0.643 + (i % 2 ? 1 : -1) * 0.022, s * 0.903, 0.047, 0.044, 0.009, paint);
    for (const x of [-0.29, 0.92]) g.box(x, 0.604, s * 0.892, 0.012, 0.524, 0.01, trim);
    for (const x of [-0.95, -0.12]) g.box(x, 0.805, s * 0.892, 0.18, 0.028, 0.02, chrome);
    g.orb(0.85, 1, s * 0.946, 0.137, 0.064, 0.121, trim);
    g.box(2.205, 0.726, s * 0.594, 0.103, 0.126, 0.392, '#ffe0a0');
    g.box(2.146, 0.73, s * 0.81, 0.18, 0.073, 0.06, '#ff922b');
    g.box(-2.23, 0.689, s * 0.582, 0.081, 0.154, 0.442, '#ff1253');
  }
  for (const [x, roof] of [
    [-1.56, -0.94],
    [1.13, 0.43]
  ])
    quad([x, 0.88, -0.842], [x, 0.88, 0.842], [roof, 1.4, 0.684], [roof, 1.4, -0.684], glass);
  g.roundedBox(-0.255, 1.412, 0, 1.51, 0.089, 1.43, 0.044, paint);
  g.roundedBox(-0.26, 1.545, 0, 0.57, 0.19, 0.315, 0.043, '#ffe0a0');
  for (const s of [-1, 1]) {
    g.box(2.261 * s, 0.46, 0, 0.028, 0.24, 1.33, trim);
    g.box(2.283 * s, 0.458, 0, 0.025, 0.145, 0.446, '#224783');
    g.box(2.27 * s, 0.331, 0, 0.028, 0.025, 1.44, chrome);
  }
  g.box(2.256, 0.703, 0, 0.022, 0.174, 0.747, trim);
  for (const y of [0.642, 0.71, 0.772]) g.box(2.273, y, 0, 0.01, 0.012, 0.712, chrome);
}

export function createCityTaxi(renderer, group, atlas, parent) {
  const { B, scene } = renderer;
  const taxi = group('city-taxi', sedan);
  taxi.parent = parent;
  const { panel, finish } = streetPanels(B, scene, taxi, atlas);
  panel('taxi', [-0.26, 1.545, 0.161], [0.54, 0, 0], [0, 0.172, 0]);
  panel('shade', [0, 0.018, 0], [6.44, 0, 0], [0, 0, 3.74], 'shadow');
  for (const x of [-1.445, 1.445])
    for (const s of [-1, 1]) panel('shade', [x, 0.019, s * 0.85], [1.48, 0, 0], [0, 0, 0.76], 'shadow');
  for (const s of [-1, 1]) {
    panel('halo2', [2.28, 0.72, 0.58 * s], [0, 0, 1.25], [0, 0.78, 0], 'glow');
    panel('halo0', [-2.285, 0.69, 0.58 * s], [0, 0, 1.55], [0, 1.02, 0], 'glow');
    panel('halo0', [-2.28, 0.02, 0.62 * s], [1.55, 0, 0], [0, 0, 1.24], 'glow');
    panel('halo1', [3.15, 0.02, 0.58 * s], [3.26, 0, 0], [0, 0, 1.46], 'glow');
  }
  finish();
  const wheels = group('taxi-wheels', (g) => {
    for (const s of [-1, 1]) {
      g.cylinder(0, s * 0.844, 0, 0.362, 0.205, trim, 24);
      g.cylinder(0, s * 0.95, 0, 0.221, 0.013, chrome, 20);
      g.cylinder(0, s * 0.959, 0, 0.168, 0.014, trim, 20);
      for (let i = 0; i < 4; i++) g.box(0, s * 0.97, 0, 0.385, 0.01, 0.033, chrome, (i * Math.PI) / 4);
      g.cylinder(0, s * 0.977, 0, 0.075, 0.015, chrome, 12);
    }
  });
  wheels.parent = taxi;
  // Bake the upright axle into the children. The parent can now roll
  // around Z without tilting the two wheels out of the wheel wells.
  for (const mesh of wheels.getChildMeshes()) mesh.rotation.x = Math.PI / 2;
  wheels.position.set(-1.445, 0.36, 0);
  const front = wheels.clone('front-wheels', taxi);
  front.position.x = 1.445;
  // Other cabs wait beyond the boarding point, sharing the same meshes.
  for (const x of [-40, -46, 11, 17]) {
    const parked = taxi.clone('queue', parent);
    parked.position.set(x, -3.2, 18.33);
  }
  const door = group('taxi-door', (g) => {
    g.roundedBox(-0.49, 0, 0, 0.975, 0.564, 0.053, 0.024, paint);
    g.box(-0.49, 0.495, 0, 0.975, 0.444, 0.038, glass);
    g.box(-0.49, 0.717, 0, 0.97, 0.035, 0.057, trim);
    g.box(-0.49, 0.001, 0.026, 0.97, 0.09, 0.018, trim);
    g.box(-0.727, 0.163, 0.04, 0.173, 0.031, 0.033, chrome);
  });
  door.parent = taxi;
  door.position.set(-0.29, 0.643, 0.906);
  function update(pose) {
    taxi.rotation.y = pose.yaw;
    taxi.position.set(pose.x, -3.2, pose.z);
    wheels.rotation.z = front.rotation.z = -(pose.x + 33) / 0.36;
    door.rotation.y = pose.door * 1.04;
    door.setEnabled(pose.door > 0.005);
  }
  return { root: taxi, update };
}
