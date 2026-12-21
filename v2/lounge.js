import { activeShowSegment, songCaption } from './show-phase.js';
import { createShowPlayer } from './show-player.js';
import { mountBackgroundPlayer } from '../src/background-player.js';
import { createRoomClient } from '../src/room-client.js';
import { announcementClip, hostessLines, introductions, invitedShow } from '../src/lounge-program.js';
import { hallViews } from './scene-frame.js';
import { mountScene } from './scene.js';
import { mountVoice } from './voice.js';
import { renderDicePanel } from './dice.js';
import { createCompanionSpeech, diceClip } from './companion-speech.js';

const errors = {
  ROOM_BUSY: '包厢正在进行其他活动。',
  TABLE_PENDING: '少爷正在上桌，请稍候。',
  NOT_PRESENTER: '请等待当前客人选完。',
  STALE_PRESENTATION: '本批介绍已经结束。',
  INTRO_PLAYING: '请先听完本批介绍。',
  UNAVAILABLE: '这位佳丽已有人邀请。',
  COMPANION_REQUIRED: '请先邀请一位佳丽入座，再安排演出。',
  STALE_ROUND: '牌桌已更新，请按当前局面操作。'
};
function element(parent, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  parent.append(node);
  return node;
}
export function mountLounge(root, guests, initial, onRoster, onStatus, onLost) {
  let snap = initial,
    stopped = false,
    lastFrame = '',
    lastDice = '';
  const spoken = new Set();
  const client = createRoomClient(initial.roomId, adopt, onStatus, onLost, {
    onSignal: msg => voice.onSignal(msg),
    onConnection: fn => voice.onConnection(fn)
  });
  const { now, send } = client;
  const left = element(root, 'div', 'room-left');
  const right = element(root, 'div', 'room-right');
  const compact = matchMedia('(max-width: 760px)');
  const docks = [
    [left, '房间操作'],
    [right, '音乐与声音']
  ].map(([rail, label]) => {
    const toggle = element(root, 'button', 'dock-toggle', label);
    rail.id = rail.className;
    toggle.type = 'button';
    toggle.setAttribute('aria-controls', rail.id);
    toggle.setAttribute('aria-expanded', 'false');
    return { rail, toggle };
  });
  function showDock(selected) {
    scene.cancelGesture();
    for (const { rail, toggle } of docks) {
      rail.classList.toggle('expanded', rail === selected);
      toggle.setAttribute('aria-expanded', String(rail === selected));
    }
  }
  for (const { rail, toggle } of docks)
    toggle.onclick = () => showDock(rail.classList.contains('expanded') ? null : rail);
  for (const { rail, toggle } of docks) {
    rail.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && compact.matches) {
        showDock(null);
        toggle.focus();
      }
    });
  }
  const world = element(root, 'div', 'lounge-world');
  const viewport = element(world, 'div', 'lounge-viewport');
  viewport.tabIndex = -1;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', '包厢实景，可拖动环顾');
  const reset = element(world, 'button', 'scene-reset', '回正视角');
  reset.type = 'button';
  reset.hidden = true;
  const views = element(world, 'div', 'hall-tools');
  views.hidden = true;
  const selector = element(views, 'select');
  selector.setAttribute('aria-label', '今夜有约观景位置');
  for (const name of [...Object.keys(hallViews), '我的座位', '自动导览']) element(selector, 'option', '', name);
  const light = element(views, 'button', '', '蓝金灯光');
  light.type = 'button';
  light.setAttribute('aria-pressed', 'false');
  light.setAttribute('aria-keyshortcuts', 'L');
  light.title = '切换至鎏金灯光（L）';
  const subtitle = element(world, 'div', 'scene-subtitle');
  subtitle.setAttribute('aria-live', 'polite');
  const panel = element(left, 'section', 'lounge-controls');
  const heading = element(panel, 'h2'),
    instructions = element(panel, 'p', 'instruction');
  const actions = element(panel, 'div', 'lounge-actions');
  const launch = element(panel, 'button', 'primary dice-launch', '摇骰子 067');
  launch.type = 'button';
  launch.setAttribute('aria-haspopup', 'dialog');
  launch.hidden = true;
  const dialog = element(root, 'dialog', 'dice-dialog');
  dialog.setAttribute('aria-label', '摇骰子 067');
  const close = element(dialog, 'button', 'dice-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', '收起骰桌');
  const dice = element(dialog, 'div', 'dice-panel');
  const openDice = () => {
    scene.cancelGesture();
    if (!dialog.open) dialog.showModal();
  };
  launch.onclick = openDice;
  close.onclick = () => dialog.close();
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (stopped || dialog.open) return;
    if (!launch.hidden && launch.getClientRects().length) launch.focus({ preventScroll: true });
    else if (compact.matches) docks[0].toggle.focus({ preventScroll: true });
  });
  let openedRound;
  const feedback = element(panel, 'p', 'operation-feedback');
  feedback.setAttribute('role', 'alert');
  left.append(guests);
  const musicPanel = element(right, 'section', 'lounge-sound');
  const background = mountBackgroundPlayer(
    musicPanel,
    (trackId) => send('background.select', { trackId }),
    now
  );
  const sound = element(right, 'details', 'lounge-sound');
  element(sound, 'summary', '', '声音设置');
  const voice = mountVoice(sound, snap.roomId, snap.self.memberId);
  const audio = new Audio();
  audio.preload = 'auto';
  audio.volume = 0.55;
  const companionSpeech = createCompanionSpeech();
  let speechVolume = 0.8,
    musicVolume = 0.55,
    unlocked = false;
  function slider(label, value, change) {
    const field = element(sound, 'label', 'mix-control', label),
      input = element(field, 'input');
    Object.assign(input, { type: 'range', min: '0', max: '1', step: '.05', value });
    input.oninput = () => change(Number(input.value));
  }
  slider('演出音量', musicVolume, (v) => {
    musicVolume = v;
    audio.volume = v;
  });
  slider('角色音量', speechVolume, (v) => {
    speechVolume = v;
    companionSpeech.setVolume(v);
  });
  const soundButton = element(right, 'button', 'secondary', '播放演出声音');
  soundButton.hidden = true;
  function unlock() {
    unlockRoomSpeech();
    player.retry();
  }
  function unlockRoomSpeech() {
    if (!unlocked) lastFrame = '';
    unlocked = true;
    companionSpeech.unlock();
  }
  root.addEventListener('click', unlockRoomSpeech, { capture: true, once: true });
  soundButton.onclick = unlock;
  const player = createShowPlayer(audio, { now, reportReady: data => send('show.audioReady', data) });
  const scene = mountScene(viewport, {
    now,
    resolveShowSegment: player.phaseAt,
    onHallChange(inHall, viewable) {
      views.hidden = !inHall;
      selector.hidden = !viewable;
    },
    onViewChange(manual) {
      if (!manual && document.activeElement === reset) viewport.focus({ preventScroll: true });
      reset.hidden = !manual;
    },
    onSceneTap() {
      if (compact.matches) showDock(null);
    }
  });
  selector.onchange = () => scene.setHallView(selector.value);
  light.onclick = () => {
    const warm = light.getAttribute('aria-pressed') !== 'true';
    light.textContent = warm ? '鎏金灯光' : '蓝金灯光';
    light.title = warm ? '切换至蓝金灯光（L）' : '切换至鎏金灯光（L）';
    light.setAttribute('aria-pressed', String(warm));
    scene.setWarmLight(warm);
  };
  function switchLight(event) {
    if (views.hidden || dialog.open || event.repeat || event.isComposing || event.defaultPrevented ||
        event.altKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== 'l' ||
        event.target.isContentEditable || (event.target !== selector && event.target.closest?.('input, textarea, select'))) return;
    light.click();
  }
  document.addEventListener('keydown', switchLight);
  reset.onclick = () => scene.resetView();
  function adopt(next) {
    const show = invitedShow(next.show, next.members);
    snap = show === next.show ? next : { ...next, show };
    scene.update(snap);
    voice.update(next);
    onRoster(next);
    paint();
  }
  function action(label, run, secondary = false) {
    const b = element(actions, 'button', secondary ? 'secondary' : 'primary', label);
    b.onclick = async () => {
      b.disabled = true;
      feedback.textContent = '';
      unlock();
      try {
        await run();
      } catch (e) {
        feedback.textContent = errors[e.code] || '操作未完成，请重试。';
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  viewport.addEventListener('ktv-board', () => {
    if (snap.self.journey === 'taxi') actions.querySelector('button')?.click();
  });
  function say(id, clip, endsAt = Infinity) {
    if (!id || spoken.has(id) || !unlocked || !speechVolume || document.hidden) return;
    spoken.add(id);
    if (spoken.size > 128) spoken.delete(spoken.values().next().value);
    void companionSpeech.play(clip, () => (endsAt - now()) / 1000);
  }
  function paint() {
    if (stopped) return;
    const time = now(),
      self = snap.self,
      p = snap.presentation,
      segment = activeShowSegment(snap.show, time),
      line = p?.lines.find((l) => time >= l.startsAt && time < l.endsAt),
      served = snap.table && time >= snap.table.endsAt,
      holdingResult = snap.show && time < snap.show.startsAt,
      choosing = p && time >= p.readyAt,
      activeDice = ['rolling', 'bidding'].includes(snap.dice?.phase);
    const event = snap.dice?.event;
    const botLine =
      snap.dice?.bots?.includes(event?.actor) &&
      event?.subtitle &&
      time - event.at < 4000 &&
      self.journey === 'seated' &&
      !p &&
      !segment;
    musicPanel.hidden = self.journey !== 'seated';
    background.update(musicPanel.hidden ? null : snap.background, Boolean(snap.show));
    player.update(snap.show?.id, segment, time);
    soundButton.hidden = !player.error;
    soundButton.textContent = player.error === 'media' ? '重试加载歌曲' : '播放演出声音';
    const view = player.phaseAt(segment, time);
    const songLine = songCaption(view, introductions[segment?.companionId]?.name);
    const frame = JSON.stringify([
      snap.revision,
      self.journey,
      Boolean(served),
      Boolean(choosing),
      Boolean(holdingResult),
      botLine ? event.id : null,
      line?.companionId,
      segment?.trackId,
      songLine
    ]);
    if (frame === lastFrame) return;
    lastFrame = frame;
    actions.replaceChildren();
    let title = '',
      hint = '',
      caption = '';
    if (segment && self.journey !== 'seated') {
      title = introductions[segment.companionId].name + ' · ' + segment.title;
      hint = '你正在观看朋友包厢里的轮舞，演出结束后继续入场。';
      caption = songLine;
    } else if (self.journey === 'taxi') {
      title = '出租车到了';
      hint = '点车门，出发去今夜有约。';
      action('上车', () => send('journey.advance', { from: 'taxi' }));
    } else if (self.journey === 'driving') {
      title = '前往今夜有约';
      hint = '车辆到店后，安姐会来接你。';
      action('跳过行车', () => send('journey.skip', { from: 'driving' }), true);
    } else if (self.journey === 'arrival') {
      title = '安姐带你入座';
      hint = '跟着安姐上楼，包厢就在走廊尽头。';
      caption = '安姐 · ' + hostessLines['hostess-welcome'];
      say('arrival', 'hostess-welcome');
      action('直接入座', () => send('journey.skip', { from: 'arrival' }), true);
    } else if (!served) {
      title = '果盘和啤酒到了';
      hint = '少爷正在为这一桌送上果盘和啤酒。';
    } else if (holdingResult) {
      title = '骰局已结束';
      hint = '看完这局结果，安姐就安排轮舞。';
    } else if (snap.show) {
      title = segment ? introductions[segment.companionId].name + ' · ' + segment.title : '安姐准备报幕';
      hint = '本场由' + snap.show.segments.map(s => introductions[s.companionId].name).join('、') + '表演。';
      caption = segment ? songLine : '安姐 · ' + hostessLines['hostess-show-start'];
      if (!segment && time < snap.show.endsAt) say(snap.show.id + '-start', 'hostess-show-start');
    } else if (p) {
      title = choosing ? '请选择陪坐佳丽' : '安姐带人进来了';
      hint =
        p.ownerId === self.memberId
          ? choosing
            ? '选中的佳丽会坐到你身旁。'
            : '听完这批介绍，就可以邀请一位入座。'
          : '另一位客人正在选人。';
      if (line) {
        caption = introductions[line.companionId].name + ' · ' + line.text;
        say(p.id + line.companionId, 'intro-' + line.companionId, line.endsAt);
      }
      if (choosing && p.ownerId === self.memberId)
        for (const id of p.candidates) {
          const invite = action(
            '邀请' + introductions[id].name + '入座',
            () => send('companion.choose', { presentationId: p.id, companionId: id }),
            true
          );
          const preview = document.createElement('img');
          preview.src = '/assets/portraits/' + id + '.png';
          preview.alt = '';
          invite.classList.add('companion-invite');
          invite.prepend(preview);
        }
    } else {
      title = self.companionId ? introductions[self.companionId].name + '陪你入座' : '已入座';
      const companions = new Set(snap.members.filter(m => m.journey === 'seated' && m.companionId).map(m => m.companionId));
      const canInvite = !self.companionId && companions.size < Object.keys(introductions).length;
      hint = self.companionId
        ? '可以开一局 067，也可以请安姐安排轮舞。'
        : canInvite ? '可邀请朋友报名摇骰子，也可呼叫安姐介绍佳丽。' : '可以和朋友玩 067，也可以请在座佳丽表演。';
      if (canInvite && !activeDice) action('请安姐带人进来', () => send('presentation.start'));
      if (activeDice)
        hint =
          snap.dice.phase === 'rolling'
            ? '本局正在摇盅。'
            : snap.dice.turn === self.memberId
              ? '轮到你叫骰，点「返回骰桌」继续。'
              : '牌局进行中，可返回骰桌看上家叫骰。';
      if (companions.size) {
        if (snap.showQueued) hint = '安姐已记下，这局结束后安排轮舞。';
        else action('请安姐安排跳舞', () => send('show.request'), true);
      }
    }
    if (botLine) {
      caption = introductions[event.actor].name + ' · ' + event.subtitle;
      const clip = diceClip(event);
      if (clip) say(event.id, clip, event.at + 4000);
    }
    heading.textContent = title;
    instructions.textContent = hint;
    if (view?.announcing) {
      say(snap.show.id + segment.trackId, announcementClip(segment.companionId, segment.trackId));
    }
    subtitle.textContent = caption;
    subtitle.hidden = !caption;
    const showDice =
      self.journey === 'seated' &&
      served &&
      (!snap.show || holdingResult) &&
      !p;
    launch.hidden = !showDice;
    launch.textContent = activeDice ? '返回骰桌' : snap.dice?.result ? '查看骰局' : '摇骰子 067';
    if (!showDice && dialog.open) dialog.close();
    const diceKey = showDice
      ? JSON.stringify([
          Boolean(holdingResult),
          snap.dice,
          snap.members.map((m) => [m.memberId, m.name, m.companionId])
        ])
      : '';
    if (diceKey !== lastDice) {
      lastDice = diceKey;
      if (showDice) renderDicePanel(dice, snap, send, { resultOnly: Boolean(holdingResult) });
      else dice.replaceChildren();
    }
    if (
      showDice &&
      activeDice &&
      openedRound !== snap.dice.roundId &&
      snap.dice.players.includes(self.memberId)
    ) {
      openedRound = snap.dice.roundId;
      openDice();
    }
  }
  async function resync() {
    if (stopped) return;
    if (document.hidden) {
      companionSpeech.stop();
      return;
    }
    try {
      await client.refresh();
    } catch {}
  }
  client.start(initial);
  void resync();
  document.addEventListener('visibilitychange', resync);
  const timer = setInterval(paint, 200);
  return () => {
    stopped = true;
    root.removeEventListener('click', unlockRoomSpeech, true);
    companionSpeech.dispose();
    if (dialog.open) dialog.close();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', resync);
    document.removeEventListener('keydown', switchLight);
    background.stop();
    voice.dispose();
    client.disconnect();
    scene.dispose();
    player.dispose();
  };
}
