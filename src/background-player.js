import { backgroundArtists, backgroundPlaylists, backgroundTracks } from './background-catalog.js';
import { backgroundAt } from './background-timeline.js';

// The room owns the timeline. Autoplay permission and volume belong to the device.
export function mountBackgroundPlayer(root, selectTrack, now = Date.now) {
  root.classList.add('background-player');
  root.innerHTML = `<strong>包厢背景音乐</strong>
    <div class="bg-controls"><button type="button" data-prev>上一首</button>
    <select aria-label="为全包厢选择背景音乐">${backgroundPlaylists.map(playlist =>
      `<optgroup label="${playlist.name}">${playlist.tracks.map(track =>
        `<option value="${track.id}">${track.title}</option>`).join('')}</optgroup>`).join('')}</select>
    <button type="button" data-next>下一首</button></div>
    <div class="bg-controls"><button type="button" data-listen>本机静音</button>
    <label>本机音量 <input aria-label="背景音乐音量" type="range" min="0" max="100" value="18"></label></div>
    <small><a data-source target="_blank" rel="noopener"></a> ·
    <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a> · 全包厢同步</small>
    <small role="status"></small>`;
  const find = selector => root.querySelector(selector);
  const select = find('select'), listen = find('[data-listen]'), source = find('[data-source]');
  const status = find('[role=status]'), previous = find('[data-prev]'), next = find('[data-next]');
  const audio = new Audio();
  audio.volume = 0.18;
  audio.preload = 'none';
  let anchor = null, loaded = '', muted = false, suspended = false, blocked = false;
  let version = 0, pending = false;
  function halt() {
    version++;
    pending = false;
    audio.pause();
  }
  function sync() {
    const position = backgroundAt(anchor, now());
    if (!position) return;
    const { track, offsetMs } = position;
    if (select.value !== track.id) select.value = track.id;
    if (source.dataset.album !== track.album) {
      source.dataset.album = track.album;
      source.textContent = backgroundArtists[track.album];
      source.href = 'https://archive.org/details/' + track.album;
    }
    listen.textContent = muted || blocked ? '本机收听' : '本机静音';
    if (suspended || muted) return;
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
    if (blocked) {
      if (audio.error) loaded = '';
      blocked = false;
      muted = false;
    } else muted = !muted;
    if (muted) halt();
    status.textContent = '';
    sync();
  };
  find('input').oninput = event => { audio.volume = Number(event.target.value) / 100; };
  async function choose(id) {
    if (audio.error) { blocked = false; loaded = ''; }
    previous.disabled = next.disabled = select.disabled = true;
    try { await selectTrack(id); }
    catch { status.textContent = '未能切歌，请重试。'; }
    finally { previous.disabled = next.disabled = select.disabled = false; sync(); }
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
    update(nextAnchor, foreground = false) {
      if ((foreground && !suspended) || (!nextAnchor && anchor)) halt();
      suspended = foreground;
      anchor = nextAnchor;
      sync();
    },
    stop() {
      anchor = null;
      loaded = '';
      blocked = false;
      halt();
      audio.removeAttribute('src');
      audio.load();
      status.textContent = '';
    }
  };
}
