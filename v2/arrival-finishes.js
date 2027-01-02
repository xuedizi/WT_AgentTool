// Paint the woven panels and stone inlays once. All repeats of a finish share
// one mesh, including the angled ceiling panels and the stairwell.
function gradient(c, width, height, ...colors) {
  const paint = c.createLinearGradient(0, 0, width, height);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function disc(c, x, y, r, fill, line = 0) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  if (line) {
    c.lineWidth = line;
    c.strokeStyle = fill;
    c.stroke();
  } else {
    c.fillStyle = fill;
    c.fill();
  }
}

function pool(c, x, y, r, color) {
  const paint = c.createRadialGradient(x, y, 0, x, y, r);
  paint.addColorStop(0, color);
  paint.addColorStop(1, color.slice(0, 7) + '00');
  disc(c, x, y, r, paint);
}

function mountains(c, w, h, blue) {
  const sky = blue ? ['#10152f', '#36508c', '#edb478', '#171932'] : ['#3d202a', '#794441', '#f1ad69', '#a7796a'];
  c.fillStyle = gradient(c, 0, h, ...sky);
  c.fillRect(0, 0, w, h);
  const x = w * 0.58,
    y = h * 0.33;
  if (blue) {
    for (let i = 0; i < 120; i++) disc(c, (i * 109) % w, (i * i * 13) % 210, 0.85, '#ffe5c399');
    pool(c, x, y, w * 0.4, '#ffca83cc');
    disc(c, x, y, w * 0.112, '#ffe5a3');
  } else {
    pool(c, w / 2, 0, w * 0.86, '#ffb86177');
  }
  const layers = blue
    ? ['#836179', '#4a4869', '#303557', '#172745']
    : ['#ad6a56', '#86474b', '#552d3c', '#281d30'];
  layers.forEach((color, i) => {
    c.beginPath();
    c.moveTo(0, h);
    for (let j = 0; j <= w; j += 2) {
      const a = (j / w) * (blue ? 10 : 5) + i * 33;
      const wave =
        Math.sin(a) * 0.06 + Math.sin(a * 3.7) * 0.022 + Math.sin(a * 9) * 0.009 + Math.cos(a * 53) * 0.004;
      c.lineTo(
        j,
        h * ((blue ? 0.37 : 0.22) + i * (blue ? 0.125 : 0.194) + wave - Math.cos((j / w) * 6.28) * 0.085)
      );
    }
    c.lineTo(w, h);
    c.fillStyle = gradient(c, 0, h, color, color, blue ? '#171524' : '#422531');
    c.fill();
    c.strokeStyle = blue ? '#ffc37888' : '#ffc37855';
    c.lineWidth = 1.5;
    c.stroke();
  });
  if (!blue) {
    pool(c, w / 2, h, w * 0.76, '#f69d5299');
    for (let i = 0; i < 2100; i++) {
      c.fillStyle = '#ffdd9e44';
      c.fillRect((i * 137.8) % w, (i * i * 13.42) % h, 1, 1);
    }
    return;
  }
  c.fillStyle = gradient(c, 0, h, '#0d1122', '#0d1122', '#163967', '#101022');
  c.fillRect(0, h * 0.73, w, h * 0.27);
  for (let i = 0; i < 120; i++) {
    c.fillStyle = i % 4 ? '#7ba8db55' : '#ffca79ac';
    c.fillRect(x + w * 0.067 * Math.sin(i * 8.71), h * 0.73 + i * h * 0.002, w * 0.065 * Math.cos(i * 2.13), 1.4);
  }
  // Three illuminated storeys reflected in the lake.
  for (let i = 0; i < 3; i++) {
    const roof = w * (0.144 - 0.022 * i),
      top = h * (0.665 - 0.078 * i);
    c.fillStyle = '#160f20';
    c.fillRect(x - roof * 0.62, top, roof * 1.24, h * 0.08);
    c.fillStyle = '#ffca71';
    for (let k = -3; k <= 3; k++)
      c.fillRect(x + (k - 0.39) * roof * 0.16, top + h * 0.018, roof * 0.125, h * 0.034);
    c.beginPath();
    c.moveTo(x - roof, top - h * 0.012);
    c.quadraticCurveTo(x - roof * 0.52, top, x, top - h * 0.073);
    c.quadraticCurveTo(x + roof * 0.52, top, x + roof, top - h * 0.012);
    c.lineTo(x + roof * 0.67, top + h * 0.015);
    c.lineTo(x - roof * 0.67, top + h * 0.015);
    c.fillStyle = '#171327';
    c.fill();
    c.stroke();
  }
}

function moonWindow(c, w, h) {
  c.fillStyle = gradient(c, w, 0, '#1b111a', '#a26841', '#1b111a');
  c.fillRect(0, 0, w, h);
  const r = Math.min(w, h) * 0.44;
  for (const [scale, color] of [
    [1.1, '#f8b364'],
    [1.09, '#231426'],
    [1.04, '#80513b'],
    [1.02, '#ffcf7b']
  ])
    disc(c, w / 2, h / 2, r * scale, color);
  c.save();
  c.beginPath();
  c.arc(w / 2, h / 2, r, 0, Math.PI * 2);
  c.clip();
  mountains(c, w, h, true);
  c.restore();
}

function flutes(c, w, h) {
  c.fillStyle = gradient(c, 0, h, '#f6a55a', '#84422d', '#381f24', '#291722', '#8f4826');
  c.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 16) {
    c.fillStyle = '#170d1bab';
    c.fillRect(x, 0, 7, h);
    c.fillStyle = '#ffc67355';
    c.fillRect(x + 7, 0, 2, h);
  }
  pool(c, w / 2, h * 0.4, w * 0.54, '#ff9e4144');
}

function lattice(c, w, h) {
  c.fillStyle = gradient(c, 0, h, '#8a4328', '#23121a', '#1d1020', '#7b4029');
  c.fillRect(0, 0, w, h);
  pool(c, 0, h / 2, w * 0.85, '#ff934655');
  pool(c, w, h / 2, w * 0.85, '#ff934655');
  c.rotate(Math.PI / 4);
  c.strokeStyle = '#9c633e';
  c.lineWidth = 1.7;
  for (let i = 0; i < w + h; i += 32)
    for (let j = -w; j < h; j += 32) {
      c.strokeRect(i, j, 32, 32);
      c.strokeRect(i + 8, j + 8, 32, 32);
    }
}

function canopy(c, w, h) {
  c.fillStyle = '#291322';
  c.fillRect(0, 0, w, h);
  for (let y = h; y >= 0; y -= 32)
    for (let x = y % 64 ? 0 : -32; x <= w; x += 64) {
      const shade = c.createRadialGradient(x, y, 3, x, y, 43);
      shade.addColorStop(0, '#211423');
      shade.addColorStop(0.76, '#66404a');
      shade.addColorStop(1, '#cfab94');
      disc(c, x, y, 43, shade);
      for (let i = 0; i < 16; i++) {
        const angle = (i * Math.PI) / 16;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + 42 * Math.cos(angle), y + 42 * Math.sin(angle));
        c.strokeStyle = '#ffc58322';
        c.lineWidth = 1;
        c.stroke();
      }
    }
}

function inlay(c, w, h) {
  c.fillStyle = gradient(c, w, 0, '#6b382d', '#1b1623', '#342633', '#1b1623', '#6b382d');
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 4; i++) {
    c.fillStyle = '#08091688';
    c.fillRect(0, (i * h) / 4, w, 2);
    c.fillRect((i * w) / 4, 0, 2, h);
  }
  for (const x of [0, w]) {
    pool(c, x, h / 2, w * 0.3, '#ffa55266');
    for (const d of [42, 49, 60]) {
      c.fillStyle = '#dca05d';
      c.fillRect(Math.abs(x - d), 0, d === 49 ? 5 : 2, h);
    }
  }
  pool(c, w / 2, 0, w * 0.36, '#428dd255');
  pool(c, w / 2, h, w * 0.36, '#428dd255');
  c.translate(w / 2, h / 2);
  for (const r of [132, 141, 158]) disc(c, 0, 0, r, '#d59958', 2);
  for (let i = 0; i < 24; i++) {
    c.rotate(Math.PI / 12);
    c.beginPath();
    c.moveTo(-5, 38);
    c.lineTo(0, 128);
    c.lineTo(5, 38);
    c.closePath();
    c.stroke();
  }
}

function onyx(c, w, h) {
  c.fillStyle = gradient(c, 0, h, '#e3a463', '#795239', '#56352c', '#a16845');
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 300; i++) {
    c.beginPath();
    for (let x = 0; x <= w; x += 2) {
      const t = x / 57 + i * 0.013;
      const fold = Math.sin(t) * 24 + Math.sin(t * 2.3) * 12 + Math.cos(t * 6.8) * 4 + Math.sin(t * 26) * 1.6;
      c.lineTo(x, i - 82 + fold);
    }
    c.strokeStyle = i % 7 ? '#ffddaa2a' : '#502a1d6b';
    c.stroke();
  }
}

function sign(c, w, h) {
  c.fillStyle = gradient(c, 0, h, '#1b0f1b', '#562a1d', '#32191f', '#110d19');
  c.fillRect(0, 0, w, h);
  c.textAlign = 'center';
  c.fillStyle = '#ffe5a3';
  c.shadowColor = '#ff9630';
  c.shadowBlur = 12;
  c.font = '600 122px "Songti SC","STSong",serif';
  c.fillText('今 夜 有 约', w / 2, 155);
  c.font = '30px Georgia,serif';
  c.fillText('P R I V A T E     K T V', w / 2, 218);
  for (const s of [-1, 1]) {
    c.fillRect(w / 2 + 155 * s, 206, 88 * s, 2);
    disc(c, w / 2 + 260 * s, 207, 4, '#ffcf86');
  }
}

const finishes = {
  flutes: [256, 512, flutes],
  lattice: [256, 512, lattice],
  canopy: [512, 256, canopy],
  inlay: [512, 512, inlay],
  sign: [1024, 256, sign],
  window: [512, 512, moonWindow],
  silk: [256, 512, mountains],
  onyx: [512, 128, onyx],
  glow: [128, 128, (c) => pool(c, 64, 64, 64, '#ff902f')],
  blue: [128, 128, (c) => pool(c, 64, 64, 64, '#389dff')]
};

export function paintPanels(B, scene, root, panels) {
  for (const [kind, faces] of Object.entries(panels)) {
    const [width, height, paint] = finishes[kind];
    const name = 'arrival-' + kind;
    const tex = new B.DynamicTexture(name, { width, height }, scene, true, B.Texture.TRILINEAR_SAMPLINGMODE);
    paint(tex.getContext(), width, height);
    tex.update();
    const material = new B.StandardMaterial(name, scene);
    material.disableLighting = true;
    material.backFaceCulling = false;
    material.emissiveTexture = tex;
    if (kind === 'glow' || kind === 'blue') {
      tex.hasAlpha = true;
      tex.wrapU = tex.wrapV = B.Texture.CLAMP_ADDRESSMODE;
      material.opacityTexture = tex;
      material.alphaMode = B.Engine.ALPHA_ADD;
      material.alpha = kind === 'blue' ? 0.63 : 0.22;
    }
    const data = new B.VertexData();
    data.positions = [];
    data.indices = [];
    data.uvs = [];
    for (const face of faces) {
      const n = data.positions.length / 3;
      data.positions.push(...face.flat());
      data.indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
      data.uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    }
    const mesh = new B.Mesh(name, scene);
    data.applyToMesh(mesh);
    mesh.parent = root;
    mesh.material = material;
    mesh.isPickable = false;
  }
}
