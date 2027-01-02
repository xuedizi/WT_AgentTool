// Build transport copies only. The editable and fallback GLBs remain byte-for-byte intact.
import { readFile, writeFile } from 'node:fs/promises';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { brotliCompressSync, constants } from 'node:zlib';
import { parseGLB, writeGLB } from './glb-tools.mjs';
import { nameRuntimeFiles } from '../src/name-assets.js';
import { validateAssets } from '../src/scene-assets.js';

function losslessWebP(input) {
  // Avoid a stalled stdin pipe with large embedded textures on macOS.
  const dir = mkdtempSync(join(tmpdir(), 'ktv-webp-'));
  try {
    const path = join(dir, 'texture.png');
    writeFileSync(path, input);
    return execFileSync('cwebp', ['-quiet', '-lossless', '-exact', '-m', '5', '-o', '-', '--', path], {
      maxBuffer: Math.max(input.length * 4, 16 * 1024 * 1024)
    });
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
}

export function optimizeGLB(source, encode = losslessWebP) {
  const { json, binary } = parseGLB(source);
  const replacements = new Map();
  const converted = new Set();
  for (const [index, image] of (json.images ?? []).entries()) {
    if (image.mimeType !== 'image/png' || image.bufferView === undefined) continue;
    const view = json.bufferViews[image.bufferView];
    const start = view.byteOffset ?? 0;
    const packed = encode(binary.subarray(start, start + view.byteLength));
    if (packed.length >= view.byteLength) continue;
    replacements.set(image.bufferView, packed);
    converted.add(index);
    image.mimeType = 'image/webp';
  }
  if (!converted.size) return source;
  for (const texture of json.textures ?? []) {
    if (!converted.has(texture.source)) continue;
    texture.extensions ??= {};
    texture.extensions.EXT_texture_webp = { source: texture.source };
    delete texture.source;
  }
  for (const property of ['extensionsUsed', 'extensionsRequired']) {
    json[property] = [...new Set([...(json[property] ?? []), 'EXT_texture_webp'])];
  }
  const chunks = [];
  let length = 0;
  for (const [i, view] of json.bufferViews.entries()) {
    if (view.buffer !== 0 || view.extensions?.EXT_meshopt_compression) throw Error('不支持重排此 GLB');
    const start = view.byteOffset ?? 0;
    const data = replacements.get(i) ?? binary.subarray(start, start + view.byteLength);
    const pad = (4 - (data.length % 4)) % 4;
    view.byteOffset = length;
    view.byteLength = data.length;
    chunks.push(data, Buffer.alloc(pad));
    length += data.length + pad;
  }
  json.buffers[0].byteLength = length;
  return Buffer.from(writeGLB(json, Buffer.concat(chunks)));
}

async function precompress(path, bytes) {
  const compressed = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 8 } });
  if (compressed.length < bytes.length * 0.98) await writeFile(path + '.br', compressed);
  return Math.min(bytes.length, compressed.length);
}

export async function buildDelivery(dir) {
  const path = join(dir, 'assets/scene.json');
  const manifest = validateAssets(JSON.parse(await readFile(path, 'utf8')));
  const models = [manifest.venue, ...Object.values(manifest.characters ?? {})].filter(Boolean);
  for (const model of models) {
    const bytes = await readFile(join(dir, model.url));
    const optimized = optimizeGLB(bytes);
    const hash = createHash('sha256').update(optimized).digest('hex').slice(0, 20);
    model.delivery = model.url.replace(/\.glb$/, '-v' + hash + '.glb');
    const target = join(dir, model.delivery);
    await writeFile(target, optimized);
    const size = await precompress(target, optimized);
    console.log(model.url, bytes.length, '→', size);
  }
  for (const name of ['babylon-8.0.0.js', 'babylon-loaders-8.0.0.js', ...nameRuntimeFiles]) {
    const file = join(dir, 'vendor', name);
    await precompress(file, await readFile(file));
  }
  await writeFile(path, JSON.stringify(validateAssets(manifest), null, 2) + '\n');
}
