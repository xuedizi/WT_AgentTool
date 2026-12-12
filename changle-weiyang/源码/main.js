import * as T from 'three'
import { build } from './model.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
const renderer = new T.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
})
document.body.prepend(renderer.domElement)
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(62, 1, 0.036, 75)
scene.background = new T.Color(0x160e18)
const stage = build(scene)
function size() {
  renderer.setPixelRatio(Math.min(1.6, devicePixelRatio))
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
size()
window.addEventListener('resize', size)
window.saveGLB = async () => {
  // Expand GPU instances into shared-mesh nodes for general-purpose DCC import.
  const root = new T.Group()
  root.name = stage.model.name
  for (const section of stage.model.children) {
    const part = new T.Group()
    part.name = section.name
    root.add(part)
    for (const batch of section.children) {
      if (batch.material.blending === T.AdditiveBlending) continue
      for (let i = 0; i < batch.count; i++) {
        const mesh = new T.Mesh(batch.geometry, batch.material)
        batch.getMatrixAt(i, mesh.matrix)
        mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale)
        part.add(mesh)
      }
    }
  }
  const glb = await new GLTFExporter().parseAsync(root, { binary: true })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([glb], { type: 'model/gltf-binary' }),
  )
  link.download = '长乐未央.glb'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
const $ = (s) => document.querySelector(s),
  canvas = renderer.domElement,
  nav = [...document.querySelectorAll('nav button')]
const views = [
  [0, 2.26, 10.83, 0, 0.134, 62],
  [0, 2.05, 23, 0, 0.126, 68],
  [-4.17, 1.61, 8.68, -0.46, 0.125, 65],
  [0, 2.63, -5.54, 0, 0.256, 65],
  [3.23, 7.32, -9.93, Math.PI + 0.19, -0.43, 74],
]
const pos = views[0].slice(),
  keys = new Set(),
  pointers = new Map()
let transition = null,
  tour = false,
  active = 0,
  tourTime = 0,
  warm = false,
  clock = 0,
  last = 0,
  dirty = true
const clamp = T.MathUtils.clamp
let hintTimer
function dismiss() {
  clearTimeout(hintTimer)
  hintTimer = setTimeout(() => ($('#tip').style.opacity = 0), 3800)
}
if (matchMedia('(pointer:coarse)').matches)
  $('#tip span').textContent = '滑动环视　·　双指变焦　·　方向键移动'
dismiss()
function stop() {
  tour = false
  transition = null
  $('#play span').textContent = '自动导览'
  $('#play').setAttribute('aria-pressed', 'false')
  $('#play path').setAttribute('d', 'M6 4L20 12 6 20Z')
}
function select(i, auto = false) {
  if (!auto) stop()
  active = i
  nav.forEach((btn, k) => {
    btn.classList.toggle('active', k === i)
    btn.setAttribute('aria-pressed', String(k === i))
  })
  const to = views[i].slice()
  to[3] =
    pos[3] + Math.atan2(Math.sin(to[3] - pos[3]), Math.cos(to[3] - pos[3]))
  transition = {
    from: pos.slice(),
    to,
    start: performance.now(),
    duration: auto ? 5100 : 1450,
  }
}
nav.forEach((el, i) => (el.onclick = () => select(i)))
$('#play').onclick = () => {
  if (tour) {
    stop()
    return
  }
  tour = true
  $('#play span').textContent = '暂停导览'
  $('#play').setAttribute('aria-pressed', 'true')
  $('#play path').setAttribute('d', 'M8 5V19 M16 5V19')
  tourTime = performance.now()
  select((active + 1) % 5, true)
}
$('#light').onclick = () => {
  warm = !warm
  stage.warm(warm)
  $('#light span').textContent = warm ? '鎏金' : '蓝金'
  $('#light').setAttribute(
    'aria-label',
    warm ? '切换至蓝金灯光' : '切换至鎏金灯光',
  )
  dirty = true
}
$('#full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    document.body.classList.toggle('clean')
  }
}
if (!document.fullscreenEnabled) $('#full').hidden = true
$('#hide').onclick = $('#show').onclick = () =>
  document.body.classList.toggle('clean')
const info = $('dialog')
$('#info').onclick = () => {
  stop()
  info.showModal()
}
$('#close').onclick = () => info.close()
info.onclick = (e) => {
  if (e.target === info) info.close()
}
for (let btn of document.querySelectorAll('[data-move]')) {
  btn.onpointerdown = (e) => {
    stop()
    btn.setPointerCapture(e.pointerId)
    keys.add(btn.dataset.move)
  }
  btn.onlostpointercapture = () => keys.delete(btn.dataset.move)
}
window.addEventListener('keydown', (e) => {
  if (info.open || e.altKey || e.metaKey || e.ctrlKey) return
  const k = e.key.toLowerCase()
  if (k === ' ') {
    e.preventDefault()
    if (!e.repeat) $('#play').click()
  }
  if (k === 'h') $('#hide').click()
  if (k === 'f') $('#full').click()
  if (k === 'l') $('#light').click()
  if (k === 'escape') document.body.classList.remove('clean')
  if ('12345'.includes(k) && k.length === 1) select(+k - 1)
  if (
    [
      'a',
      'd',
      'w',
      's',
      'q',
      'e',
      'arrowup',
      'arrowdown',
      'arrowleft',
      'arrowright',
    ].includes(k)
  ) {
    e.preventDefault()
    stop()
    keys.add(k)
  }
})
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()))
window.addEventListener('blur', () => {
  keys.clear()
  pointers.clear()
})
const point = (e) => new T.Vector2(e.clientX, e.clientY)
canvas.onpointerdown = (e) => {
  stop()
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, point(e))
}
canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId)
canvas.onpointermove = (e) => {
  const prev = pointers.get(e.pointerId)
  if (!prev) return
  const p = point(e),
    units = (pos[5] / innerHeight) * 0.018
  if (pointers.size === 1) {
    pos[3] += (p.x - prev.x) * units
    pos[4] = clamp(pos[4] + (p.y - prev.y) * units, -1.44, 1.44)
  } else {
    const other = [...pointers.values()].find((x) => x !== prev)
    pos[5] = clamp(
      pos[5] + (prev.distanceTo(other) - p.distanceTo(other)) * 0.17,
      30,
      90,
    )
  }
  pointers.set(e.pointerId, p)
  dirty = true
}
canvas.onwheel = (e) => {
  e.preventDefault()
  stop()
  pos[5] = clamp(pos[5] + e.deltaY * 0.041, 30, 90)
  dirty = true
}
canvas.ondblclick = () => select(active)
function move(dt) {
  const key = (a, b) => Number(keys.has(a) || keys.has(b))
  const f = key('w', 'arrowup') - key('s', 'arrowdown'),
    r = key('d', 'arrowright') - key('a', 'arrowleft')
  const step = (dt * 4.5) / Math.max(1, Math.hypot(f, r)),
    c = Math.cos(pos[3]),
    s = Math.sin(pos[3])
  let x = clamp(pos[0] + (r * c - f * s) * step, -6.82, 6.82),
    z = clamp(pos[2] - (f * c + r * s) * step, -14.15, 23.18)
  let y = clamp(
    pos[1] + (key('e') - key('q')) * dt * 3,
    0.86,
    z > 14.8 ? 7.3 : 8,
  )
  if (z < -8.9) y = Math.max(y, 1.09 + clamp((-z - 8.9) * 0.46, 0, 0.94))
  if (z >= -8.65 && z < 12.5 && Math.abs(x) > 2.24) y = Math.max(y, 1.88)
  if (z > 17.82 && z < 20.4 && Math.abs(x) < 2.2) y = Math.max(y, 1.46)
  if (z > 18.42 && z < 19.8 && Math.abs(x) < 2.34 && y > 3.69 && y < 5.32)
    y = pos[1] > 4.5 ? 5.32 : 3.69
  if (z > 14.81 && z < 16.22 && Math.hypot(x, y - 3.74) > 4.02) {
    if (pos[2] <= 14.81 || pos[2] >= 16.22) z = pos[2]
    else {
      x = pos[0]
      y = pos[1]
    }
  }
  pos[0] = x
  pos[1] = y
  pos[2] = z
}
function render(t) {
  requestAnimationFrame(render)
  const dt = Math.min(0.12, (t - last) / 1000)
  if (dt < 0.032 && window.ready && !dirty && !transition && !keys.size) return
  last = t
  clock += dt
  if (tour && t - tourTime > 7200) {
    tourTime = t
    select((active + 1) % 5, true)
  }
  if (transition) {
    const { from, to, start, duration } = transition
    const k = clamp((t - start) / duration, 0, 1),
      u = k * k * (3 - 2 * k)
    from.forEach((value, i) => (pos[i] = value * (1 - u) + to[i] * u))
    if ((from[2] - 15.5) * (to[2] - 15.5) < 0) {
      const near = clamp((5 - Math.abs(pos[2] - 15.5)) / 4, 0, 1)
      const pull = Math.sin(Math.PI * u) * near
      pos[0] *= 1 - pull
      pos[1] += (2.7 - pos[1]) * pull
    }
    if (k === 1) transition = null
  }
  if (keys.size) move(dt)
  camera.position.set(...pos.slice(0, 3))
  camera.rotation.set(pos[4], pos[3], 0, 'YXZ')
  camera.fov = pos[5] + clamp((1 - camera.aspect) * 35, 0, 21)
  camera.updateProjectionMatrix()
  stage.animate(clock)
  renderer.render(scene, camera)
  dirty = false
  if (!window.ready) {
    $('#loading').remove()
    window.ready = true
  }
}
requestAnimationFrame(render)
