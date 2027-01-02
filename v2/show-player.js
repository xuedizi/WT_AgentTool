import { showPhase } from './show-phase.js';

// The room owns the choreography clock. Each browser prepares and seeks its own media.
export function createShowPlayer(audio, { now, reportReady, performerReady = () => true }) {
  let current = null;
  function setMuted(value) {
    // During silent preload only change the state to restore afterwards.
    if (current?.warmup) current.warmup.muted = value;
    else audio.muted = value;
  }
  function endWarmup(run) {
    if (!run.warmup) return;
    audio.pause();
    audio.muted = run.warmup.muted;
    run.warmup = null;
  }

  // Some mobile browsers suspend preload at metadata until play() is called.
  // Keep this attempt silent and separate from the actual stage playback.
  function warmup(run) {
    const attempt = run.warmup = { muted: audio.muted };
    audio.muted = true;
    audio.play().catch(error => {
      if (current !== run || run.warmup !== attempt) return;
      endWarmup(run);
      run.error = error.name === 'NotAllowedError' ? 'permission' : 'media';
    });
  }

  function stop() {
    if (!current) return;
    endWarmup(current);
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

  function prepare(run, time, cue) {
    const buffered = audio.readyState >= 3 && !audio.seeking;
    if (buffered) {
      endWarmup(run);
      // A rejected warmup need not block a download that completed on its own.
      if (run.error === 'permission') run.error = null;
    }
    if (run.error === 'media' || run.error === 'permission') return false;
    const elapsed = time - run.loadedAt;
    if (!buffered && !run.warmup && audio.networkState === 1 && elapsed >= 1500) warmup(run);
    // A slow connection can still recover without losing its buffered data.
    run.error = elapsed >= 6000 ? 'stalled' : null;
    if (audio.readyState < 1 || audio.seeking) return false;
    run.startPosition ??= cue;
    // A metadata-time seek can be clamped to zero before the range is available.
    const drift = Math.abs(audio.currentTime - run.startPosition);
    if (drift > (run.nextSeek == null ? 0.05 : 0.4)) {
      if (run.nextSeek == null || time >= run.nextSeek) {
        run.nextSeek = time + 1000;
        audio.currentTime = run.startPosition;
      }
      return false;
    }
    if (!buffered) return false;
    run.error = null;
    return performerReady(run.segment.companionId);
  }

  function sync(run, time) {
    if (current !== run) return;
    const segment = run.segment;
    let state = phaseAt(segment, time);
    if (state.skipped || ['exit-stage', 'ended'].includes(state.phase)) {
      endWarmup(run);
      if (!audio.paused) audio.pause();
      return;
    }
    const cue = (segment.audioOffsetMs || 0) / 1000;
    if (run.readyAt == null) {
      if (!prepare(run, time, cue + (run.joinedMidDance ? state.danceElapsedMs / 1000 : 0))) return;
      run.readyAt = time;
      state = phaseAt(segment, time);
    }
    if (run.error || audio.seeking || audio.readyState < 3) return;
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
      const run = current = { showId, segment, readyAt: null, nextReport: 0, loadedAt: time,
        joinedMidDance: showPhase(segment, time).phase === 'dance' };
      audio.onloadedmetadata = audio.oncanplay = audio.onseeked = () => sync(run, now());
      audio.onerror = () => {
        if (current !== run) return;
        endWarmup(run);
        run.error = 'media';
      };
      audio.src = segment.audioAsset;
      audio.load();
    }
    current.segment = segment;
    sync(current, time);
  }

  function retry() {
    const run = current;
    if (!run?.error) return;
    const reload = run.error === 'media' || run.error === 'stalled';
    run.error = null;
    if (reload) {
      endWarmup(run);
      run.readyAt = null;
      run.startPosition = run.nextSeek = null;
      run.playing = false;
      run.loadedAt = now();
      audio.load();
    } else if (run.readyAt == null && audio.readyState < 3) warmup(run);
    else sync(run, now());
  }
  // Older view consumers use danceAt for the local walk destination until playback begins.
  function view(segment, time) {
    const state = phaseAt(segment, time);
    return state && { ...state, danceAt: state.phase === 'dance' ? segment.danceAt : state.stageAt };
  }
  return { update, phaseAt, view, retry, setMuted, dispose: stop, get error() { return current?.error; } };
}
