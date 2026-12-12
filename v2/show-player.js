import { showPhase } from './show-phase.js';

// The room owns the choreography clock. Each browser prepares and seeks its own media.
export function createShowPlayer(audio, { now, reportReady }) {
  let current = null;
  function stop() {
    if (!current) return;
    current = null;
    audio.onloadedmetadata = audio.oncanplay = audio.onseeked = audio.onerror = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  function phaseAt(segment, time) {
    const run = segment && current?.segment.trackId === segment.trackId ? current : null;
    return showPhase(segment, time, { readyAt: run?.readyAt, error: run?.error,
      playing: Boolean(run?.playing && !audio.paused && audio.readyState >= 3 && !audio.seeking) });
  }

  function sync(run, time) {
    if (current !== run) return;
    const segment = run.segment;
    let state = phaseAt(segment, time);
    if (state.skipped || ['exit-stage', 'ended'].includes(state.phase)) {
      if (!audio.paused) audio.pause();
      return;
    }
    if (run.error || audio.readyState < 1) return;
    const cue = (segment.audioOffsetMs || 0) / 1000;
    if (!run.positioned) {
      run.positioned = true;
      run.startPosition = cue + (run.joinedMidDance ? state.danceElapsedMs / 1000 : 0);
      if (Math.abs(audio.currentTime - run.startPosition) > 0.05) {
        audio.currentTime = run.startPosition;
        return;
      }
    }
    if (audio.seeking || audio.readyState < 3) return;
    if (run.readyAt == null) {
      if (Math.abs(audio.currentTime - run.startPosition) > 0.4) return;
      run.readyAt = time;
      state = phaseAt(segment, time);
    }
    if (state.pending) {
      if (run.reporting || time < run.nextReport) return;
      run.reporting = true;
      // Retry a lost acknowledgement, respecting the room's current segment on each tick.
      run.nextReport = time + 1800;
      Promise.resolve(reportReady({ showId: run.showId, trackId: segment.trackId }))
        .catch(() => {}).finally(() => { run.reporting = false; });
      return;
    }
    if (state.phase !== 'wait-for-playback' && state.phase !== 'dance') return;
    const expected = cue + state.danceElapsedMs / 1000;
    if (Math.abs(audio.currentTime - expected) > (run.playing ? 1.2 : 0.35)) audio.currentTime = expected;
    if (!audio.paused || run.starting || run.playing && audio.ended) return;
    run.starting = true;
    audio.play().then(() => {
      if (current === run) run.playing = true;
    }).catch(error => {
      if (current === run && error.name !== 'AbortError') run.error = error.name === 'NotAllowedError' ? 'permission' : 'media';
    }).finally(() => { run.starting = false; });
  }

  function update(showId, segment, time) {
    if (!segment || segment.skipped) { stop(); return; }
    if (current?.showId !== showId || current.segment.trackId !== segment.trackId) {
      stop();
      const run = current = { showId, segment, readyAt: null, nextReport: 0,
        joinedMidDance: showPhase(segment, time).phase === 'dance' };
      audio.onloadedmetadata = audio.oncanplay = audio.onseeked = () => sync(run, now());
      audio.onerror = () => { if (current === run) run.error = 'media'; };
      audio.src = segment.audioAsset;
      audio.load();
    }
    current.segment = segment;
    sync(current, time);
  }

  function retry() {
    const run = current;
    if (!run?.error) return;
    const reload = run.error === 'media';
    run.error = null;
    if (reload) {
      run.readyAt = null;
      run.positioned = run.playing = false;
      audio.load();
    } else sync(run, now());
  }
  // Older view consumers use danceAt for the local walk destination until playback begins.
  function view(segment, time) {
    const state = phaseAt(segment, time);
    return state && { ...state, danceAt: state.phase === 'dance' ? segment.danceAt : state.stageAt };
  }
  return { update, phaseAt, view, retry, dispose: stop, get error() { return current?.error; } };
}
