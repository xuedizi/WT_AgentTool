import assert from 'node:assert/strict';
import test from 'node:test';
import { bindScenePointers, createSceneCamera } from '../v2/scene-camera.js';

const street = { cameraSegment: 'street', eye: [0, 0, 0], target: [0, 0, -2] };

function near(actual, expected) {
  actual.forEach((value, index) => {
    assert.ok(Math.abs(value - expected[index]) < 1e-8, `${actual} ≠ ${expected}`);
  });
}

test('zero drag leaves the exact story frame intact; right and up turn about the moving eye', () => {
  const changes = [];
  const camera = createSceneCamera((manual) => changes.push(manual));
  assert.equal(camera.apply(street, 0), street);
  camera.drag(0, 0, 400, 200);
  assert.equal(camera.apply(street, 10), street);
  camera.drag(100, -100, 400, 200);
  near(camera.apply(street, 20).target, [1, Math.SQRT2, -1]);
  const moving = { ...street, eye: [3, 1, 0], target: [5, 1, 0] };
  const view = camera.apply(moving, 30);
  near(view.target, [4, 1 + Math.SQRT2, -1]);
  assert.equal(view.eye, moving.eye);
  assert.deepEqual(changes, [true]);
});

test('horizontal rotation wraps a full turn and pitch stops at both sixty-degree limits', () => {
  const camera = createSceneCamera();
  camera.apply(street, 0);
  camera.drag(800, -400, 400, 200);
  near(camera.apply(street, 1).target, [0, Math.sqrt(3), -1]);
  camera.drag(-200, 400, 400, 200);
  near(camera.apply(street, 2).target, [-1, -Math.sqrt(3), 0]);
});

test('a zero-length target keeps the last valid sightline and focus distance', () => {
  const camera = createSceneCamera();
  camera.apply({ ...street, target: [0, 2, 0] }, 0);
  const stopped = { ...street, eye: [4, 0, 0], target: [4, 0, 0] };
  near(camera.apply(stopped, 1).target, [4, 2, 0]);
});

test('recenter crosses the yaw seam on the short arc and can be interrupted at the displayed angle', () => {
  const camera = createSceneCamera();
  const behindLeft = { ...street, target: [-1, 0, 1] };
  camera.apply(behindLeft, 0);
  camera.drag(-100, 0, 200, 200);
  near(camera.apply(behindLeft, 20).target, [1, 0, 1]);
  camera.reset(20, false);
  near(camera.apply(behindLeft, 120).target, [0, 0, Math.SQRT2]);
  camera.drag(50, 0, 200, 200);
  near(camera.apply(behindLeft, 220).target, [-1, 0, 1]);
});

test('recenter follows the live story frame and reduced motion snaps immediately', () => {
  const changes = [];
  const camera = createSceneCamera((manual) => changes.push(manual));
  camera.apply(street, 0);
  camera.drag(100, 0, 400, 200);
  camera.apply(street, 1);
  camera.reset(1, false);
  const moving = { ...street, target: [0, 2, 0] };
  assert.equal(camera.apply(moving, 201), moving);
  camera.drag(100, 0, 400, 200);
  camera.reset(210, true);
  assert.equal(camera.apply(moving, 210), moving);
  assert.deepEqual(changes, [true, false, true, false]);
});

test('a new segment or cleared room releases the view and each observer has a private camera', () => {
  const camera = createSceneCamera(), friend = createSceneCamera();
  camera.apply(street, 0);
  camera.drag(20, 0, 100, 100);
  assert.notDeepEqual(camera.apply(street, 1).target, street.target);
  assert.equal(friend.apply(street, 1), street);
  const arrival = { ...street, cameraSegment: 'arrival' };
  assert.equal(camera.apply(arrival, 2), arrival);
  camera.drag(20, 0, 100, 100);
  camera.clear();
  camera.drag(20, 0, 100, 100);
  assert.equal(camera.apply(arrival, 3), arrival);
});

function gesture() {
  const canvas = new EventTarget();
  const capture = new Set();
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, right: 110, bottom: 220 });
  canvas.setPointerCapture = (id) => capture.add(id);
  canvas.hasPointerCapture = (id) => capture.has(id);
  canvas.releasePointerCapture = (id) => capture.delete(id);
  const drags = [], taps = [];
  const binding = bindScenePointers(canvas, {
    onDrag: (dx, dy) => drags.push([dx, dy]),
    onTap: (event) => taps.push([event.clientX, event.clientY])
  });
  function emit(type, x, y, extra) {
    const event = Object.assign(new Event(type), {
      pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0,
      buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y
    }, extra);
    canvas.dispatchEvent(event);
  }
  return { emit, capture, drags, taps, ...binding };
}

test('tap uses the release location and rejects releases outside or beyond the dead zone', () => {
  const g = gesture();
  g.emit('pointerdown', 30, 40);
  g.emit('pointerup', 34, 45);
  g.emit('pointerdown', 30, 40);
  g.emit('pointerup', 40, 40);
  g.emit('pointerdown', 11, 40);
  g.emit('pointerup', 9, 40);
  g.emit('pointerdown', 9, 40);
  g.emit('pointerup', 11, 40);
  assert.deepEqual(g.taps, [[34, 45]]);
});

test('touch drag ignores the first eight CSS pixels and returning to the origin never taps', () => {
  const g = gesture();
  g.emit('pointerdown', 30, 40);
  assert.ok(g.capture.has(1));
  g.emit('pointermove', 34, 40);
  assert.deepEqual(g.drags, []);
  g.emit('pointermove', 50, 40);
  g.emit('pointerup', 30, 40);
  assert.deepEqual(g.drags, [[12, 0], [-20, 0]]);
  assert.equal(g.capture.size, 0);
  assert.deepEqual(g.taps, []);
});

test('only the primary mouse button operates the four-pixel mouse dead zone', () => {
  const g = gesture();
  const mouse = { pointerType: 'mouse' };
  g.emit('pointerdown', 30, 40, { ...mouse, button: 2 });
  g.emit('pointerup', 30, 40, { ...mouse, button: 2 });
  g.emit('pointerdown', 30, 40, mouse);
  g.emit('pointermove', 36, 40, mouse);
  g.emit('pointerup', 36, 40, mouse);
  assert.deepEqual(g.drags, [[2, 0]]);
  assert.deepEqual(g.taps, []);
});

test('releasing the left button while another mouse button remains down ends the gesture', () => {
  const g = gesture();
  const mouse = { pointerType: 'mouse' };
  g.emit('pointerdown', 30, 40, { ...mouse, buttons: 1 });
  g.emit('pointermove', 30, 40, { ...mouse, button: 0, buttons: 2 });
  g.emit('pointermove', 80, 40, { ...mouse, button: -1, buttons: 2 });
  g.emit('pointerup', 80, 40, { ...mouse, button: 2, buttons: 0 });
  assert.deepEqual(g.drags, []);
  assert.deepEqual(g.taps, []);
});

test('multi-touch, lost capture, external cancel and disposal discard incomplete gestures', () => {
  const g = gesture();
  g.emit('pointerdown', 30, 40);
  const second = { pointerId: 2, isPrimary: false };
  g.emit('pointerdown', 40, 40, second);
  assert.equal(g.capture.size, 0);
  g.emit('pointerup', 40, 40, second);
  g.emit('pointermove', 80, 40);
  g.emit('pointerup', 30, 40);
  for (const interruption of ['lostpointercapture', 'pointercancel', 'cancel']) {
    g.emit('pointerdown', 30, 40);
    if (interruption === 'cancel') g.cancel();
    else g.emit(interruption, 30, 40);
    g.emit('pointerup', 30, 40);
  }
  g.emit('pointerdown', 40, 40);
  g.emit('pointerup', 40, 40);
  g.dispose();
  g.emit('pointerdown', 50, 40);
  g.emit('pointerup', 50, 40);
  assert.deepEqual(g.taps, [[40, 40]]);
  assert.deepEqual(g.drags, []);
});
