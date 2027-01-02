import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptsBrotli } from '../scripts/server-handler.mjs';
import { parseGLB, writeGLB } from '../scripts/glb-tools.mjs';
import { optimizeGLB } from '../scripts/model-delivery.mjs';
import { validateAssets } from '../src/scene-assets.js';

test('explicit Brotli refusal overrides a wildcard', () => {
  for (const header of [undefined, 'gzip', 'br;q=0, *', 'gzip, BR; q=0.0'])
    assert.equal(acceptsBrotli(header), false);
  for (const header of ['gzip, br', '*;q=0.2', 'BR; q=1']) assert.equal(acceptsBrotli(header), true);
});

test('only a versioned sibling of the published model can be delivered', () => {
  const check = (delivery) => validateAssets({ version: 1, venue: { url: './assets/hall.glb', delivery } });
  check('./assets/hall-v0123456789abcdefabcd.glb');
  for (const path of [
    './assets/draft-v0123456789abcdefabcd.glb',
    './assets/hall-v../other.glb',
    './assets/hall-vabc.glb'
  ])
    assert.throws(() => check(path), /分发地址/);
});

test('repacking shared textures preserves references and aligned geometry', () => {
  const source = writeGLB(
    {
      asset: { version: '2.0' },
      buffers: [{ byteLength: 12 }],
      bufferViews: [
        { buffer: 0, byteLength: 8 },
        { buffer: 0, byteOffset: 8, byteLength: 4 }
      ],
      images: [{ mimeType: 'image/png', bufferView: 0 }],
      textures: [{ source: 0 }, { source: 0, sampler: 2 }]
    },
    Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  );
  assert.equal(
    optimizeGLB(source, (x) => x),
    source
  );
  const { json, binary } = parseGLB(optimizeGLB(source, (x) => x.slice(0, 3)));
  assert.equal(json.images[0].mimeType, 'image/webp');
  assert.deepEqual(json.extensionsRequired, ['EXT_texture_webp']);
  for (const t of json.textures) {
    assert.equal(t.extensions.EXT_texture_webp.source, 0);
    assert.equal(t.source, undefined);
  }
  assert.equal(json.textures[1].sampler, 2);
  assert.equal(json.bufferViews[1].byteOffset, 4);
  assert.deepEqual([...binary], [0, 1, 2, 0, 8, 9, 10, 11]);
});
