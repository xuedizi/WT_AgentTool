import { randomInt, randomUUID } from 'node:crypto';
import { energeticTracks, backgroundArtists } from '../src/background-catalog.js';
import { announcementClip, hostessLines, tracks } from '../src/lounge-program.js';

const TO_KIOSK_MS = 2800;
const SELECT_MS = 650;
const AUDIO_WAIT_MS = 30000;
const TO_STAGE_MS = 1800;
const EXIT_MS = 1200;

export function startShow(now, cast) {
  let cursor = now;
  const available = [...energeticTracks];
  const segments = tracks.filter(track => cast.has(track.companionId)).map(({ companionId, durationMs, clipId }) => {
    const [song] = available.splice(randomInt(available.length), 1);
    const startsAt = cursor,
      kioskAt = startsAt + TO_KIOSK_MS,
      danceAt = kioskAt + AUDIO_WAIT_MS + TO_STAGE_MS;
    cursor = danceAt + durationMs + EXIT_MS;
    return {
      companionId, clipId, durationMs, startsAt, kioskAt, walkAt: null, skipped: false, danceAt, endsAt: cursor,
      trackId: song.id, title: song.title, artist: backgroundArtists[song.album],
      bpm: song.bpm, audioOffsetMs: song.danceOffsetMs,
      audioAsset: '/assets/music/background/' + song.id + '.mp3',
      announcement: hostessLines[announcementClip(companionId, song.id)]
    };
  });
  return segments.length ? { id: randomUUID(), startsAt: now, endsAt: cursor, segments } : null;
}

// Older persisted shows have no walkAt field and keep their fixed schedule.
function awaitingAudio(segment) {
  return segment.walkAt === null && !segment.skipped;
}

export function nextShowWake(show) {
  if (!show) return null;
  const pending = show.segments.find(awaitingAudio);
  return pending ? pending.kioskAt + AUDIO_WAIT_MS : show.endsAt;
}

function shiftSegment(segment, shift) {
  for (const key of ['startsAt', 'kioskAt', 'walkAt', 'danceAt', 'returnAt', 'endsAt']) {
    if (Number.isFinite(segment[key])) segment[key] += shift;
  }
}

export function retainShowCast(show, cast, now) {
  if (!show || show.segments.every(segment => cast.has(segment.companionId))) return show;
  let removedTime = 0;
  const segments = [];
  for (const segment of show.segments) {
    if (!cast.has(segment.companionId)) {
      // Elapsed time belongs to the room's history. Move later acts up by the unplayed remainder.
      removedTime += Math.max(0, segment.endsAt - Math.max(segment.startsAt, now));
      continue;
    }
    if (removedTime) shiftSegment(segment, -removedTime);
    segments.push(segment);
  }
  const last = segments.at(-1);
  if (!last || last.endsAt <= now) return null;
  return { ...show, segments, startsAt: segments[0].startsAt, endsAt: last.endsAt };
}

function setSegmentEnd(show, index, endsAt) {
  const segment = show.segments[index];
  const shift = endsAt - segment.endsAt;
  segment.endsAt = endsAt;
  // Only the active song can be confirmed, so every later song is still pending.
  for (const later of show.segments.slice(index + 1)) shiftSegment(later, shift);
  show.endsAt = show.segments.at(-1).endsAt;
}

export function confirmShowAudio(show, { showId, trackId }, now) {
  if (!show || show.id !== showId) return false;
  const index = show.segments.findIndex(awaitingAudio);
  const segment = show.segments[index];
  if (!segment || segment.trackId !== trackId || now < segment.startsAt || now >= segment.kioskAt + AUDIO_WAIT_MS)
    return false;
  segment.walkAt = Math.max(now, segment.kioskAt + SELECT_MS);
  segment.danceAt = segment.walkAt + TO_STAGE_MS;
  setSegmentEnd(show, index, segment.danceAt + segment.durationMs + EXIT_MS);
  return true;
}

export function expireShowWaits(show, now) {
  for (const [index, segment] of show.segments.entries()) {
    if (!awaitingAudio(segment)) continue;
    const deadline = segment.kioskAt + AUDIO_WAIT_MS;
    if (now < deadline) break;
    segment.skipped = true;
    segment.returnAt = deadline;
    setSegmentEnd(show, index, deadline + EXIT_MS);
  }
}
