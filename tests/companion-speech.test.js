import test from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { diceClip } from '../v2/companion-speech.js';
import { hostessLines, introductions } from '../src/lounge-program.js';
import { ROOM_CAPACITY } from '../src/room-capacity.js';
import { publicAsset } from '../scripts/public-assets.mjs';

test('安姐的迎宾、报幕和每位佳丽的介绍、骰局均有同音色录音', async () => {
  const ids = Object.keys(introductions);
  const clips = [...Object.keys(hostessLines), ...ids.map(id => 'intro-' + id)];
  for (const type of ['open', 'roll']) clips.push(diceClip({ type }));
  const maxCount = 7 * (ROOM_CAPACITY + ids.length);
  for (let count = 1; count <= maxCount; count++) {
    for (let face = 1; face <= 6; face++) {
      const clip = diceClip({ type: 'bid', subtitle: count + ' 个 ' + face });
      assert.equal(clip, 'bid-' + count + '-' + face);
      clips.push(clip);
    }
  }
  for (const clip of clips) {
    const path = '/assets/voices/iris/' + clip + '.mp3';
    assert.ok(publicAsset(path), path);
    assert.ok((await stat(new URL('..' + path, import.meta.url))).size > 200, path);
  }
  assert.equal(publicAsset('/voice-temp/艾莉.wav'), false);
});
