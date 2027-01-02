import test from 'node:test';
import assert from 'node:assert/strict';
import { Geometry } from '../src/geometry.js';
import { buildVenue } from '../src/world.js';
import { changleLayout } from '../src/scene-layout.js';
import { buildArrivalDecor, stairEnclosure } from '../v2/arrival-decor.js';
import { sceneFrame } from '../v2/scene-frame.js';
import { handleRequest } from '../scripts/server-handler.mjs';

const geometry = new Geometry();
stairEnclosure(geometry);
const panels = buildArrivalDecor(geometry);

test('门头和迎宾的饰面只依赖本地模块，程序几何和面板有效', async () => {
  for (const url of ['/v2/arrival-decor.js', '/v2/arrival-finishes.js']) {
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
  assert.ok(geometry.data.every(Number.isFinite));
  for (const face of Object.values(panels).flat()) {
    assert.equal(face.length, 4);
    assert.ok(face.flat().every(Number.isFinite));
    assert.equal(new Set(face.map((p) => p.join())).size, 4);
  }
  // The reception window and the upper landing both face approaching guests.
  assert.ok(panels.window.some(([p]) => p[2] > 6 && p[1] < 0));
  assert.ok(panels.window.some(([p]) => p[2] < -5 && p[1] > 0));
});

test('迎宾镜头避开实体装饰，6.3 秒从走廊切入原包厢', () => {
  const bounds = [];
  function add(points) {
    bounds.push(
      [0, 1, 2].map((axis) => {
        const values = points.map((p) => p[axis]);
        return [Math.min(...values) - 0.09, Math.max(...values) + 0.09];
      })
    );
  }
  for (const data of [buildVenue(), geometry.data]) {
    for (let i = 0; i < data.length; i += 27) add([0, 9, 18].map((j) => data.slice(i + j, i + j + 3)));
  }
  for (const [kind, faces] of Object.entries(panels)) if (kind !== 'blue' && kind !== 'glow') faces.forEach(add);

  const self = { memberId: 'guest', journey: 'arrival', journeyAt: 0, slot: 1 };
  const frame = (time) => sceneFrame({ self, members: [self] }, time, null, undefined, changleLayout);
  for (let t = 0; t < 6300; t += 25) {
    const { eye, hall } = frame(t);
    assert.equal(hall, false);
    const hit = bounds.find((box) => box.every(([min, max], i) => eye[i] > min && eye[i] < max));
    assert.equal(hit, undefined, '镜头与装饰距离过近，时间 ' + t + ' ms，位置 ' + eye);
  }
  assert.equal(frame(6300).hall, true);
  assert.deepEqual(frame(6300).eye, [0.86, 1.63, 15.4]);
});
