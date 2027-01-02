// Run from the repository root with an optional directory of pinned source GLBs.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { MeshoptDecoder } from '../tools/meshoptimizer/meshopt_decoder.mjs';
import { compactAvatar, parseGLB, writeGLB } from './glb-tools.mjs';

const revision = '0df5f539f8a243eca03e3eff5ef0e0297059e381';
const sources = {
  suit: ['business-male-02', '8ebde195e6208e6145fea93d23a68bb203c862e5ea242cd1b40103b244cb4988'],
  casual: ['male-adult-02', '5e301ecbe04761e7b1426dc2045c99240666afc4f6f3af5f53b4ab9222234f6f'],
  street: ['male-adult-04', 'd00258ade6fbc41ad269471b16f313b8b47a7d474b4c8b6fbb426134e306b564']
};
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const keepMorphs = ['AA_VI_10_aa','AK_09_EyeBlinkLeft','AK_10_EyeBlinkRight','AK_44_MouthSmileLeft','AK_45_MouthSmileRight'];
const [notice] = (await readFile('assets/LICENSES.txt', 'utf8')).split('\n\n\nCurrent companion');
const guests = {};
for (const [id, [name, sourceSHA256]] of Object.entries(sources)) {
  const source = 'https://huggingface.co/datasets/codepawl/rocketbox-avatars-glb/resolve/' +
    revision + '/objects/' + name + '/' + name + '.glb';
  const bytes = process.argv[2] ? await readFile(join(process.argv[2], name + '.glb'))
    : Buffer.from(await (await fetch(source)).arrayBuffer());
  assert.equal(digest(bytes), sourceSHA256, name);
  const {json, binary} = parseGLB(await compactAvatar(bytes, {decoder:MeshoptDecoder, keepMorphs}));
  json.asset.copyright = notice.trim();
  const result = writeGLB(json, binary);
  const file = 'assets/characters/' + id + '.glb';
  await writeFile(file, result);
  guests[id] = {source, sourceSHA256, file, outputSHA256:digest(result), bytes:result.length};
}
await writeFile('art-sources/rocketbox/guests.json', JSON.stringify({
  upstream:'https://github.com/microsoft/Microsoft-Rocketbox', license:'MIT', copyright:'Copyright (c) 2020 Microsoft',
  changes:'Meshopt decompression and removal of unused morph targets. Runtime motion and outfit previews authored locally.',
  guests
}, null, 2) + '\n');
