import test from 'node:test';
import assert from 'node:assert/strict';
import { Geometry } from '../src/geometry.js';
import { changleLayout } from '../src/scene-layout.js';
import { driveMs } from '../src/lounge-program.js';
import { handleRequest } from '../scripts/server-handler.mjs';
import { sceneFrame } from '../v2/scene-frame.js';
import { buildStreet } from '../v2/night-street.js';

function frame(journey, elapsed, guide, start = 1000) {
  const self = { memberId: 'me', avatarId: 'suit', slot: 1, journey, journeyAt: start, guide };
  return sceneFrame({ self, members: [self], roomId: 'street' }, start + elapsed, null, undefined, changleLayout);
}
const distance = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));

test('街景模块随站点发布，路边铺装和商铺不伸入迎宾楼梯', async () => {
  for (const file of ['night-street', 'city-taxi', 'street-art']) {
    const url = '/v2/' + file + '.js';
    let status;
    await handleRequest(
      { method: 'HEAD', url, headers: {} },
      {
        writeHead(code) {
          status = code;
        },
        end() {}
      }
    );
    assert.equal(status, 200, url);
  }
  const g = new Geometry();
  const panels = new Set();
  buildStreet(g, (tile, center, right, up) => {
    panels.add(tile);
    assert.ok([...center, ...right, ...up].every(Number.isFinite));
    assert.ok(Math.hypot(...right) > 0 && Math.hypot(...up) > 0);
  });
  for (const tile of ['road', 'asphalt', 'tree', 'loft', 'tower']) assert.ok(panels.has(tile));
  assert.ok(g.data.every(Number.isFinite));
  for (let i = 0; i < g.data.length; i += 27) {
    const vertices = [i, i + 9, i + 18];
    // No street triangle may enter the stairwell or its landing.
    const intersects = [
      [6.7, 9],
      [-3.2, 3],
      [2.8, 12.25]
    ].every(
      ([min, max], axis) =>
        vertices.some((j) => g.data[j + axis] > min) && vertices.some((j) => g.data[j + axis] < max)
    );
    assert.ok(!intersects, 'triangle ' + i / 27);
  }
});

test('候车、正常行车、跳过与延迟迎宾使用同一组起止机位', () => {
  const waiting = frame('taxi', 20000),
    depart = frame('driving', 0);
  assert.deepEqual(waiting.taxi, depart.taxi);
  assert.deepEqual(waiting.eye, depart.eye);
  assert.deepEqual(waiting.target, depart.target);
  const first = frame('arrival', 0);
  for (const end of [
    frame('driving', driveMs),
    frame('driving', 17000),
    frame('driving', 180, { skipped: true })
  ]) {
    assert.deepEqual(end.eye, first.eye);
    assert.deepEqual(end.target, first.target);
    assert.deepEqual(end.taxi, first.parkedTaxi);
    assert.equal(end.taxi.wide, 0);
    assert.equal(end.frontDoor, first.frontDoor);
  }
  for (const journey of ['driving', 'arrival']) {
    const elapsed = journey === 'driving' ? 3540 : 1060;
    const normal = frame(journey, elapsed),
      later = frame(journey, elapsed, undefined, 50000);
    for (const key of ['eye', 'target', 'taxi', 'parkedTaxi', 'frontDoor'])
      assert.deepEqual(normal[key], later[key]);
  }
});

test('先关车门再行驶，靠边减速，镜头与顾客从打开的玻璃门中间通过', () => {
  let prev = frame('driving', 0);
  for (let ms = 25; ms <= driveMs; ms += 25) {
    const f = frame('driving', ms);
    const dx = f.taxi.x - prev.taxi.x;
    assert.ok(dx >= 0 && dx < 0.3);
    if (dx > 0) assert.equal(f.taxi.door, 0);
    assert.ok(distance(prev.eye, f.eye) < 0.3 && distance(prev.target, f.target) < 0.3);
    assert.ok(f.taxi.wide <= prev.taxi.wide);
    prev = f;
  }
  const crossed = new Set();
  for (let ms = 0; ms <= 2000; ms += 10) {
    const f = frame('arrival', ms);
    const guest = f.people.find((p) => p.id === 'member-me');
    assert.ok(distance(prev.eye, f.eye) < 0.13);
    for (const [actor, position, radius] of [
      ['guest', guest?.position, 0.28],
      ['camera', f.eye, 0.1]
    ]) {
      if (!position || Math.abs(position[2] - 14.7) > 0.1) continue;
      assert.equal(f.frontDoor, 1);
      assert.ok(Math.abs(position[0]) + radius < 0.72);
      crossed.add(actor);
    }
    prev = f;
  }
  assert.equal(crossed.size, 2);
  for (const f of [frame('arrival', 4200), frame('arrival', 6300), frame('seated', 0)]) {
    assert.ok(!f.taxi && !f.parkedTaxi);
  }
});
