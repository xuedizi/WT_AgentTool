import test from 'node:test';
import assert from 'node:assert/strict';
import { samplePath } from '../src/journey.js';
import { invitedShow } from '../src/lounge-program.js';

test('缺少数组 at 和 Object.hasOwn 时仍可初始化场景并走到终点', async t => {
  for (const [target, name] of [[Array.prototype, 'at'], [Object, 'hasOwn']]) {
    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    delete target[name];
    t.after(() => Object.defineProperty(target, name, descriptor));
  }
  const { defaultLayout, validateLayout } = await import('../src/scene-layout.js');
  validateLayout({stage:[1,2,3]});
  assert.throws(() => validateLayout({constructor:[1,2,3]}), /无效/);
  assert.deepEqual(samplePath(defaultLayout.arrivalRoute, 100).position, [2.7, 0, -1.4]);
  const show = invitedShow({segments:[{companionId:'iris', endsAt:42}, {companionId:'luna', endsAt:88}]},
    [{journey:'seated', companionId:'iris'}]);
  assert.equal(show.endsAt, 42);
});
