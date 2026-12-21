import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { Reflector } from 'three/addons/objects/Reflector.js'
import {
  paint,
  grad,
  lattice,
  stone,
  landscape,
  silk,
  feather,
  random,
} from './art.js'
const { PI, sin, cos } = Math,
  tau = 2 * PI
const sides = [-1, 1],
  v = (...a) => new T.Vector3(...a)
const model = new T.Group()
model.name = '今夜有约'
const std = (color, roughness = 0.46, metalness = 0.08, map = null) =>
  new T.MeshStandardMaterial({ color, map, roughness, metalness })
const lit = (color, map = null) =>
  new T.MeshBasicMaterial({ color, map, side: T.DoubleSide })
const black = std(0x18131d, 0.24, 0.45),
  wood = std(0x3c2020, 0.3, 0.22),
  oak = std(0x2b1820, 0.37, 0.24)
const gold = std(0xeab168, 0.24, 0.82),
  bronze = std(0x98623f, 0.28, 0.72),
  glass = std(0x101122, 0.13, 0.68),
  ivory = std(0xe2c6ab, 0.8, 0)
const led = lit(0xffcd80),
  white = lit(0xfff4d7),
  azure = lit(0x8cdcff),
  trim = lit(0xe39e59)
const mar = std(0xeac79b, 0.19, 0.12, stone),
  pattern = std(0xe6ab6e, 0.51, 0.17, lattice)
const scroll = lit(0xaa888a, silk),
  cloud = lit(0xc7b9d5, feather)
const sky = landscape(),
  sunset = landscape(true),
  screen = lit(0xffffff, sky)
const env = paint(1024, 512, (c, w, h) => {
  c.fillStyle = grad(
    c,
    0,
    h,
    '#c59985',
    '#63546a',
    '#4c3135',
    '#25151c',
    '#634136',
  )
  c.fillRect(0, 0, w, h)
  for (let i = 0; i < 32; i++) {
    c.fillStyle = i % 3 ? '#ffe3ba' : '#9bcdff'
    c.fillRect(i * 32, 90 + random() * 110, random() * 12, 168)
  }
  for (let i = 0; i < 6; i++) {
    c.fillStyle = '#fff1db'
    c.fillRect(0, 75 + i * 9, 1024, 3)
  }
})
env.mapping = T.EquirectangularReflectionMapping
const batch = new Map(),
  geos = new Map()
function geo(key, gen) {
  if (!geos.has(key)) geos.set(key, gen())
  return geos.get(key)
}
const cube = new T.BoxGeometry(),
  plane = new T.PlaneGeometry(),
  sphere = new T.SphereGeometry(1, 16, 10)
let section = '主体'
function add(g, m, x, y, z, a = 0, b = 0, d = 0, w = 1, h = 1, l = 1) {
  const id = section + ' ' + g.id + ' ' + m.id
  if (!batch.has(id)) batch.set(id, { g, m, section, mats: [] })
  const t = new T.Matrix4().compose(
    v(x, y, z),
    new T.Quaternion().setFromEuler(new T.Euler(a, b, d, 'YXZ')),
    v(w, h, l),
  )
  batch.get(id).mats.push(t)
}
function box(x, y, z, w, h, d, m, r = 0, a = 0, b = 0, t = 0) {
  if (!r) add(cube, m, x, y, z, a, b, t, w, h, d)
  else
    add(
      geo(
        [w, h, d, r].join(),
        () => new RoundedBoxGeometry(w, h, d, r > 0.13 ? 3 : 1, r),
      ),
      m,
      x,
      y,
      z,
      a,
      b,
      t,
    )
}
function rect(x, y, z, w, h, m, a = 0, b = 0) {
  add(plane, m, x, y, z, a, b, 0, w, h, 1)
}
function cyl(x, y, z, r, h, m, ratio = 1, a = 0, b = 0, t = 0) {
  add(
    geo('c' + ratio, () => new T.CylinderGeometry(ratio, 1, 1, 24)),
    m,
    x,
    y,
    z,
    a,
    b,
    t,
    r,
    h,
    r,
  )
}
function orb(x, y, z, r, m, height = r, depth = r) {
  add(sphere, m, x, y, z, 0, 0, 0, r, height, depth)
}
function ring(x, y, z, r, t, m, a = 0) {
  add(
    geo('ring' + r + ',' + t, () => new T.TorusGeometry(r, t, 8, 96)),
    m,
    x,
    y,
    z,
    a,
  )
}
function rod(x, y, z, X, Y, Z, r, m) {
  const e = new T.Euler().setFromQuaternion(
    new T.Quaternion().setFromUnitVectors(
      v(0, 1, 0),
      v(X - x, Y - y, Z - z).normalize(),
    ),
    'YXZ',
  )
  cyl(
    (X + x) / 2,
    (Y + y) / 2,
    (Z + z) / 2,
    r,
    v(X - x, Y - y, Z - z).length(),
    m,
    1,
    e.x,
    e.y,
    e.z,
  )
}
function flush() {
  const groups = new Map()
  for (const { g, m, mats, section } of batch.values()) {
    if (!groups.has(section)) {
      const group = new T.Group()
      group.name = section
      model.add(group)
      groups.set(section, group)
    }
    const mesh = new T.InstancedMesh(g, m, mats.length)
    mats.forEach((mat, i) => mesh.setMatrixAt(i, mat))
    groups.get(section).add(mesh)
  }
  batch.clear()
}
const falloff = paint(256, 256, (c, w, h) => {
  const g = c.createRadialGradient(128, 128, 0, 128, 128, 127)
  ;['#fff', '#ffffffa0', '#ffffff49', '#ffffff13', '#ffffff00'].forEach(
    (a, i) => g.addColorStop([0, 0.16, 0.38, 0.67, 1][i], a),
  )
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
})
const wash = (color, opacity = 0.7, shadow = false) =>
  new T.MeshBasicMaterial({
    color,
    map: falloff,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: shadow ? T.NormalBlending : T.AdditiveBlending,
  })
const shade = wash(0x09030a, 0.98, true),
  honey = wash(0xff9935, 0.74),
  blue = wash(0x298eff, 0.88)
const fx = new T.Group()
function halo(x, y, z, size, color = 0xffb453, strength = 0.65) {
  const mat = new T.SpriteMaterial({
    map: falloff,
    color,
    opacity: strength,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  })
  const s = new T.Sprite(mat)
  s.position.set(x, y, z)
  s.scale.set(size, size, 1)
  fx.add(s)
  return s
}
function floor() {
  const tile = std(0x584858, 0.25, 0.42, stone)
  box(0, -0.12, 4, 16, 0.23, 40, tile)
  for (let x = -8; x <= 8; x += 2) box(x, 0.001, 4, 0.012, 0.003, 40, bronze)
  for (let z = -16; z <= 24; z += 2) box(0, 0.001, z, 16, 0.003, 0.012, bronze)
  for (let s of sides)
    for (let x of [2.24, 2.31, 5.75, 7.48])
      box(x * s, 0.005, 4, 0.026, 0.008, 40, gold)
  for (let z of [-6, 2, 10]) {
    for (let r of [1.54, 1.61, 1.77]) ring(0, 0.014, z, r, 0.012, gold, PI / 2)
    for (let j = 0; j < 24; j++) {
      const a = (j * PI) / 12
      for (let s of sides) {
        let b = a + (PI / 24) * s
        rod(
          0.55 * cos(a),
          0.02,
          z + 0.55 * sin(a),
          1.47 * cos(b),
          0.02,
          z + 1.47 * sin(b),
          0.009,
          bronze,
        )
      }
    }
  }
  const mirror = new Reflector(new T.PlaneGeometry(16, 40), {
    textureWidth: 960,
    textureHeight: 640,
    multisample: 0,
    clipBias: 0.002,
  })
  mirror.rotation.x = -PI / 2
  mirror.position.set(0, 0, 4)
  mirror.material.fragmentShader = mirror.material.fragmentShader.replace(
    'gl_FragColor = vec4( blendOverlay( base.rgb, color ), 1.0 );',
    `
 vec2 q=vUv.xy/vUv.w;
 vec2 d=vec2(.0013,.0024);
 vec3 b=base.rgb*0.36;
 b+=.16*(texture2D(tDiffuse,q+d).rgb+texture2D(tDiffuse,q-d).rgb+texture2D(tDiffuse,q+vec2(d.x,-d.y)).rgb+texture2D(tDiffuse,q+vec2(-d.x,d.y)).rgb);
 gl_FragColor = vec4(b,0.32);`,
  )
  mirror.material.transparent = true
  mirror.material.depthWrite = false
  mirror.renderOrder = -3
  fx.add(mirror)
}
function hall() {
  section = '天字厅 · 木作与壁屏'
  box(0, 12.13, 4, 16, 0.25, 40, black)
  box(0, 6, -16.15, 16, 12, 0.3, oak)
  for (const s of sides) {
    box(8.1 * s, 6, 4, 0.2, 12, 40, oak)
    for (let y of [0.14, 0.47, 8.74, 9.3, 11.74]) {
      box(7.68 * s, y, 0, 0.6, 0.24, 32, wood)
      box(7.354 * s, y + 0.08, 0, 0.06, 0.042, 32, led)
    }
    for (let i = 0; i < 8; i++) {
      let z = -14 + 4 * i
      box(s * 7.87, 4.6, z, 0.22, 8.4, 3.87, glass)
      if (i % 2) {
        rect(s * 7.741, 4.65, z, 2.85, 7.97, scroll, 0, (-s * PI) / 2)
        for (let d of sides)
          box(s * 7.7, 4.65, z + d * 1.45, 0.15, 8, 0.046, gold)
      } else {
        for (let j = 0; j < 21; j++)
          box(s * 7.66, 2.56, z + (j - 10) * 0.15, 0.16, 4.36, 0.074, wood)
        for (let y of [5.68, 7.56])
          rect(s * 7.69, y, z, 3.18, 1.89, pattern, 0, (-s * PI) / 2)
        box(7.55 * s, 4.72, z, 0.32, 0.19, 3.5, gold)
      }
      let p = z - 2
      box(s * 7.56, 6, p, 0.85, 12, 0.6, wood, 0.055)
      for (const d of sides) {
        box(s * 7.15, 5, p + 0.254 * d, 0.15, 10, 0.044, gold)
        box(s * 7.25, 4.72, p + 0.345 * d, 0.056, 8.34, 0.03, trim)
      }
      box(s * 7.15, 4.9, p, 0.12, 9.8, 0.32, oak)
      for (let h of [0.32, 8.58, 8.82, 9.02]) {
        box(s * 7.51, h, p, 1, 0.14, 0.82, bronze)
        box(s * 7.51, h + 0.094, p, 1.04, 0.042, 0.86, led)
      }
      for (let y of [0.68, 8.43]) {
        rect(s * 7.048, y, p, 3.3, 4.6, honey, 0, (-s * PI) / 2)
        halo(s * 7, y, p, 1.08)
      }
    }
  }
  section = '悬挂天幕 · 灯架'
  for (let i = 0; i < 7; i++) {
    let z = -10 + i * 4
    box(0, 11.6, z - 2, 15.5, 0.36, 0.36, wood)
    for (let s of sides) {
      let a = s * -0.325
      const g = geo('canopy' + s, () => {
        let g = new T.PlaneGeometry(6.2, 3.58, 48, 28)
        const pos = g.attributes.position
        for (let k = 0; k < pos.count; k++) {
          let x = pos.getX(k),
            y = pos.getY(k)
          pos.setZ(k, 0.43 * cos((PI * x) / 6.2) + 0.25 * cos((PI * y) / 3.58))
        }
        g.computeVertexNormals()
        g.rotateX(PI / 2)
        g.rotateZ(a)
        return g
      })
      // Soft curved LED canopy, suspended below the truss
      add(g, cloud, s * 3.43, 10.35, z)
      rod(s * 0.34, 11.25, z - 2, s * 6.96, 9.01, z - 2, 0.18, oak)
      rod(s * 0.34, 11.08, z - 2, s * 6.96, 8.84, z - 2, 0.036, gold)
      for (let x of [0.46, 6.4]) {
        let y = x > 2 ? 9.29 : 11.31
        box(x * s, y, z, 0.15, 0.18, 4, bronze)
        box(x * s, y - 0.11, z, 0.048, 0.04, 4, led)
      }
      for (let j = 0; j < 9; j++) {
        let x = 1.46 + j * 0.43,
          y = 10.69 - j * 0.144
        cyl(s * x, y, z - 2, 0.084, 0.16, black)
        cyl(s * x, y - 0.092, z - 2, 0.057, 0.03, j % 3 ? led : white)
        if (!(j % 4)) halo(s * x, y - 0.13, z - 2, 0.82)
      }
      box(s * 5.87, 9.1, z - 2, 0.5, 0.52, 0.47, black, 0.05)
      cyl(s * 5.87, 8.79, z - 2, 0.216, 0.37, black, 1.22, 0, 0, -s * 0.35)
      cyl(s * 5.81, 8.59, z - 2, 0.18, 0.028, azure, 1, 0, 0, -s * 0.35)
      halo(s * 5.78, 8.55, z - 2, 2.55, 0x479eff, 0.95)
    }
    box(0, 11.56, z, 0.74, 0.15, 3.8, glass)
    cyl(0, 11.13, z, 0.24, 0.52, black)
    orb(0, 10.89, z, 0.17, white, 0.025)
    halo(0, 10.84, z, 1.3)
  }
}
function stage() {
  section = '舞台 · 山水长卷'
  for (let i = 0; i < 5; i++) {
    let w = 6.4 + i * 0.44,
      z = -9.4 - i * 0.39,
      y = 0.178 * (i + 1)
    box(0, y / 2, z - 0.23, w, y, 0.49, black, 0.035)
    box(0, y - 0.045, z + 0.024, w, 0.025, 0.02, led)
  }
  box(0, 0.45, -13.63, 15.8, 0.9, 4.78, black)
  box(0, 0.914, -13.63, 15.8, 0.028, 4.78, glass)
  box(0, 5.92, -15.7, 11.55, 10.15, 0.3, bronze)
  rect(0, 5.93, -15.52, 11.32, 9.92, screen)
  for (let s of sides) {
    for (let i = 0; i < 17; i++) {
      let x = s * (5.62 + 0.144 * i)
      cyl(
        x,
        6.28,
        -15.31 + 0.21 * cos(i * 1.8),
        0.184,
        10.76,
        i % 2 ? wood : oak,
      )
    }
    box(5.66 * s, 5.94, -15, 0.07, 9.97, 0.06, led)
    for (let i = 0; i < 5; i++) {
      box(
        s * 6.25,
        7.4 - i * 0.41,
        -12.3,
        0.94,
        0.39,
        0.83,
        black,
        0.052,
        i * 0.06,
      )
      for (let j = 0; j < 5; j++)
        box(
          s * 6.25,
          7.4 - i * 0.41 + 0.052 * (j - 2),
          -11.882,
          0.801,
          0.016,
          0.019,
          glass,
        )
      box(s * 6.25, 7.33 - i * 0.41, -11.864, 0.088, 0.036, 0.014, bronze)
    }
    rod(s * 6.25, 7.65, -12.3, s * 6.25, 11.9, -12.3, 0.031, black)
    for (let i = 0; i < 4; i++) {
      let x = (1.1 + i * 1.33) * s
      cyl(x, 10.53, -12.5, 0.185, 0.44, black)
      orb(x, 10.3, -12.5, 0.14, azure, 0.06)
      halo(x, 10.26, -12.5, 1.6, 0x66acff)
      cyl(x, 1.08, -14.75, 0.18, 0.31, black)
      cyl(x, 1.239, -14.75, 0.154, 0.02, azure)
      halo(x, 1.25, -14.75, 1.75, 0x5bc9ff)
    }
  }
}
const label = std(
  0xffe6b0,
  0.4,
  0.28,
  paint(512, 112, (c, w, h) => {
    c.fillStyle = '#ffe7c2'
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#543734'
    c.font = '35px "Songti SC",serif'
    c.textAlign = 'center'
    for (let i = 0; i < 3; i++) c.fillText('今夜有约', i * 171 + 85, 78)
    c.fillStyle = '#8e5023'
    for (let k of [6, 14, 96, 104]) c.fillRect(0, k, w, 2)
  }),
)
const velvet = std(0xa65136, 0.76, 0),
  linen = std(0xffd8a0, 0.92, 0, lattice)
const bottles = [
  std(0x216047, 0.16, 0.28),
  std(0x8b3712, 0.19, 0.25),
  std(0x371325, 0.17, 0.38),
]
function bottle(x, y, z, j) {
  let m = bottles[j % 3]
  cyl(x, y + 0.152, z, 0.09, 0.304, m)
  cyl(x, y + 0.344, z, 0.09, 0.08, m, 0.39)
  cyl(x, y + 0.427, z, 0.035, 0.12, m)
  cyl(x, y + 0.488, z, 0.041, 0.07, gold)
  cyl(x, y + 0.168, z, 0.092, 0.122, label)
  cyl(x, y + 0.213, z, 0.094, 0.013, bronze)
}
function tables(x, z, s, index) {
  rect(x, 0.016, z, 3.41, 5.51, shade, -PI / 2)
  box(x, 0.17, z, 1.14, 0.26, 2.34, oak, 0.087)
  box(x, 0.257, z, 1.17, 0.034, 2.35, led, 0.014)
  box(x, 0.435, z, 1.02, 0.34, 2.13, bronze, 0.076)
  box(x, 0.611, z, 1.42, 0.062, 2.57, gold, 0.03)
  box(x, 0.714, z, 1.51, 0.16, 2.66, mar, 0.078)
  for (let j = 0; j < 3; j++) {
    let p = z + (j - 1) * 0.66
    rect(x, 0.798, p, 1.42, 1.12, shade, -PI / 2)
    if (index === 3 || (index === 0 && s > 0)) {
      box(x, 0.867, p, 0.48, 0.156, 0.42, black, 0.044)
      box(x, 0.946, p, 0.45, 0.022, 0.4, gold)
      bottle(x, 0.96, p, index + j)
      for (let d of sides) {
        const curve = new T.CatmullRomCurve3([
          v(0, 0.975, 0),
          v(0, 1.07, d * 0.237),
          v(0, 1.29, d * 0.238),
          v(0, 1.74, 0),
        ])
        add(
          geo('drop' + d, () => new T.TubeGeometry(curve, 24, 0.039, 8, false)),
          led,
          x,
          0,
          p,
        )
        add(
          geo('case' + d, () => new T.TubeGeometry(curve, 24, 0.056, 8, false)),
          gold,
          x + 0.045 * s,
          0,
          p,
        )
      }
      halo(x - 0.085 * s, 1.51, p, 1.14, 0xffac32, 0.49)
    } else {
      bottle(x + 0.11 * s, 0.795, p, j + index)
      for (let d of sides) {
        let a = x - 0.32 * s,
          b = p + d * 0.16
        cyl(a, 0.809, b, 0.076, 0.019, gold)
        cyl(a, 0.876, b, 0.012, 0.13, bronze)
        cyl(a, 0.983, b, 0.044, 0.102, j % 2 ? velvet : gold, 1.84)
        cyl(a, 1.034, b, 0.083, 0.009, led)
      }
    }
  }
  if (index === 1 || index === 2) {
    const p = z + 1.05
    cyl(x, 0.83, p, 0.187, 0.06, bronze)
    cyl(x, 1.012, p, 0.124, 0.356, led, 0.87)
    cyl(x, 1.204, p, 0.13, 0.038, gold)
    halo(x, 1.04, p, 1.45)
  }
}
function lounge() {
  section = '会客区 · 沙发与酒桌'
  for (let s of sides)
    for (let i = 0; i < 5; i++) {
      let z = -6.3 + i * 4.13,
        x = s * 5.4
      rect(x, 0.015, z, 4.4, 6.1, shade, -PI / 2)
      box(x, 0.19, z, 1.71, 0.33, 4, oak, 0.11)
      box(x, 0.251, z, 1.74, 0.042, 3.97, gold, 0.016)
      box(x + 0.7 * s, 0.84, z, 0.42, 1.46, 3.99, wood, 0.18)
      for (let j = -1; j <= 1; j++) {
        let p = z + j * 1.19
        box(x - s * 0.13, 0.471, p, 1.42, 0.417, 1.184, ivory, 0.157)
        box(
          x + s * 0.46,
          1.023,
          p,
          0.45,
          1.148,
          1.189,
          ivory,
          0.172,
          0,
          0,
          -s * 0.169,
        )
        if (j) {
          rect(x, 0.683, p + j * 0.05, 0.95, 1.24, shade, -PI / 2)
          box(
            x + 0.045 * s,
            0.998,
            p + j * 0.05,
            0.32,
            0.739,
            0.732,
            (i + j) % 3 ? linen : velvet,
            0.151,
            j * 0.63,
            0.03,
            -s * 0.32,
          )
        }
      }
      for (let d of sides) {
        box(x, 0.713, z + d * 1.884, 1.84, 0.957, 0.298, wood, 0.143)
        box(x, 0.743, z + d * 1.863, 1.86, 0.974, 0.243, gold, 0.121)
        box(x, 0.77, z + d * 1.829, 1.84, 0.998, 0.254, ivory, 0.124)
      }
      tables(s * 3.22, z, s, i)
      rect(s * 4.1, 0.018, z, 5.6, 5.6, i % 2 ? honey : blue, -PI / 2)
    }
}
const felt = std(0x626076, 0.93, 0)
function moonGate() {
  section = '月洞 · 休闲区'
  const y0 = 3.74,
    R = 4.45,
    z0 = 15.3,
    a = Math.asin(y0 / R)
  // A single opening intersects the finished floor
  let shape = new T.Shape()
  shape.moveTo(-8, 0)
  shape.lineTo(-Math.sqrt(R * R - y0 * y0), 0)
  shape.absarc(0, y0, R, PI + a, -a, true)
  shape.lineTo(8, 0)
  shape.lineTo(8, 12)
  shape.lineTo(-8, 12)
  shape.closePath()
  const wall = new T.ExtrudeGeometry(shape, {
    depth: 0.42,
    bevelEnabled: false,
    curveSegments: 72,
  })
  const uv = wall.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 5, uv.getY(i) / 6)
  stone.wrapS = stone.wrapT = T.MirroredRepeatWrapping
  add(wall, std(0xbb8d58, 0.36, 0.35, stone), 0, 0, z0)
  function arch(z, r, t, m) {
    const angle = Math.asin(y0 / r)
    add(
      geo('arch' + r, () => new T.TorusGeometry(r, t, 10, 100, PI + 2 * angle)),
      m,
      0,
      y0,
      z,
      0,
      0,
      -angle,
    )
  }
  for (let k of [0, 0.39]) {
    arch(z0 + k, R, 0.18, bronze)
    arch(z0 + k, R - 0.172, 0.033, led)
    arch(z0 + k, R + 0.204, 0.039, gold)
  }
  box(0, 6, 24.15, 16, 12, 0.3, wood)
  box(0, 8.67, 19.86, 16, 0.3, 8.24, glass)
  for (let s of sides) {
    box(s * 6.1, 4.5, 15.51, 0.59, 9, 0.95, glass)
    for (let j = 0; j < 6; j++) {
      const z = 16.64 + j * 1.33
      box(7.84 * s, 4.26, z, 0.23, 8.4, 1.29, wood)
      box(7.58 * s, 4.26, z - 0.65, 0.42, 8.4, 0.12, bronze)
      box(7.55 * s, 4.26, z - 0.51, 0.19, 8.4, 0.046, led)
    }
    for (let j = 0; j < 4; j++)
      rect(s * (3.5 + j * 1.23), 4.2, 23.96, 1.12, 7.96, scroll)
    box(s * 1.32, 2.29, 23.8, 2.56, 4.58, 0.21, oak)
    box(s * 1.32, 2.29, 23.679, 2.21, 4.27, 0.05, pattern)
    cyl(s * 0.16, 2.1, 23.5, 0.04, 0.91, gold)
    for (let j = 0; j < 2; j++) {
      let x = s * (5.42 + j * 1.29)
      halo(x, 0.33, 16.16, 2.33)
      rect(x, 0.015, 16.33, 3, 4, honey, -PI / 2)
    }
  }
  const sign = paint(1024, 256, (c, w, h) => {
    c.fillStyle = '#190f17'
    c.fillRect(0, 0, w, h)
    c.strokeStyle = '#ddaf70'
    c.lineWidth = 4
    c.strokeRect(12, 12, 1000, 232)
    c.fillStyle = '#ffe3a3'
    c.textAlign = 'center'
    c.font = '146px "Songti SC", serif'
    c.fillText('今 夜 有 约', 512, 173)
  })
  rect(0, 5.68, 23.66, 5.46, 1.365, lit(0xffffff, sign), 0, PI)
  ring(0, 2.25, 23.56, 1.066, 0.06, gold)
  ring(0, 2.25, 23.56, 1.17, 0.02, led)
  let z = 19.1
  for (let s of sides)
    for (let d of sides)
      cyl(s * 1.42, 0.48, z + d * 0.58, 0.129, 0.91, gold, 1.47)
  box(0, 0.82, z, 3.8, 0.34, 2.07, bronze, 0.099)
  box(0, 0.96, z, 3.84, 0.04, 2.09, led, 0.019)
  box(0, 1, z, 3.83, 0.09, 2.06, felt)
  for (let s of sides) {
    box(s * 1.837, 1.073, z, 0.15, 0.183, 2.11, oak, 0.05)
    box(0, 1.073, z + s * 0.962, 3.72, 0.183, 0.14, oak, 0.05)
    for (let j = -1; j <= 1; j++)
      cyl(j * 1.711, 1.056, z + s * 0.873, 0.083, 0.029, black)
  }
  const balls = [velvet, ivory, bronze, black, wood, gold, azure]
  for (let j = 0; j < 5; j++)
    for (let i = 0; i <= j; i++)
      orb(
        -0.54 - j * 0.092,
        1.099,
        z + (i - j / 2) * 0.108,
        0.053,
        balls[(j + i * 3) % 7],
      )
  orb(0.8, 1.099, z, 0.053, ivory)
  for (let s of sides)
    rod(0.1, 1.084, z + s * 0.36, 1.62, 1.084, z + s * 0.18, 0.015, gold)
  rect(0, 0.015, z, 7, 4, shade, -PI / 2)
  for (let s of sides) rod(s * 1.39, 4.4, z, s * 1.39, 8.6, z, 0.015, gold)
  for (let j = 0; j < 2; j++) {
    let y = 4.24 + j * 0.58
    box(0, y, z, 4.02, 0.54, 1.01, led, 0.264)
    box(0, y + 0.225, z, 3.87, 0.041, 0.884, bronze, 0.02)
    for (let k = -18; k <= 18; k++) {
      const r = 0.253,
        dz = 0.25
      const rib = geo('rib', () => {
        const path = []
        for (let s of sides)
          for (let n = 0; n <= 16; n++) {
            const angle = (s === -1 ? PI / 2 : -PI / 2) + (PI * n) / 16
            path.push(v(0, r * sin(angle), s * dz + r * cos(angle)))
          }
        return new T.TubeGeometry(
          new T.CatmullRomCurve3(path, true),
          48,
          0.009,
          5,
          true,
        )
      })
      add(rib, bronze, k * 0.092, y, z)
    }
    if (!j)
      for (let k = -2; k <= 2; k++) {
        cyl(k * 0.696, y - 0.315, z, 0.088, 0.1, white)
        cyl(k * 0.696, y - 0.349, z, 0.093, 0.011, gold)
        halo(k * 0.696, y - 0.37, z, 0.72, 0xffedb6, 0.85)
      }
    for (let s of sides) halo(s, y, z, 0.99)
  }
}
const beams = [],
  spots = []
function lighting(scene) {
  scene.environment = env
  scene.environmentIntensity = 0.79
  const hemi = new T.HemisphereLight(0xffebde, 0xcbb5ee, 0.54)
  scene.add(hemi)
  const sun = new T.DirectionalLight(0xffdfc2, 0.86)
  sun.position.set(3, 8, 5)
  scene.add(sun)
  function lamp(x, y, z, col, p, r) {
    const l = new T.PointLight(col, p, r, 2)
    l.position.set(x, y, z)
    scene.add(l)
    return l
  }
  lamp(0, 3.3, 19, 0xffba70, 62, 10)
  for (let s of sides)
    for (let i = 0; i < 3; i++)
      lamp(s * 4.6, 3.44, -6 + i * 8.3, 0xffbb78, 21, 7.4)
  const shaft = paint(128, 256, (c, w, h) => {
    c.fillStyle = grad(
      c,
      0,
      h,
      '#ffffffed',
      '#ffffff33',
      '#ffffff15',
      '#ffffff00',
    )
    c.fillRect(0, 0, w, h)
  })
  const beamMat = new T.MeshBasicMaterial({
    map: shaft,
    transparent: true,
    opacity: 0.25,
    color: 0x2c83ff,
    blending: T.AdditiveBlending,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const tube = new T.CylinderGeometry(0.054, 1.02, 11.5, 24, 1, true).translate(
    0,
    -5.75,
    0,
  )
  for (let s of sides) {
    for (let i = 0; i < 6; i++) {
      const m = new T.Mesh(tube, beamMat)
      m.position.set(s * 5.8, 8.6, -8 + i * 4)
      fx.add(m)
      beams.push({ s, i, m })
    }
    spots.push(
      lamp(s * 3.4, 2, -9.1, 0x266dff, 86, 11),
      lamp(s * 4, 1.85, 4, 0x266dff, 38, 6),
    )
  }
  const particles = new T.BufferGeometry()
  particles.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      Array.from({ length: 660 }, () => [
        (random() - 0.5) * 13,
        random() * 10,
        random() * 23 - 14,
      ]).flat(),
      3,
    ),
  )
  const dust = new T.Points(
    particles,
    new T.PointsMaterial({
      color: 0xffdf97,
      size: 0.036,
      transparent: true,
      opacity: 0.67,
      map: falloff,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  )
  fx.add(dust)
  return {
    animate(t) {
      for (const { s, i, m } of beams)
        m.rotation.set(
          0.16 * sin(t * 0.32 + i * 3),
          0,
          -s * (0.44 + 0.31 * sin(t * 0.43 + i * 1.9)),
        )
      dust.position.y = sin(t * 0.38) * 0.47
      dust.position.x = cos(t * 0.23) * 0.62
    },
    warm(b) {
      beamMat.color.set(b ? 0xff9530 : 0x2c83ff)
      screen.map = b ? sunset : sky
      spots.forEach((l) => l.color.set(b ? 0xff6828 : 0x266dff))
      azure.color.set(b ? 0xffdfae : 0x8cdcff)
      blue.color.set(b ? 0xff9143 : 0x298eff)
      cloud.color.set(b ? 0xffba87 : 0xc7b9d5)
      for (let m of fx.children)
        if (
          m.isSprite &&
          (m.material.color.b > m.material.color.r || m.userData.cool)
        ) {
          m.userData.cool = true
          m.material.color.set(b ? 0xff9b45 : 0x479eff)
        }
    },
  }
}
export function build(scene) {
  floor()
  hall()
  stage()
  lounge()
  moonGate()
  flush()
  scene.add(model, fx)
  return { model, ...lighting(scene) }
}
