import test from 'node:test';
import assert from 'node:assert/strict';
import { BabylonRenderer } from '../src/babylon-renderer.js';

test('a disposed renderer or a lost context cannot report a successful frame', () => {
  for (const state of [{ disposed: true }, { gl: { isContextLost: () => true } }]) {
    assert.equal(BabylonRenderer.prototype.render.call(state, {}), false);
  }
});

test('WebGL denial leaves no partially registered Babylon engine', () => {
  let engines = 0;
  const B = { Engine: class { constructor() { engines++; } } };
  assert.throws(() => new BabylonRenderer({ getContext: () => null }, { B, quality: { mobile: true } }), /WebGL/);
  assert.equal(engines, 0);
});
