// The server sets the beat and exit. A browser can delay its own walk to the stage.
const fraction = (time, from, to) => Math.max(0, Math.min(1, (time - from) / Math.max(1, to - from)));

export function activeShowSegment(show, time) {
  return show?.segments?.find(s => Number.isFinite(s.startsAt) && time >= s.startsAt &&
    (s.endsAt == null || time < s.endsAt));
}

export function showPhase(segment, time, media) {
  if (!segment) return null;
  const hasConsole = Number.isFinite(segment.kioskAt);
  const pending = hasConsole && segment.walkAt == null && !segment.skipped;
  const hasExcerpt = Number.isFinite(segment.durationMs) && Number.isFinite(segment.danceAt);
  const returnAt = segment.returnAt ?? (hasExcerpt && !segment.skipped
    ? segment.danceAt + segment.durationMs : segment.endsAt - 1200);
  let walkAt = segment.walkAt;
  let stageAt = segment.danceAt;
  if (hasConsole) {
    const readyAt = media ? media.readyAt : walkAt;
    if (Number.isFinite(walkAt) && Number.isFinite(readyAt)) {
      walkAt = Math.max(walkAt, readyAt);
      stageAt = walkAt + (segment.danceAt - segment.walkAt);
    } else {
      walkAt = null;
      stageAt = null;
    }
  }
  const missedWalk = hasConsole && !pending && (stageAt == null ? time >= returnAt : stageAt >= returnAt);
  const skipped = Boolean(segment.skipped || missedWalk);
  const waitingForPlayback = hasConsole && (media ? !media.playing : Boolean(segment.waitingForPlayback));
  const danceElapsedMs = Number.isFinite(segment.danceAt) ? Math.max(0, time - segment.danceAt) : 0;
  let phase, progress = 0;
  if (time < segment.startsAt) phase = 'upcoming';
  else if (time >= segment.endsAt) phase = 'ended';
  else if (!pending && time >= returnAt) {
    phase = skipped && hasConsole ? 'exit-console' : 'exit-stage';
    progress = fraction(time, returnAt, segment.endsAt);
  } else if (hasConsole && time < segment.kioskAt) {
    phase = 'approach-console';
    progress = fraction(time, segment.startsAt, segment.kioskAt);
  } else if (hasConsole && (skipped || walkAt == null || time < walkAt)) {
    phase = 'select-song';
  } else if (time < stageAt) {
    phase = 'walk-to-stage';
    progress = fraction(time, hasConsole ? walkAt : segment.startsAt, stageAt);
  } else if (waitingForPlayback) phase = 'wait-for-playback';
  else phase = 'dance';

  return {
    ...segment, phase, progress, hasConsole, skipped, returnAt, walkAt, stageAt, waitingForPlayback,
    danceElapsedMs, pending, error: media?.error,
    announcing: !skipped && (pending || time < segment.danceAt) &&
      ['approach-console', 'select-song', 'walk-to-stage'].includes(phase)
  };
}

export function songCaption(view, name) {
  if (!view) return '';
  if (view.skipped) return '歌曲未能及时加载，本段跳过。';
  if (!view.hasConsole) return view.announcement;
  if (view.phase === 'exit-stage') return name + '的表演已结束。';
  if (view.error === 'media') return '歌曲加载失败，可点击「重试加载歌曲」。';
  if (view.error === 'stalled') return '歌曲还在加载，可继续等候或重试。';
  if (view.error === 'permission') return '点击「播放演出声音」继续。';
  switch (view.phase) {
    case 'approach-console': return name + '正在走向点歌台。';
    case 'select-song': return name + '正在点播《' + view.title + '》。';
    case 'walk-to-stage': return name + '正在走向舞区。';
    case 'wait-for-playback': return '正在等待音乐播放。';
    default: return view.announcement;
  }
}
