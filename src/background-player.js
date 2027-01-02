import { backgroundArtists, backgroundPlaylists, backgroundTracks } from './background-catalog.js';
import { backgroundAt } from './background-timeline.js';

// Some mobile players ignore volume writes. In that case use the room's
// speaker context, with a separate gain from speech and no path to capture.
export function createMusicLevel(audio, volume, outputContext, mute = value => { audio.muted = value; }) {
  let ducked = false, gain, muteOnly = false;
  function apply() {
    const value = volume * (ducked ? .25 : 1);
    if (muteOnly) return mute(ducked || !value);
    if (gain) {
      gain.gain.value = value;
      return;
    }
    try {
      audio.volume = value;
      if (Math.abs(audio.volume - value) < .001) return;
    } catch { /* Try Web Audio below. */ }
    try {
      const context = outputContext();
      const node = context.createGain();
      node.gain.value = value;
      context.createMediaElementSource(audio).connect(node);
      node.connect(context.destination);
      gain = node;
    } catch {
      // No level control available. Do not let full-volume music drown out a call.
      muteOnly = true;
      mute(ducked || !value);
    }
  }
  apply();
  return {
    setVolume(value) { volume = value; apply(); },
    duck(value) {
      if (ducked === value) return;
      ducked = value;
      apply();
    }
  };
}

// The room owns the timeline. Autoplay permission and volume belong to the device.
export function mountBackgroundPlayer(root, send, now = Date.now, deferred = false, outputContext) {
  root.classList.add('background-player');
  root.hidden = true;
  root.innerHTML = `<details class="track-info">
    <summary aria-label="包厢音乐 · 曲目信息" title="曲目信息">
      <span class="record" aria-hidden="true"></span>包厢音乐
    </summary>
    <div class="track-credits">
      <strong data-track></strong>
      <a data-source target="_blank" rel="noopener"></a>
      <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="license noopener">CC BY 3.0</a>
    </div>
    </details>
    <p class="music-scope" data-scope aria-live="polite"></p>
    <select aria-label="为全包厢选择背景音乐">${backgroundPlaylists.map(playlist =>
      `<optgroup label="${playlist.name}">${playlist.tracks.map(track =>
        `<option value="${track.id}">${track.title}</option>`).join('')}</optgroup>`).join('')}</select>
    <progress aria-label="包厢曲目进度" max="1" value="0"></progress>
    <div class="bg-controls" role="group" aria-label="全包厢同步">
      <button type="button" data-prev aria-label="上一首" title="上一首"></button>
      <button type="button" data-pause>暂停音乐</button>
      <button type="button" data-next aria-label="下一首" title="下一首"></button>
    </div>
    <div class="bg-volume">
      <button type="button" data-listen>本机静音</button>
      <input aria-label="背景音乐音量" type="range" min="0" max="100" value="18">
      <span aria-hidden="true" data-level>18%</span>
    </div>
    <small role="status"></small>`;
  const find = selector => root.querySelector(selector);
  const select = find('select'), listen = find('[data-listen]'), source = find('[data-source]');
  const status = find('[role=status]'), previous = find('[data-prev]'), next = find('[data-next]');
  const progress = find('progress'), record = find('.record'), level = find('[data-level]');
  const details = find('.track-info'), title = find('[data-track]');
  const pauseButton = find('[data-pause]'), scope = find('[data-scope]');
  const audio = new Audio();
  const music = createMusicLevel(audio, .18, outputContext);
  audio.preload = 'none';
  let anchor = null, loaded = '', muted = false, suspended = false, blocked = false;
  let version = 0, pending = false, sending = false;
  audio.onplaying = () => { record.dataset.playing = 'true'; };
  audio.onpause = audio.onwaiting = () => { record.dataset.playing = 'false'; };
  function halt() {
    version++;
    pending = false;
    audio.pause();
  }
  function sync() {
    const position = backgroundAt(anchor, now());
    if (!position) return;
    const { track, offsetMs } = position;
    progress.value = offsetMs / track.durationMs;
    if (select.value !== track.id) select.value = track.id;
    if (select.title !== track.title) {
      select.title = track.title;
      title.textContent = track.title;
    }
    if (source.dataset.album !== track.album) {
      source.dataset.album = track.album;
      source.textContent = backgroundArtists[track.album];
      source.href = 'https://archive.org/details/' + track.album;
    }
    const listenLabel = deferred || muted || blocked ? '本机收听' : '本机静音';
    if (listen.textContent !== listenLabel) listen.textContent = listenLabel;
    if (deferred || suspended || muted) return;
    if (loaded !== track.id) {
      halt();
      loaded = track.id;
      audio.src = 'assets/music/background/' + track.id + '.mp3';
      if (!blocked) status.textContent = '';
    }
    if (blocked) return;
    if (audio.readyState >= 1 && Math.abs(audio.currentTime - offsetMs / 1000) > 0.75)
      audio.currentTime = offsetMs / 1000;
    if (audio.paused && !audio.ended && !pending) {
      pending = true;
      const attempt = version;
      audio.play().catch(error => {
        if (attempt !== version || error.name === 'AbortError') return;
        blocked = true;
        listen.textContent = '本机收听';
        status.textContent = error.name === 'NotAllowedError' ? '点「本机收听」开启声音。' : '音频暂不可用，可重试或切歌。';
      }).finally(() => { if (attempt === version) pending = false; });
    }
  }
  audio.onloadedmetadata = sync;
  audio.onerror = () => {
    if (!anchor || !loaded) return;
    blocked = true;
    status.textContent = '音频暂不可用，可重试或切歌。';
    listen.textContent = '本机收听';
  };
  listen.onclick = () => {
    if (deferred) deferred = false;
    else if (blocked) {
      if (audio.error) loaded = '';
      blocked = false;
      muted = false;
    } else muted = !muted;
    if (muted) halt();
    status.textContent = '';
    sync();
  };
  find('input').oninput = event => {
    music.setVolume(Number(event.target.value) / 100);
    level.textContent = event.target.value + '%';
  };
  function controls() {
    const manual = Boolean(anchor?.manualPaused);
    const cast = anchor?.pausedAt != null && (!manual || anchor.castPaused);
    const message = cast ? (manual ? '选人中 · 已手动暂停' : '选人中，选完自动续播') : '';
    if (scope.textContent !== message) scope.textContent = message;
    const label = cast ? (manual ? '选完续播' : '已暂停') : manual ? '继续播放' : '暂停音乐';
    if (pauseButton.textContent !== label) pauseButton.textContent = label;
    pauseButton.title = cast ? label : manual ? '继续播放全包厢背景音乐' : '暂停全包厢背景音乐';
    pauseButton.dataset.resume = String(manual);
    pauseButton.disabled = sending || Boolean(cast && !manual);
    previous.disabled = next.disabled = select.disabled = sending;
  }
  async function command(type, payload) {
    if (sending || !anchor) return;
    sending = true;
    controls();
    if (!blocked) status.textContent = '';
    try { await send(type, payload); }
    catch { status.textContent = type === 'background.select' ? '未能切歌，请重试。' : '音乐操作失败，请重试。'; }
    finally { sending = false; controls(); sync(); }
  }
  pauseButton.onclick = () => {
    if (pauseButton.disabled) return;
    return command(anchor?.manualPaused ? 'background.resume' : 'background.pause');
  };
  function choose(id) {
    deferred = false;
    if (audio.error) { blocked = false; loaded = ''; }
    return command('background.select', { trackId:id });
  }
  function adjacent(step) {
    const current = backgroundAt(anchor, now());
    if (!current) return;
    const count = backgroundTracks.length;
    void choose(backgroundTracks[(backgroundTracks.indexOf(current.track) + step + count) % count].id);
  }
  previous.onclick = () => adjacent(-1);
  next.onclick = () => adjacent(1);
  select.onchange = () => { void choose(select.value); };
  return {
    resume() {
      if (!deferred) return;
      deferred = false;
      sync();
    },
    update(nextAnchor, show = false, duckMusic = false) {
      music.duck(duckMusic);
      const pause = show || nextAnchor?.pausedAt != null;
      if ((pause && !suspended) || (!nextAnchor && anchor)) halt();
      if (Boolean(anchor) !== Boolean(nextAnchor)) {
        root.hidden = !nextAnchor;
        if (!nextAnchor) details.open = false;
      }
      suspended = pause;
      const changed = anchor !== nextAnchor;
      anchor = nextAnchor;
      if (changed) controls();
      sync();
    },
    stop() {
      anchor = null;
      root.hidden = true;
      details.open = false;
      loaded = '';
      blocked = false;
      halt();
      audio.removeAttribute('src');
      audio.load();
      status.textContent = '';
    }
  };
}
