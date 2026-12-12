import test from 'node:test';
import assert from 'node:assert/strict';
import { backgroundTracks } from '../src/background-catalog.js';
import { backgroundAt, firstBackground } from '../src/background-timeline.js';

test('a late listener resolves the same song and offset across playlist boundaries', () => {
  const last = backgroundTracks.at(-1);
  const anchor = { trackId: last.id, startedAt: 1000 };
  const elapsed = last.durationMs + 1270;
  const cycle = backgroundTracks.reduce((sum, track) => sum + track.durationMs, 0);
  assert.equal(new Set(backgroundTracks.map(t => t.id)).size, 40);
  assert.deepEqual(backgroundAt(anchor, 1000 + elapsed + cycle * 4), { track: backgroundTracks[0], offsetMs: 1270 });
});

test('rooms start with all 20 energetic songs before the existing English playlist', () => {
  const opening = firstBackground(1000);
  assert.equal(opening.trackId, 'destroyer');
  const priority = backgroundTracks.slice(0, 20);
  assert.ok(priority.every(track => !['jamendo-112820', 'jamendo-158415'].includes(track.album)));
  const boundary = 1000 + priority.reduce((sum, track) => sum + track.durationMs, 0);
  assert.equal(backgroundAt(opening, boundary - 1).track.id, priority.at(-1).id);
  assert.equal(backgroundAt(opening, boundary).track.id, 'i-will-not-let-you-let-me-down');
  const selected = { trackId: 'crazy-glue', startedAt: 3500 };
  assert.equal(backgroundAt(selected, 5500).offsetMs, 2000);
});
