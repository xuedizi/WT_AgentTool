import { backgroundTracks } from './background-catalog.js';

const cycleMs = backgroundTracks.reduce((sum, track) => sum + track.durationMs, 0);

export function firstBackground(startedAt) {
  return { trackId: backgroundTracks[0].id, startedAt };
}

export function backgroundAt(anchor, now) {
  let index = backgroundTracks.findIndex(track => track.id === anchor?.trackId);
  if (index < 0 || !Number.isFinite(anchor.startedAt)) return null;
  let offsetMs = Math.max(0, (anchor.pausedAt ?? now) - anchor.startedAt) % cycleMs;
  while (offsetMs >= backgroundTracks[index].durationMs) {
    offsetMs -= backgroundTracks[index].durationMs;
    index = (index + 1) % backgroundTracks.length;
  }
  return { track: backgroundTracks[index], offsetMs };
}
