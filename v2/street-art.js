// Original storefronts. The street shares a single atlas so a shop sign, the
// window behind it and the illuminated floors above can sit at different depths.
const shops = [
  ['雾 都 现 场', 'LIVE HOUSE', '#ff3865'],
  ['RIVER  09', '江 畔 · 鸡 尾 酒', '#38dcff'],
  ['山 城 老 火 锅', '重 庆 · 鲜 毛 肚', '#ff6731'],
  ['九 街', 'J I U  J I E', '#ffc557'],
  ['蓝 岸  B L U E', '蓝 调 · 音 乐 酒 馆', '#738cff'],
  ['碰 一 杯', 'CRAFT BEER', '#16e9bc'],
  ['半 山 小 馆', '山 城 · 夜 宵', '#ff933e'],
  ['光 影 里', 'ROOFTOP BAR', '#ff4ea0']
];

function randomSource(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function glow(c, x, y, r, color) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(0.4, color.slice(0, 7) + '45');
  g.addColorStop(1, color.slice(0, 7) + '00');
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}

function neon(c, text, x, y, size, color, width) {
  c.save();
  c.font = 'bold ' + size + 'px "PingFang SC",sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.shadowColor = color;
  c.shadowBlur = 24;
  c.fillStyle = color;
  c.fillText(text, x, y, width);
  c.shadowBlur = 7;
  c.fillStyle = '#fff1e2';
  c.fillText(text, x, y, width);
  c.restore();
}

function bar(c, id, rand) {
  const [title, sub, color] = shops[id];
  c.fillStyle = '#100f20';
  c.fillRect(0, 0, 1024, 384);
  const warm = id === 2 || id === 6;
  // Backlit bar, shelves, bottles and pendant lights seen through the glazing.
  const bg = c.createLinearGradient(0, 128, 0, 384);
  [color + '33', '#090d18', warm ? '#ff9c4f' : color + 'c0', '#160f29'].forEach((v, i) =>
    bg.addColorStop(i / 3, v)
  );
  c.fillStyle = bg;
  c.fillRect(0, 128, 1024, 256);
  if (id === 0 || id === 4) {
    for (let x = 0; x < 1024; x += 13) {
      const h = 18 + 104 * Math.sin(x * 0.011) ** 2 * rand();
      c.fillStyle = x % 2 ? color : '#ffadcd';
      c.fillRect(x, 281 - h, 6, h);
    }
    for (let i = 0; i < 38; i++) {
      const x = rand() * 1024,
        y = 238 + rand() * 48;
      c.fillStyle = '#141022';
      c.beginPath();
      c.arc(x, y, 12, 0, Math.PI * 2);
      c.fill();
      c.fillRect(x - 16, y + 8, 32, 74);
    }
  } else if (warm) {
    for (let x = 0; x < 1024; x += 32) {
      c.fillStyle = '#41101a';
      c.fillRect(x, 128, 5, 225);
      c.fillRect(x, 235, 32, 6);
    }
  } else
    for (let i = 0; i < 3; i++) {
      const y = 213 + i * 36;
      for (let j = 0; j < 63; j++) {
        const h = 8 + rand() * 14,
          x = j * 16 + 4;
        c.fillStyle = ['#1b1626', '#804335', '#314350', '#131221'][Math.floor(rand() * 4)];
        c.fillRect(x, y - h, 9, h);
        c.fillRect(x + 3, y - h - 5, 3, 6);
        c.fillStyle = '#ffdaa588';
        c.fillRect(x + 1, y - h * 0.75, 7, h * 0.44);
      }
      c.fillStyle = '#08091a';
      c.fillRect(0, y, 1024, 6);
      c.fillStyle = warm ? '#ffbe6a' : color;
      c.fillRect(0, y + 6, 1024, 2);
    }
  c.fillStyle = '#101021';
  c.fillRect(0, 305, 1024, 78);
  for (let x = 0; x < 1024; x += 9) {
    c.fillStyle = color + '49';
    c.fillRect(x, 310, 4, 74);
  }
  for (let i = 0; i < 8; i++) {
    const x = i * 128 + 64,
      y = 166 + rand() * 28;
    c.fillStyle = '#080a16';
    c.fillRect(x - 1, 128, 2, y - 128);
    glow(c, x, y, 66, '#ff9049');
    c.fillStyle = '#ffe593';
    c.beginPath();
    c.arc(x, y, warm ? 15 : 6, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#100f19';
    c.fillRect(x - 64, 128, 9, 256);
  }
  c.fillStyle = '#080b19';
  c.fillRect(420, 128, 184, 256);
  for (const x of [428, 516]) {
    c.fillStyle = color + '54';
    c.fillRect(x, 149, 80, 231);
    c.fillStyle = '#ffcd8e';
    c.fillRect(x + 38, 257, 3, 53);
  }
  for (let x = 0; x < 1024; x += 128) {
    c.fillStyle = '#b5d5fc13';
    c.beginPath();
    c.moveTo(x + 9, 130);
    c.lineTo(x + 115, 130);
    c.lineTo(x + 9, 314);
    c.fill();
  }
  c.fillStyle = warm ? '#401622' : '#0c1021';
  c.fillRect(0, 0, 1024, 128);
  for (let x = 0; x < 1024; x += 10) {
    c.fillStyle = color + '25';
    c.fillRect(x, 0, 3, 128);
  }
  c.fillStyle = color;
  c.fillRect(4, 4, 1016, 3);
  c.fillRect(4, 120, 1016, 4);
  if (id % 2 === 0) {
    neon(c, title, 367, 65, 80, color, 595);
    neon(c, sub, 829, 66, 34, '#ffac56', 310);
  } else {
    neon(c, title, 512, 49, 76, color, 650);
    neon(c, sub, 512, 103, 26, color, 450);
    for (const x of [146, 878]) {
      for (let n = -5; n <= 5; n++) {
        const h = 17 + Math.sin(n * 1.98) ** 2 * 48;
        c.fillStyle = color;
        c.fillRect(x + n * 12, 64 - h / 2, 5, h);
      }
    }
  }
}

function tower(c, rand) {
  c.fillStyle = '#0b1124';
  c.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 32) {
    c.fillStyle = '#182139';
    c.fillRect(x, 0, 2, 512);
    for (let y = 0; y < 512; y += 32) {
      const r = rand();
      c.fillStyle = r > 0.9 ? '#dbb081' : r > 0.76 ? '#6e94b8' : r > 0.53 ? '#263458' : '#141d32';
      c.fillRect(x + 5, y + 4, 22, 19);
      c.fillStyle = '#0a122875';
      c.fillRect(x + 14, y + 4, 3, 19);
      c.fillRect(x + 4, y + 18, 24, 6);
    }
  }
}

function crown(c, rand) {
  for (let i = 0; i < 85; i++) {
    const a = rand() * Math.PI * 2,
      r = Math.sqrt(rand()) * 184;
    const x = 256 + Math.cos(a) * r,
      y = 252 + Math.sin(a) * r * 0.87;
    for (let j = 0; j < 115; j++) {
      const angle = rand() * Math.PI * 2,
        d = rand() * 61;
      c.fillStyle = ['#081923', '#0f292e', '#173c38', '#24514b', '#336048'][Math.floor(rand() * 5)];
      c.beginPath();
      c.ellipse(
        x + d * Math.cos(angle),
        y + d * Math.sin(angle),
        3 + rand() * 7,
        2 + rand() * 4,
        angle,
        0,
        Math.PI * 2
      );
      c.fill();
    }
  }
  for (let i = 0; i < 145; i++) {
    const x = 256 + (rand() - 0.5) * 356,
      y = 240 + (rand() - 0.5) * 324;
    glow(c, x, y, 13, '#ffae4c');
    c.fillStyle = '#ffe7a2';
    c.fillRect(x - 1, y - 1, 3, 3);
  }
}

export function streetAtlas(B, scene) {
  const tex = new B.DynamicTexture('jiujie-atlas', 2048, scene, true, B.Texture.TRILINEAR_SAMPLINGMODE);
  const c = tex.getContext(),
    rand = randomSource(927);
  const tiles = {};
  function tile(name, x, y, w, h, paint) {
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    paint(c, rand);
    c.restore();
    tiles[name] = [x, y, w, h];
  }
  shops.forEach((_, i) => {
    const x = (i % 2) * 1024,
      y = Math.floor(i / 2) * 384;
    tile('bar' + i, x, y, 1024, 384, () => bar(c, i, rand));
    tiles['sign' + i] = [x, y, 1024, 128];
    tiles['glass' + i] = [x, y + 128, 1024, 256];
  });
  tile('tower', 0, 1536, 512, 512, tower);
  tiles.cord = [1, 1537, 18, 4];
  tile('tree', 512, 1536, 512, 512, crown);
  ['#ff316c', '#36cfff', '#ff9c37', '#20d5aa'].forEach((color, i) =>
    tile('halo' + i, 1024 + i * 128, 1536, 128, 128, () => glow(c, 64, 64, 62, color))
  );
  tile('shade', 1024, 1664, 256, 128, () => {
    c.scale(2, 1);
    glow(c, 64, 64, 63, '#000000');
  });
  tile('taxi', 1280, 1664, 256, 128, () => {
    c.fillStyle = '#ffcf56';
    c.fillRect(0, 0, 256, 128);
    c.fillStyle = '#141323';
    c.font = '900 86px sans-serif';
    c.fillText('TAXI', 23, 97, 210);
  });
  tile('road', 1024, 1792, 512, 256, () => {
    c.fillStyle = '#114984';
    c.fillRect(0, 0, 512, 256);
    c.lineWidth = 7;
    c.strokeStyle = '#fff';
    c.strokeRect(8, 8, 496, 240);
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.font = 'bold 78px sans-serif';
    c.fillText('观音桥', 204, 111);
    c.font = '29px sans-serif';
    c.fillText('GUANYINQIAO', 204, 155);
    c.font = 'bold 80px sans-serif';
    c.fillText('→', 412, 115);
    c.font = '36px sans-serif';
    c.fillText('九 街    JIUJIE', 256, 219);
  });
  tile('loft', 1536, 1536, 512, 128, () => {
    c.fillStyle = '#100f21';
    c.fillRect(0, 0, 512, 128);
    for (let x = 0; x < 512; x += 64) {
      const color = x % 192 ? '#efa265' : '#866ae9';
      glow(c, x + 32, 68, 78, color + 'af');
      c.fillStyle = '#ffedca';
      c.fillRect(x + 14, 12, 37, 3);
      c.fillRect(x + 30, 62, 4, 7);
      c.fillStyle = '#100f1d';
      c.fillRect(x + 11, 78, 42, 44);
      c.fillRect(x, 98, 66, 30);
      for (let i = 0; i < 5; i++) c.fillRect(x, 18 + 4 * i, 64, 2);
    }
  });
  for (const id of [0, 2])
    tile('poster' + id, 1536 + id * 128, 1664, 256, 128, () => {
      c.fillStyle = '#090f25';
      c.fillRect(0, 0, 256, 128);
      const tint = id ? '#ff9337' : '#4b7eff';
      c.strokeStyle = tint;
      c.lineWidth = 2;
      for (let i = 0; i < 5; i++) c.strokeRect(6 + i * 7, 3 + i * 4, 244 - i * 14, 122 - i * 8);
      neon(c, id ? '夜 食' : 'LIVE', 128, 65, 42, tint, 155);
    });
  tile('asphalt', 1536, 1792, 512, 256, () => {
    c.scale(1, 0.5);
    c.fillStyle = '#181925';
    c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 55000; i++) {
      c.fillStyle = rand() > 0.5 ? '#8590be21' : '#06041255';
      c.fillRect(rand() * 512, rand() * 512, 1 + rand() * 4, 1);
    }
  });
  tex.hasAlpha = true;
  tex.update();
  return { tex, tiles };
}

// Batch quads per blend mode. The normal of a shopfront points toward the traffic.
export function streetPanels(B, scene, parent, atlas) {
  const batches = new Map();
  function panel(tile, center, right, up, mode = 'solid') {
    if (!batches.has(mode)) batches.set(mode, { positions: [], indices: [], uvs: [] });
    const { positions, indices, uvs } = batches.get(mode);
    const index = positions.length / 3;
    const [x, y, w, h] = atlas.tiles[tile];
    for (const [u, v] of [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0]
    ]) {
      positions.push(...center.map((n, i) => n + (u - 0.5) * right[i] + (0.5 - v) * up[i]));
      uvs.push((x + 1 + u * (w - 2)) / 2048, 1 - (y + 1 + v * (h - 2)) / 2048);
    }
    indices.push(index, index + 1, index + 2, index, index + 2, index + 3);
  }
  function finish() {
    for (const [mode, attrs] of batches) {
      const name = parent.name + '-' + mode;
      const mat = new B.StandardMaterial(name, scene);
      mat.disableLighting = true;
      mat.backFaceCulling = false;
      mat.emissiveTexture = atlas.tex;
      if (mode !== 'solid' && mode !== 'road') {
        mat.opacityTexture = atlas.tex;
        mat.alpha = mode === 'glow' ? 0.64 : 1;
        if (mode === 'glow') mat.alphaMode = B.Engine.ALPHA_ADD;
        if (mode === 'cutout') mat.transparencyMode = B.Material.MATERIAL_ALPHATEST;
      }
      const mesh = new B.Mesh(name, scene);
      Object.assign(new B.VertexData(), attrs).applyToMesh(mesh);
      mesh.isPickable = false;
      mesh.material = mat;
      mesh.parent = parent;
    }
  }
  return { panel, finish };
}
