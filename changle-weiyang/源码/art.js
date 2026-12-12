import * as T from 'three'
let seed = 875
export const random = () =>
  (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
const { sin, cos, PI, pow, floor, abs } = Math,
  tau = PI * 2
export function paint(w, h, fn) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  fn(canvas.getContext('2d'), w, h)
  const t = new T.CanvasTexture(canvas)
  t.colorSpace = T.SRGBColorSpace
  t.anisotropy = 4
  return t
}
export function grad(c, y, h, ...colors) {
  const g = c.createLinearGradient(0, y, 0, y + h)
  colors.forEach((s, i) => g.addColorStop(i / (colors.length - 1), s))
  return g
}
function disc(c, x, y, r, color) {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, r, 0, tau)
  c.fill()
}
function noise(c, w, h, gain = 16) {
  let d = c.getImageData(0, 0, w, h)
  for (let i = 0; i < d.data.length; i += 4) {
    let v = gain * (random() - 0.5)
    for (let k = 0; k < 3; k++) d.data[i + k] += v
  }
  c.putImageData(d, 0, 0)
}
const field = Float32Array.from({ length: 65536 }, random)
function n(x, y) {
  const u = floor(x),
    v = floor(y),
    a = x - u,
    b = y - v,
    i = (u + v * 256) & 65535
  return (
    (1 - b) * (field[i] * (1 - a) + field[(i + 1) & 65535] * a) +
    b * (field[(i + 256) & 65535] * (1 - a) + field[(i + 257) & 65535] * a)
  )
}
function fb(x, y) {
  let v = 0
  for (let i = 1; i <= 64; i *= 2) v += n(x * i, y * i) / i
  return v
}
export const stone = paint(768, 768, (c, w, h) => {
  const d = c.createImageData(w, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = fb(x * 0.005, y * 0.007),
        q = sin(3 * v + x * 0.008 - y * 0.021 + fb(x * 0.02, y * 0.02) * 1.3)
      const b =
        186 +
        v * 32 +
        random() * 11 -
        pow(abs(q), 22) * 33 -
        pow(abs(q), 135) * 52
      let i = (x + y * w) * 4
      d.data.set([b + 7, b, b - 7 - (235 - b) * 0.24, 255], i)
    }
  c.putImageData(d, 0, 0)
})
export function landscape(warm = false) {
  return paint(1536, 1536, (c, w, h) => {
    c.scale(1.5, 1.5)
    const water = 768
    c.fillStyle = grad(
      c,
      0,
      740,
      '#070e2f',
      '#233a75',
      '#5976a6',
      '#ffbe95',
      '#fff6bd',
    )
    c.fillRect(0, 0, 1024, 1024)
    for (let i = 0; i < 2000; i++)
      disc(c, random() * 1024, random() * 430, random() ** 5 * 1.4, '#ffedce94')
    let g = c.createRadialGradient(545, 326, 95, 545, 326, 372)
    g.addColorStop(0, '#ffdfa7ee')
    g.addColorStop(1, '#ebad8b00')
    disc(c, 545, 326, 372, g)
    disc(c, 545, 326, 143, grad(c, 180, 295, '#fffbe1', '#ffda96'))
    for (let i = 0; i < 2; i++) {
      c.strokeStyle = '#ffe7a6a0'
      c.lineWidth = 0.8
      c.beginPath()
      c.arc(545, 326, 151 + 6 * i, 0, tau)
      c.stroke()
    }
    for (let i = 0; i < 125; i++) {
      let x = random() * 1200 - 125,
        y = 165 + random() * 300
      c.fillStyle = '#ffdaa123'
      c.beginPath()
      c.ellipse(x, y, random() * 152, random() * 3, -0.04, 0, tau)
      c.fill()
    }
    function range(l, base, rise, col, mist) {
      let valley = (x) =>
        base -
        rise *
          (0.2 + abs(x / 512 - 1) * 0.86) *
          (fb(x * 0.009 + 31, l * 73.56) + 0.07)
      c.beginPath()
      c.moveTo(0, water)
      for (let x = 0; x <= 1024; x++) c.lineTo(x, valley(x))
      c.lineTo(1024, water)
      c.closePath()
      c.fillStyle = grad(c, base - rise, 768 - base + rise, col, col, mist)
      c.fill()
      c.save()
      c.clip()
      c.strokeStyle = '#ffdb95a0'
      c.lineWidth = 2
      c.stroke()
      for (let x = 0; x < 1024; x += 0.75) {
        let y = valley(x)
        c.lineWidth = 0.7 + random() * 1.7
        c.strokeStyle = x % 5 < 1 ? '#ffc76b49' : '#1021402e'
        c.beginPath()
        c.moveTo(x, y)
        c.lineTo(x - 6, y + 10)
        c.lineTo(x - 8 - random() * 38, y + random() * 120)
        c.stroke()
      }
      c.restore()
    }
    range(1, 542, 181, '#766790', '#e0cbc0')
    range(2, 596, 160, '#355a88', '#c8eff8')
    range(3, 687, 250, '#1a5273', '#9fe8f2')
    // Light trails winding around the peaks
    for (let j = 0; j < 64; j++) {
      let a = random() * 55
      c.strokeStyle = j % 12 === 0 ? '#fff6c8' : '#ffb65835'
      c.lineWidth = random() * 2
      c.beginPath()
      c.moveTo(-25, 290 + a)
      c.bezierCurveTo(190, 448 + a * 0.24, 962, 340 + a, 889, 474 + a * 0.2)
      c.bezierCurveTo(812, 618 + a, 69, 544 + a, 180, 713 + a * 0.55)
      c.stroke()
    }
    range(4, 766, 231, '#102b50', '#478fab')
    function pagoda(x, y, s) {
      c.save()
      c.translate(x, y)
      c.scale(s, s)
      c.fillStyle = '#111627'
      c.fillRect(-90, -22, 180, 23)
      for (let k = 0; k < 4; k++) {
        let r = 91 - k * 13,
          t = -21 - k * 54
        c.fillStyle = '#251929'
        c.fillRect(-r * 0.72, t - 49, 1.44 * r, 50)
        for (let j = -3; j <= 3; j++) {
          c.fillStyle = grad(c, t - 34, 32, '#ff9849', '#fff5a7', '#e7823c')
          c.fillRect(j * r * 0.18 - r * 0.064, t - 35, r * 0.128, 27)
          c.fillStyle = '#4d2532'
          c.fillRect(j * r * 0.18, t - 35, 1.5, 27)
        }
        c.beginPath()
        c.moveTo(-r - 16, t - 57)
        c.quadraticCurveTo(-r * 0.7, t - 31, 0, t - 90)
        c.quadraticCurveTo(r * 0.7, t - 31, r + 16, t - 57)
        c.lineTo(r, t - 42)
        c.lineTo(-r, t - 42)
        c.closePath()
        c.fillStyle = '#142238'
        c.fill()
        c.strokeStyle = '#ffc772'
        c.lineWidth = 2
        c.stroke()
        for (let j of [-1, 1]) {
          disc(c, j * r, t - 34, 4, '#ffb651')
          c.fillStyle = '#24131b'
          c.fillRect(j * r * 0.71 - 2, t - 50, 5, 50)
        }
      }
      c.fillStyle = '#151f34'
      c.fillRect(-2, -281, 4, 34)
      disc(c, 0, -269, 5, '#ffcf67')
      c.restore()
    }
    for (const [x, y, w] of [
      [639, 686, 118],
      [435, 698, 57],
    ]) {
      c.fillStyle = grad(c, y - 12, 82, '#2c2734', '#0e3852')
      c.beginPath()
      c.moveTo(x - w, y - 13)
      c.lineTo(x + w, y - 13)
      c.lineTo(x + w + 79, 768)
      c.lineTo(x - w - 87, 768)
      c.fill()
      for (let i = 0; i < 1350; i++) {
        let b = y - 11 + random() * 80
        disc(
          c,
          x + (random() - 0.5) * (w * 2 + b - y + 6),
          b,
          random() * 4,
          i % 13 ? '#143040a6' : '#cf8d4b99',
        )
      }
    }
    pagoda(639, 686, 1.16)
    pagoda(435, 698, 0.52)
    for (let i = 0; i < 13; i++) {
      const x = 300 + random() * 130,
        y = 204 + random() * 125,
        s = 3 + random() * 9
      c.strokeStyle = '#2b2945'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(x - s, y - 5)
      c.lineTo(x, y)
      c.lineTo(x + s, y - 3)
      c.stroke()
    }
    range(6, 781, 116, '#092041', '#193e5b')
    for (let i = 0; i < 410; i++) {
      let x = random() * 1024,
        y = 748 - abs(x - 540) * 0.16 - random() * 36
      for (let j = 0; j < 40; j++)
        disc(
          c,
          x + random() * 34,
          y + random() * 14 - 3 * sin(j),
          random() * 4,
          j < 32 ? '#102539' : '#cd96569e',
        )
    }
    for (let i = 0; i < 256; i++) {
      let shift = (random() - 0.5) * (5 + i * 0.3)
      c.drawImage(
        c.canvas,
        0,
        (767 - i * 0.96) * 1.5,
        1536,
        1.5,
        shift,
        768 + i,
        1024,
        1.2,
      )
      c.fillStyle = 'rgba(5,40,80,' + (0.15 + i * 0.002) + ')'
      c.fillRect(0, 768 + i, 1024, 1)
    }
    for (let i = 0; i < 2300; i++) {
      let x = random() * 1024
      c.fillStyle = abs(x - 570) < 155 ? '#ffc677a0' : '#9defff80'
      c.fillRect(x, 770 + random() * 254, random() * 24, random() * 1.6)
    }
    if (warm) {
      c.globalCompositeOperation = 'color'
      c.fillStyle = '#af4a20ba'
      c.fillRect(0, 0, 1024, 1024)
    }
    noise(c, w, h, 19)
  })
}
export const feather = paint(1024, 768, (c, w, h) => {
  c.fillStyle = '#2d2035'
  c.fillRect(0, 0, w, h)
  for (let j = 0; j < 10; j++)
    for (let i = -1; i < 9; i++) {
      c.save()
      c.translate(i * 132 + (j % 2) * 66, 770 - j * 96 + random() * 14)
      c.scale(1, 1.54)
      let g = c.createRadialGradient(0, -10, 12, 0, 0, 80)
      ;[
        '#382137',
        '#816052',
        '#dcae82',
        '#fff5d6',
        '#efc098',
        '#6b4847',
      ].forEach((v, k) => g.addColorStop([0, 0.45, 0.82, 0.9, 0.96, 1][k], v))
      disc(c, 0, 0, 80, g)
      for (let t = 0; t < 180; t++) {
        c.rotate(0.035)
        c.strokeStyle = random() > 0.45 ? '#fff7df45' : '#240c263d'
        c.lineWidth = random() * 1.3
        c.beginPath()
        c.moveTo(0, 20)
        c.lineTo(0, 77)
        c.stroke()
      }
      c.restore()
    }
  noise(c, w, h, 24)
})
export const silk = paint(256, 1024, (c, w, h) => {
  c.fillStyle = grad(
    c,
    0,
    h,
    '#ffcc81',
    '#c69273',
    '#967477',
    '#d8b09a',
    '#ffc778',
  )
  c.fillRect(0, 0, w, h)
  for (let i = 0; i < 6; i++) {
    c.fillStyle = grad(c, i * 186, 180, '#3b3357af', '#73565900')
    c.beginPath()
    for (let x = 0; x <= 256; x++)
      c.lineTo(x, i * 186 + 90 - fb(x * 0.017, i * 6) * 63 + x * 0.25)
    c.lineTo(256, i * 186 + 180)
    c.lineTo(0, i * 186 + 180)
    c.fill()
  }
  noise(c, w, h, 26)
})
export const lattice = paint(512, 512, (c, w, h) => {
  c.fillStyle = '#311c1e'
  c.fillRect(0, 0, w, h)
  c.strokeStyle = '#c78e4f'
  c.lineWidth = 3
  for (let i = -1; i <= 8; i++)
    for (let j = -1; j <= 8; j++) {
      c.save()
      c.translate(i * 64, j * 64)
      c.rotate(PI / 4)
      c.strokeRect(-18, -18, 36, 36)
      for (let k = 0; k < 4; k++) {
        c.rotate(PI / 2)
        c.strokeRect(-6, 18, 12, 29)
      }
      c.restore()
    }
  noise(c, w, h, 25)
})
