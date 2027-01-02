import { ROOM_CAPACITY } from '../src/room-capacity.js';
import { portrait } from './portraits.js';

export function mountMemberList(guests, voice) {
  const panel = document.createElement('details');
  const counter = document.createElement('summary');
  const hint = document.createElement('p');
  hint.className = 'member-hint';
  const list = document.createElement('ul');
  list.className = 'members';
  panel.append(counter, hint, list);
  guests.prepend(panel);
  const rows = new Map();

  function syncVisibility() {
    voice.setMonitoring(panel.open && !document.hidden && panel.getClientRects().length > 0);
  }
  panel.addEventListener('toggle', syncVisibility);
  document.addEventListener('visibilitychange', syncVisibility);
  // The room drawer can be closed without collapsing its details element.
  const observer = new ResizeObserver(syncVisibility);
  observer.observe(panel);

  function createRow(member, self) {
    const id = member.memberId;
    const node = document.createElement('li');
    const info = document.createElement('div');
    info.className = 'member-info';
    const name = document.createElement('span');
    name.textContent = member.name;
    const state = document.createElement('small');
    info.append(name, state);
    node.append(portrait(member.avatarId), info);
    if (self) {
      state.textContent = '本人';
      return {node, member};
    }

    const mute = document.createElement('button');
    mute.className = 'member-mute';
    mute.type = 'button';
    mute.setAttribute('aria-label', '仅在本机静音 ' + member.name);
    const scale = document.createElement('label');
    scale.className = 'member-volume';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.setAttribute('aria-label', member.name + ' 的播放音量');
    slider.title = '本机音量';
    const percent = document.createElement('span');
    scale.append(slider, percent);
    node.append(mute, scale);

    let muted = false, speaking = false;
    function renderState() {
      const active = speaking && !muted;
      node.classList.toggle('is-speaking', active);
      state.textContent = muted ? '本机已静音' : active ? '正在发言' : '';
    }
    function mix(patch) {
      const settings = voice.setMemberMix(id, patch);
      muted = settings.muted;
      const value = Math.round(settings.volume * 100);
      slider.value = String(value);
      slider.setAttribute('aria-valuetext', value + '%');
      percent.textContent = value + '%';
      mute.textContent = muted ? '恢复' : '静音';
      mute.setAttribute('aria-pressed', String(muted));
      renderState();
    }
    slider.oninput = () => mix({volume: Number(slider.value) / 100});
    mute.onclick = () => mix({muted: !muted});
    mix({});
    return {
      node, member,
      setSpeaking(value) {
        speaking = value;
        renderState();
      }
    };
  }

  return {
    limitVolume() {
      hint.textContent = '浏览器限制调节，请用系统音量。本页仍可设为 0% 或单独静音。';
    },
    update(room) {
      counter.textContent = `包厢成员 · ${room.members.length} / ${ROOM_CAPACITY}`;
      const ids = new Set(room.members.map(m => m.memberId));
      for (const [id, row] of rows) {
        if (!ids.has(id)) {
          row.node.remove();
          rows.delete(id);
        }
      }
      // Keep the actual inputs through snapshots so dragging and keyboard focus survive.
      room.members.forEach((member, index) => {
        const id = member.memberId;
        let row = rows.get(id);
        if (!row || row.member.name !== member.name || row.member.avatarId !== member.avatarId) {
          row?.node.remove();
          row = createRow(member, id === room.self.memberId);
          rows.set(id, row);
        }
        if (list.children[index] !== row.node) list.insertBefore(row.node, list.children[index] ?? null);
      });
    },
    setSpeaking(id, active) {
      rows.get(id)?.setSpeaking?.(active);
    },
    open() {
      panel.open = true;
      counter.focus({preventScroll:true});
      panel.scrollIntoView({block:'nearest'});
    },
    dispose() {
      panel.removeEventListener('toggle', syncVisibility);
      document.removeEventListener('visibilitychange', syncVisibility);
      observer.disconnect();
      voice.setMonitoring(false);
      rows.clear();
      panel.remove();
    }
  };
}
