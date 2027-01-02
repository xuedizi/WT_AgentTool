import { mountRoomVoice } from './room-voice.js';
import { sofaStep, chatLine, presetReply } from './sofa-chat.js';
import { address, beginAdvice, guideAdvice, greetingText, companionOrder, companionReply, toastDialogue } from './guest-address.js';
import { icon } from './lounge-icons.js';
import { activeShowSegment, songCaption } from './show-phase.js';
import { createShowPlayer } from './show-player.js';
import { createMusicLevel, mountBackgroundPlayer } from '../src/background-player.js';
import { createRoomClient } from '../src/room-client.js';
import { activeToast, activeGreeting, announcementClip, nextCastBatch, arrivalMs, driveMs, hostessLines, introductions, invitedShow,
  guideSeatMs, tableService, selectablePresentation } from '../src/lounge-program.js';
import { hallViews } from './scene-frame.js';
import { mountScene } from './scene.js';
import { mountMemberList } from './member-list.js';
import { mountVoice } from './voice.js';
import { mountParty } from './party.js';
import { games } from '../src/games/catalog.js';
import { renderDicePanel } from './dice.js';
import { createCompanionSpeech, diceClip, greetingClip } from './companion-speech.js';

const errors = {
  ROOM_BUSY: '包厢正在进行其他活动。',
  TABLE_PENDING: '少爷正在上桌，请稍候。',
  NOT_PRESENTER: '请等待当前客人选完。',
  STALE_PRESENTATION: '本批介绍已经结束。',
  STALE_OFFER: '安姐的询问已更新，请重新选择。',
  NO_CANDIDATES: '佳丽都已入座了。',
  INTRO_PLAYING: '请等佳丽问好后再选人。',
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
export function mountLounge(root, guests, initial, onStatus, onLost, getTitle, entry) {
  let snap = initial,
    stopped = false,
    lastFrame = '',
    lastDice = '';
  const spoken = new Set();
  const client = createRoomClient(initial.roomId, adopt, onStatus, onLost, {
    onSignal: msg => voice.onSignal(msg),
    onChat:msg=>roomVoice.receive(msg),
    onConnection(fn) {
      voice.onConnection(fn);
      roomVoice.connection(fn);
    }
  });
  const { now, send } = client;
  const left = element(root, 'div', 'room-left');
  const right = element(root, 'div', 'room-right');
  const header = document.querySelector('header');
  const docks = [
    [left, '房间操作'],
    [right, '音乐与声音']
  ].map(([rail, label]) => {
    const toggle = document.createElement('button');
    toggle.className = 'dock-toggle';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    toggle.append(icon(rail === left ? 'room' : 'music'));
    rail.hidden = true;
    rail.id = rail.className;
    rail.setAttribute('role', 'region');
    rail.setAttribute('aria-label', label);
    toggle.type = 'button';
    toggle.setAttribute('aria-controls', rail.id);
    toggle.setAttribute('aria-expanded', 'false');
    return { rail, toggle };
  });
  const [{ toggle: roomToggle }, { toggle: musicToggle }] = docks;
  header.prepend(roomToggle);
  function showDock(selected) {
    if (selected !== right) voice.stopSoundCheck();
    scene.cancelGesture();
    for (const { rail, toggle } of docks) {
      rail.hidden = rail !== selected;
      toggle.setAttribute('aria-expanded', String(rail === selected));
    }
  }
  function closeDock() {
    if (left.hidden && right.hidden) return false;
    showDock(null);
    return true;
  }
  for (const { rail, toggle } of docks) {
    toggle.onclick = () => showDock(rail.hidden ? rail : null);
  }
  const world = element(root, 'div', 'lounge-world');
  const viewport = element(world, 'div', 'lounge-viewport');
  viewport.tabIndex = -1;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', '包厢实景，可拖动环顾');
  const tools = element(header, 'div', 'room-tools');
  const micControls = element(tools, 'div', 'mic-controls');
  const reset = element(tools, 'button', 'scene-reset');
  reset.type = 'button';
  reset.title = '回正视角';
  reset.setAttribute('aria-label', reset.title);
  reset.append(icon('recenter'));
  reset.hidden = true;
  const more = element(tools, 'button', 'room-more');
  more.type = 'button';
  more.title = '更多显示选项';
  more.setAttribute('aria-label', more.title);
  more.setAttribute('aria-expanded', 'false');
  more.append(icon('more'));
  const displayTools = element(tools, 'div', 'display-tools');
  displayTools.id = 'room-display-tools';
  more.setAttribute('aria-controls', displayTools.id);
  const views = element(displayTools, 'div', 'hall-tools');
  views.hidden = true;
  views.append(icon('view'));
  const selector = element(views, 'select');
  selector.setAttribute('aria-label', '今夜有约观景位置');
  for (const name of [...Object.keys(hallViews), '我的座位', '自动导览']) element(selector, 'option', '', name);
  selector.title = '观景位置 · ' + selector.value;
  const light = element(displayTools, 'button', 'room-light');
  light.hidden = true;
  light.type = 'button';
  light.setAttribute('aria-keyshortcuts', 'L');
  function renderLight(warm) {
    light.replaceChildren(icon(warm ? 'warmLight' : 'light'));
    light.setAttribute('aria-label', warm ? '鎏金灯光' : '蓝金灯光');
    light.setAttribute('aria-pressed', String(warm));
    light.title = warm ? '切换至蓝金灯光（L）' : '切换至鎏金灯光（L）';
  }
  renderLight(false);
  const fullscreen = header.querySelector('.room-fullscreen');
  if (fullscreen) displayTools.append(fullscreen);
  tools.append(musicToggle);
  function closeMore() {
    if (more.getAttribute('aria-expanded') !== 'true') return;
    more.setAttribute('aria-expanded', 'false');
    if (displayTools.contains(document.activeElement)) more.focus({ preventScroll: true });
  }
  more.onclick = () => {
    closeDock();
    more.setAttribute('aria-expanded', String(more.getAttribute('aria-expanded') !== 'true'));
  };
  function dismissMore(event) {
    if (!more.contains(event.target) && !displayTools.contains(event.target)) closeMore();
  }
  document.addEventListener('pointerdown', dismissMore, true);
  document.addEventListener('focusin', dismissMore);
  tools.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMore();
  });
  light.addEventListener('click', closeMore);
  fullscreen?.addEventListener('click', closeMore);
  const conversation = {mode:'preset'};
  micControls.addEventListener('click', closeDock);
  const chat = element(world, 'section', 'sofa-chat');
  chat.setAttribute('aria-label', '沙发聊天');
  chat.hidden = true;
  const chatCaption = element(chat, 'div');
  chatCaption.setAttribute('aria-live', 'polite');
  const chatNotice = element(chat, 'div', 'sofa-notice');
  const replies = element(chat, 'div', 'sofa-replies');
  const composer = element(replies, 'form', 'sofa-composer');
  const message = element(composer, 'input');
  Object.assign(message, {type:'text', maxLength:120, autocomplete:'off', spellcheck:false, enterKeyHint:'send'});
  const submit = element(composer, 'button', '', '发送');
  submit.type = 'submit';
  submit.disabled = true;
  function draft() {
    if (chat.hidden) return;
    const step = sofaStep(snap, now(), conversation);
    if (!step?.speaker || step.phase === 'voice') return;
    conversation.id = step.id;
    conversation.editing = (message.value || document.activeElement === message) ? step : null;
    submit.disabled = !message.value.trim();
  }
  message.onfocus = message.oninput = message.onblur = draft;
  message.onkeydown = event => {
    if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) event.preventDefault();
  };
  composer.onsubmit = event => {
    event.preventDefault();
    if (stopped || chat.hidden || document.hidden || dialogs.some(modal => modal.open)) return;
    const time = now();
    const step = sofaStep(snap, time, conversation);
    const reply = presetReply(step, message.value, time);
    if (!reply || step.id !== composer.dataset.round) return;
    companionSpeech.stop();
    message.value = '';
    submit.disabled = true;
    Object.assign(conversation, {id:step.id, editing:null, reply});
    paint();
  };
  const offer = element(world, 'section', 'sofa-chat cast-offer');
  offer.setAttribute('aria-label', '安姐问候');
  offer.hidden = true;
  const question = element(offer, 'div');
  question.setAttribute('aria-live', 'polite');
  const countdown = element(offer,'small','cast-countdown');
  const answers = element(offer, 'div', 'sofa-replies');
  const bring = element(answers, 'button', '', '现在带进来');
  const later = element(answers, 'button', '', '等会儿再带');
  const dismiss = element(answers,'button','','先不用了');
  bring.type = later.type = dismiss.type = 'button';
  bring.onclick = () => answerOffer('start',snap.self.castOffer);
  later.onclick = () => answerOffer('defer',snap.self.castOffer);
  dismiss.onclick = () => answerOffer('dismiss',snap.self.castOffer);
  function askHostess() {
    closeDock();
    roomVoice.choose('hostess');
  }
  const consult=element(answers,'button','','找安姐聊聊');
  consult.type='button';
  consult.onclick=askHostess;
  const advice = element(world, 'section', 'sofa-chat cast-advice');
  advice.setAttribute('aria-label', '安姐推荐');
  advice.hidden = true;
  const adviceText = element(advice, 'div');
  adviceText.setAttribute('aria-live', 'polite');
  const options = element(advice, 'div', 'sofa-replies');
  // Keep the current reply controls clear of the drawers.
  const controlsSize = new ResizeObserver(() => {
    if (!more.offsetWidth) closeMore();
    const replyHeight = Math.max(chat.offsetHeight, offer.offsetHeight, advice.offsetHeight);
    root.style.setProperty('--reply-height', replyHeight + 'px');
  });
  for (const control of [chat, offer, advice, more]) controlsSize.observe(control);
  const subtitle = element(world, 'div', 'scene-subtitle');
  subtitle.setAttribute('aria-live', 'polite');
  const preparationNote = element(world, 'div', 'cast-note');
  preparationNote.hidden = true;
  const panel = element(left, 'section', 'lounge-controls');
  const intro = element(panel, 'div', 'room-intro');
  const phase = element(intro, 'div', 'room-phase');
  const heading = element(phase, 'h2'),
    instructions = element(intro, 'p', 'instruction');
  phase.append(guests.querySelector('.connection'));
  instructions.setAttribute('role', 'status');
  const progress = element(panel, 'progress', 'cast-progress');
  progress.setAttribute('aria-label', '本批佳丽准备进度');
  progress.hidden = true;
  const actions = element(panel, 'div', 'lounge-actions');
  const launch = element(panel, 'button', 'primary game-launch');
  launch.append(icon('games'));
  const launchLabel = element(launch, 'span', '', '娱乐中心');
  launch.type = 'button';
  launch.setAttribute('aria-haspopup', 'dialog');
  launch.hidden = true;
  const dialog = element(root, 'dialog', 'dice-dialog');
  dialog.setAttribute('aria-label', '摇骰子 067');
  const close = element(dialog, 'button', 'dice-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', '收起骰桌');
  const dice = element(dialog, 'div', 'dice-panel');
  const back = element(dialog, 'button', 'dice-back', '‹ 全部游戏');
  back.type = 'button';
  const openDice = () => showDialog(dialog);
  const party = mountParty(root, send, openDice, showDialog, getTitle);
  const dialogs = [dialog, party.dialog];
  function showDialog(target) {
    if (target.open) return;
    closeMore();
    showDock(null);
    for (const other of dialogs) if (other.open) other.close();
    target.prepend(micControls);
    target.showModal();
  }
  back.onclick = party.open;
  close.onclick = () => dialog.close();
  for (const modal of dialogs) {
    modal.addEventListener('click', (event) => {
      if (event.target !== modal) return;
      const rect = modal.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) modal.close();
    });
    modal.addEventListener('close', () => {
      if (stopped || dialogs.some(d => d.open)) return;
      tools.prepend(micControls);
      roomToggle.focus({ preventScroll: true });
    });
  }
  let openedRound;
  const feedback = element(panel, 'p', 'operation-feedback');
  feedback.setAttribute('role', 'alert');
  left.append(guests);
  const musicPanel = element(right, 'section', 'lounge-sound');
  const companionSpeech = createCompanionSpeech();
  const background = mountBackgroundPlayer(musicPanel, send, now, true, companionSpeech.unlock);
  // Even a stalled renderer must not keep audio disabled indefinitely.
  const musicDeadline = setTimeout(background.resume, 30000);
  musicPanel.querySelector('summary').append(icon('info'));
  for (const button of musicPanel.querySelectorAll('[data-prev], [data-next]')) button.prepend(icon('skip'));
  const sound = element(right, 'details', 'lounge-sound');
  element(sound, 'summary', '', '声音设置').prepend(icon('mix'));
  for (const rail of [left, right]) {
    rail.addEventListener('toggle', ({ target }) => {
      if (!target.open) return;
      const section = target.getBoundingClientRect();
      const bounds = rail.getBoundingClientRect();
      if (section.bottom > bounds.bottom) rail.scrollTop += section.top - bounds.top;
    }, true);
  }
  const voice = mountVoice(sound, snap.roomId, snap.self.memberId, {
    onSpeaking: (id, active) => roster.setSpeaking(id, active),
    onVolumeLimited: () => roster.limitVolume()
  });
  const roster = mountMemberList(guests, voice);
  const memberSettings = element(sound, 'button', 'member-settings', '成员音量');
  memberSettings.type = 'button';
  memberSettings.onclick = () => {
    showDock(left);
    roster.open();
  };
  const audio = new Audio();
  audio.preload = 'auto';
  const present = key => scene.characterState(key) !== 'loading';
  const player = createShowPlayer(audio, {
    now, reportReady: data => send('show.audioReady', data), performerReady: present
  });
  const showLevel = createMusicLevel(audio, .55, companionSpeech.unlock, player.setMuted);
  let speechVolume = 0.8, unlocked = false;
  const roomVoice = mountRoomVoice(micControls,{
    voice,entry,now,volume:()=>speechVolume,speech:companionSpeech
  });
  function slider(label, value, change) {
    const field = element(sound, 'label', 'mix-control', label),
      input = element(field, 'input');
    Object.assign(input, { type: 'range', min: '0', max: '1', step: '.05', value });
    input.oninput = () => change(Number(input.value));
    return input;
  }
  slider('演出音量', .55, showLevel.setVolume);
  slider('角色音量', speechVolume, (v) => {
    speechVolume = v;
    companionSpeech.setVolume(v);
    roomVoice.setVolume(v);
  });
  const soundButton = element(world, 'button', 'primary show-retry', '播放演出声音');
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
  header.addEventListener('click', unlockRoomSpeech, { capture: true, once: true });
  soundButton.onclick = unlock;
  const scene = mountScene(viewport, {
    now,
    resolveShowSegment: player.phaseAt,
    onClink: id => {
      if (!roomVoice.busy) companionSpeech.clink(id);
    },
    conversation,
    onInitialAssets() {
      clearTimeout(musicDeadline);
      background.resume();
    },
    onHallChange(inHall, viewable) {
      light.hidden = !inHall;
      if ((!inHall || !viewable) && document.activeElement === selector) viewport.focus({ preventScroll: true });
      views.hidden = !inHall || !viewable;
    },
    onViewChange(manual) {
      if (!manual && document.activeElement === reset) viewport.focus({ preventScroll: true });
      reset.hidden = !manual;
    },
    onSceneTap: closeDock,
    onCompanionTap(batchId, id) {
      unlock();
      void chooseCompanion(batchId, id);
    }
  });
  document.addEventListener('fullscreenchange', closeDock);
  selector.onchange = () => {
    selector.title = '观景位置 · ' + selector.value;
    scene.setHallView(selector.value);
    closeMore();
  };
  light.onclick = () => {
    const warm = light.getAttribute('aria-pressed') !== 'true';
    renderLight(warm);
    scene.setWarmLight(warm);
  };
  function roomShortcut(event) {
    if (dialogs.some(d => d.open) || event.repeat || event.isComposing || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      const active = docks.find(({ rail }) => !rail.hidden);
      if (active) {
        showDock(null);
        active.toggle.focus({ preventScroll: true });
      }
      return;
    }
    if (light.hidden || event.altKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== 'l' ||
        event.target.isContentEditable || (event.target !== selector && event.target.closest?.('input, textarea, select'))) return;
    light.click();
  }
  document.addEventListener('keydown', roomShortcut);
  reset.onclick = () => scene.resetView();
  let confirming, confirmationFailed;
  let inviting, inviteError, preference, answeredAt;
  async function chooseCompanion(presentationId, companionId) {
    const batch = selectablePresentation(snap, now());
    if (inviting || !batch || batch.id !== presentationId || !batch.candidates.includes(companionId)) return;
    inviting = companionId;
    finishAdvice();
    inviteError = '';
    feedback.textContent = '';
    paint();
    try {
      await send('companion.choose', { presentationId, companionId });
    } catch (e) {
      if (snap.presentation?.id === presentationId) inviteError = errors[e.code] || '邀请未完成，请重试。';
    } finally {
      if (!stopped && snap.presentation?.id === presentationId) {
        inviting = null;
        paint();
      }
    }
  }
  function adopt(next) {
    const prior = snap.preparation;
    if (next.toast && next.toast.id !== snap.toast?.id && !left.hidden &&
        (!next.self.welcome || next.toast.turns[0]?.activity))
      showDock(null);
    if (snap.presentation && snap.presentation.id !== next.presentation?.id) {
      companionSpeech.stop();
      inviting = inviteError = preference = answeredAt = null;
      // Keep the last mark only through the short departure shot.
      if (conversation.advice) conversation.advice.leaveAt = now() + 3000;
    }
    if (prior && prior.id !== next.preparation?.id) {
      confirming = confirmationFailed = null;
      if (next.presentation?.id === prior.id) {
        if (!left.hidden) showDock(null);
      } else if (prior.ownerId === next.self.memberId && now() >= prior.expiresAt) {
        feedback.textContent = '准备超时，请重新邀请。';
      }
    }
    const show = invitedShow(next.show, next.members);
    snap = show === next.show ? next : { ...next, show };
    scene.update(snap);
    voice.update(next);
    roster.update(next);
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
  let departing = false, retryDepartureAt = 0;
  async function depart(time) {
    if (departing || time < retryDepartureAt) return;
    departing = true;
    try {
      await send('journey.advance', { from: 'taxi', waitForGuide: true });
    } catch {
      // A lost acknowledgement may mean the car has already left.
      if (!stopped && snap.self.journey === 'taxi') {
        retryDepartureAt = now() + 2000;
        void client.refresh().catch(() => {});
      }
    } finally {
      departing = false;
    }
  }
  function say(id, clip, endsAt, spokenText = getTitle()) {
    if (!id || spoken.has(id) || !unlocked || !speechVolume || document.hidden) return;
    spoken.add(id);
    if (spoken.size > 128) spoken.delete(spoken.values().next().value);
    if (roomVoice.busy || (voice.speaking && (id.startsWith('offer/') || id.includes('/chat/')))) return;
    return companionSpeech.play(clip, () => (endsAt - now()) / 1000, spokenText);
  }
  async function confirmCast(batch) {
    if (confirming === batch.id || snap.preparation?.id !== batch.id) return;
    confirming = batch.id;
    confirmationFailed = null;
    try {
      await send('presentation.ready', { presentationId: batch.id });
    } catch {
      if (snap.preparation?.id !== batch.id) return;
      confirming = null;
      confirmationFailed = batch.id;
      void client.refresh().catch(() => {});
    }
  }
  function prepareCast(batch) {
    const total = batch.candidates.length;
    const states = batch.candidates.map(key => scene.characterState(key));
    const ready = states.filter(status => status === 'ready').length;
    const failed = batch.candidates.filter((key, i) => states[i] === 'failed');
    const guide = scene.characterState('hostess');
    if (guide === 'failed') failed.unshift('hostess');
    const unavailable = guide === 'unavailable' || states.includes('unavailable');
    if (ready === total && guide === 'ready' && batch.needsReady && !document.hidden && !confirmationFailed)
      void confirmCast(batch);
    return { ready, total, guide, failed, unavailable, sceneFailed: viewport.dataset.scene === 'failed' };
  }
  let reportingGuide = false, nextGuideReport = 0;
  async function reportGuide(journeyAt, time) {
    if (reportingGuide || time < nextGuideReport) return;
    reportingGuide = true;
    nextGuideReport = time + 2000;
    try {
      await send('journey.guideReady', { journeyAt });
    } catch {
      if (!stopped && snap.self.guide) void client.refresh().catch(() => {});
    } finally {
      reportingGuide = false;
    }
  }
  function selectChat(id, mode, paused = false) {
    companionSpeech.stop();
    Object.assign(conversation, {mode, id, restart:now(), paused, live:null, editing:null, reply:null});
    paint();
  }
  function showConversation(step, salutation, time) {
    if (!step?.speaker && snap.self.welcome && (snap.preparation || snap.presentation ||
        (snap.toast && !snap.toast.turns[0]?.activity))) {
      chat.hidden = true;
      return;
    }
    if (!step?.speaker || step.phase === 'voice' || composer.dataset.round !== step.id) {
      message.value = '';
      submit.disabled = true;
      if (conversation.reply && !step?.speaker) conversation.paused = true;
      conversation.editing = null;
      conversation.reply = null;
    }
    if (!step?.speaker) {
      chat.hidden = true;
      chatCaption.textContent = '';
      return;
    }
    const {caption,text}=chatLine(step,salutation,time);
    chat.hidden=false;
    if (chatCaption.textContent!==caption) chatCaption.textContent=caption;
    chatNotice.hidden=true;
    const key=[step.id,roomVoice.available].join('/');
    if (replies.dataset.turn!==key) {
      replies.dataset.turn=key;
      replies.replaceChildren();
      composer.dataset.round=step.id;
      message.placeholder='想说点什么…';
      message.setAttribute('aria-label','回复'+introductions[step.speaker].name);
      replies.append(composer);
      if (roomVoice.available) {
        const talk=element(replies,'button','','私聊'+introductions[step.speaker].name);
        talk.onclick=()=>roomVoice.choose(step.speaker);
      }
      const pause=element(replies,'button','','先歇会儿');
      pause.onclick=()=>selectChat(step.id,'preset',true);
    }
    if (text && present(step.speaker))
      say(step.id + '/chat/' + step.start + '/' + step.phase, null, step.start + 5600, text);
  }
  function finishAdvice() {
    const cue = conversation.advice;
    if (cue && now() < cue.until) {
      cue.until = now();
      cue.id = null;
    }
  }
  let answering = false, offerError = '', heardOfferAt;
  async function answerOffer(choice, current) {
    if (answering || (choice !== 'start' && !current)) return;
    answering = true;
    offerError = feedback.textContent = '';
    unlock();
    companionSpeech.stop();
    paint();
    try {
      await send('presentation.'+choice, {offerAt:current?.startsAt,
        ...(choice==='start' && {waitForModels:true,queue:true})});
    } catch (error) {
      offerError = feedback.textContent = errors[error.code] || '操作未完成，请重试。';
      void client.refresh().catch(() => {});
    } finally {
      answering = false;
      paint();
    }
  }
  function hasNextGroup(batch) {
    const taken = new Set(snap.members.map(member=>member.companionId));
    return nextCastBatch(taken, batch.candidates).length > 0;
  }
  async function nextGroup(batch) {
    if (inviting || snap.presentation?.id !== batch.id) return;
    inviting = 'next';
    finishAdvice();
    paint();
    try {
      await send('presentation.next',{presentationId:batch.id});
    } catch (e) {
      if (snap.presentation?.id === batch.id) inviteError = errors[e.code] || '换批未完成，请重试。';
    } finally {
      if (!stopped && snap.presentation?.id === batch.id) {
        inviting = null;
        paint();
      }
    }
  }
  function askGuide(batch, salutation) {
    const {options: topics, id, text} = guideAdvice(batch.candidates, preference, salutation);
    const key = batch.id + '/' + (answeredAt ?? batch.readyAt) + '/' + salutation;
    if (advice.dataset.turn !== key) {
      advice.dataset.turn = key;
      adviceText.textContent = '身旁的安姐 · ' + text;
      options.replaceChildren();
      const reply = (label, answer) => {
        const button = element(options, 'button', '', label);
        button.type = 'button';
        button.onclick = () => {
          if (inviting || selectablePresentation(snap, now())?.id !== batch.id) return;
          unlock();
          companionSpeech.stop();
          if (answer === false) finishAdvice();
          preference = answer;
          answeredAt = now();
          paint();
        };
      };
      if (id) {
        const invite = element(options, 'button', '', '请' + introductions[id].name + '入座');
        invite.type = 'button';
        invite.onclick = () => chooseCompanion(batch.id, id);
        reply('换个偏好', null);
      } else {
        for (const topic of topics) reply(topic, topic);
        reply('自己选', false);
        if (hasNextGroup(batch)) {
          const next=element(options,'button','','换一批');
          next.type='button';
          next.onclick=()=>nextGroup(batch);
        }
      }
      const start = answeredAt ?? batch.readyAt + guideSeatMs;
      const cue = beginAdvice(batch, conversation.advice, id, start);
      conversation.advice = cue;
      const speech = say(key + '/advice', null, cue.until, text);
      // Silent devices still need time to read. A cancelled line cannot move a newer shot.
      if (id) Promise.resolve(speech).then(() => {
        if (conversation.advice !== cue || !cue.id) return;
        cue.until = Math.min(cue.until, Math.max(start + 3000, now() + 180));
      });
    }
  }
  function paint() {
    if (stopped) return;
    const time = now(),
      salutation = getTitle(),
      self = snap.self,
      toast = snap.toast && time < snap.toast.endsAt ? snap.toast : null,
      turn = activeToast(toast, time),
      toasting = turn && time >= (turn.meetAt ?? turn.greetingAt ?? turn.startsAt) && time < (turn.leaveAt ?? turn.endsAt),
      pending = snap.preparation,
      cast = pending && self.journey === 'seated' ? prepareCast(pending) : null,
      p = snap.presentation,
      requester = p && snap.members.find(member => member.memberId === p.ownerId),
      castTitle = requester?.name?.endsWith('总') ? requester.name : '',
      greeting = activeGreeting(p, time),
      introducing = castTitle && time >= p?.greeting?.startsAt - 3600 && time < p.greeting.startsAt,
      segment = activeShowSegment(snap.show, time),
      line = p?.lines.find((l) => time >= l.startsAt && time < l.endsAt),
      welcoming = tableService(snap.table, time)?.greeting && scene.characterState('waiter') === 'ready',
      served = snap.table && time >= snap.table.endsAt,
      holdingResult = snap.show && time < snap.show.startsAt,
      choosing = selectablePresentation(snap, time),
      advising = choosing && time >= choosing.readyAt + guideSeatMs && preference !== false && !inviting && !inviteError,
      expired = p && time >= p.expiresAt,
      justInvited = self.companionId && time < self.chosenAt + 3000 && !turn && !pending && !p && !snap.show,
      activeDice = ['rolling', 'bidding'].includes(snap.dice?.phase);
    if (conversation.advice && (pending || (p && conversation.advice.batchId !== p.id) ||
        (!p && time > conversation.advice.leaveAt))) delete conversation.advice;
    if (self.journey === 'taxi' && !segment && !document.hidden && scene.canDepart())
      void depart(time);
    const guideWaiting = self.guide && (self.guide.skipped || time >= self.journeyAt + driveMs);
    const guidePresent = present('hostess');
    const venuePending = scene.venuePending();
    if (self.guide && guidePresent && !venuePending && !document.hidden) void reportGuide(self.journeyAt, time);
    const game = snap.party?.round;
    const playing = Boolean(game?.deadline);
    const partyResult = holdingResult && game && game.since >= (snap.dice?.endedAt ?? 0);
    const response = game && time < game.since + 5000 && !activeDice && !toast && !segment && !p && !pending &&
      self.journey === 'seated' && companionReply(game, salutation);
    const order = game?.phase === 'task' && time < game.since + 5000 &&
      companionOrder(game, self.memberId, salutation);
    const available = Boolean(self.journey === 'seated' && served && !toast && !p && !pending && (!snap.show || holdingResult));
    const companions = new Set(snap.members.filter(m => m.journey === 'seated' && m.companionId).map(m => m.companionId));
    const preparingShow = available && companions.size > 0 && !activeDice && !playing &&
      (!guidePresent || [...companions].some(id => !present(id)));
    const directDice = activeDice || Boolean(holdingResult && !partyResult);
    party.update(snap, available && !directDice, Boolean(partyResult), time);
    const event = snap.dice?.event;
    const botLine =
      snap.dice?.bots?.includes(event?.actor) &&
      event?.subtitle &&
      time - event.at < 4000 &&
      self.journey === 'seated' &&
      !toast && !p && !pending &&
      !segment;
    roomVoice.update(snap);
    const duckMusic = roomVoice.duckMusic;
    showLevel.duck(duckMusic);
    background.update(self.journey === 'seated' ? snap.background : null, Boolean(snap.show), duckMusic);
    player.update(snap.show?.id, segment, time);
    soundButton.hidden = !player.error;
    soundButton.textContent = player.error === 'permission' ? '播放演出声音' : '重试加载歌曲';
    const view = player.phaseAt(segment, time);
    const performer = introductions[segment?.companionId]?.name;
    const announcing = !snap.show?.partnerId && !snap.show?.solo && view?.announcing && guidePresent && present(segment.companionId) &&
      (!view.hasConsole || time < segment.kioskAt);
    const songLine = segment && !present(segment.companionId) ? '正在准备' + performer + '的演出…'
      : announcing ? '安姐 · ' + address(salutation, segment.announcement) : songCaption(view, performer);
    const free = !dialogs.some(modal => modal.open) && !document.hidden;
    const canCall = free && roomVoice.available && self.journey==='seated';
    const sofa = free && !roomVoice.busy && sofaStep(snap,time,conversation);
    const request = self.castOffer;
    const deferred = request?.reminder && time < request.startsAt;
    const visit = free && available && !snap.show && !activeDice && !playing && !self.companionId &&
      time >= request?.startsAt && !(time >= request.expiresAt) && sofa?.phase !== 'exit' &&
      !(time < snap.dice?.endedAt + 5000 || time < game?.since + 5000);
    if (!visit) {
      delete conversation.castVisit;
      offerError = '';
    } else if (conversation.castVisit?.offerAt !== request.startsAt) {
      // The entry click may have been the only gesture before automatic seating.
      if (!unlocked && navigator.userActivation?.hasBeenActive) unlockRoomSpeech();
      conversation.castVisit = {offerAt:request.startsAt, start:request.startsAt};
    }
    const asking = visit && time >= conversation.castVisit.start + guideSeatMs;
    if (asking) {
      const seconds = Math.ceil((request.expiresAt-time)/1000);
      const label = Number.isFinite(seconds) ? seconds+' 秒后收起，稍后可在房间操作中邀请' : '';
      if (countdown.textContent !== label) countdown.textContent = label;
    }
    const speaker = sofa?.speaker || turn?.speaker || line?.companionId || (botLine && event.actor);
    const canSpeak = !speaker || present(speaker);
    const frame = JSON.stringify([
      sofa?.status, sofa?.text, sofa?.sound, roomVoice.available, sofa?.phase, sofa?.start, sofa?.phase === 'reply' && time >= sofa.start + 900,
      snap.revision, salutation, toast?.id, turn?.startsAt, toasting, roomVoice.busy, Boolean(response), Boolean(order), cast, confirming, confirmationFailed,
      self.journey, guideWaiting, guidePresent, guideWaiting && venuePending, canSpeak, preparingShow,
      Boolean(served), welcoming, deferred, asking, answering, offerError, canCall,
      Boolean(choosing), Boolean(advising), answeredAt, Boolean(expired), Boolean(justInvited), inviting, inviteError, choosing && viewport.dataset.scene,
      Boolean(introducing), greeting?.startsAt,
      Boolean(holdingResult),
      botLine ? event.id : null,
      line?.companionId,
      segment?.trackId,
      songLine
    ]);
    if (frame === lastFrame) return;
    lastFrame = frame;
    actions.replaceChildren();
    offer.hidden = !asking;
    consult.hidden = !canCall;
    bring.disabled = later.disabled = dismiss.disabled = answering;
    if (asking) {
      later.hidden = !!request.reminder;
      const text = address(salutation, request.friend ? '有朋友入座了，现在要带佳丽进来吗？' : request.reminder
        ? '歇得怎么样？现在把佳丽们带进来，好吗？'
        : '晚上好！我现在带佳丽们进来给您选，还是等会儿再带？');
      const line = offerError || '安姐 · ' + text;
      if (question.textContent !== line) question.textContent = line;
      if (!answering && !offerError && heardOfferAt !== request.startsAt) {
        heardOfferAt = request.startsAt;
        say('offer/' + request.startsAt, null, conversation.castVisit.start + guideSeatMs + 8500, text);
      }
    }
    progress.hidden = !cast;
    preparationNote.hidden = !cast;
    advice.hidden = !advising;
    if (advising) askGuide(choosing, salutation);
    else if (advice.dataset.turn) {
      delete advice.dataset.turn;
      adviceText.textContent = '';
      options.replaceChildren();
    }
    let title = '',
      hint = '',
      caption = '';
    if (segment && self.journey !== 'seated') {
      title = introductions[segment.companionId].name + ' · ' + segment.title;
      hint = '演出结束后入场';
      caption = songLine;
    } else if (self.journey === 'taxi') {
      title = '出租车到了';
      hint = '造型就绪后自动出发';
    } else if (guideWaiting) {
      title = '已到今夜有约';
      hint = venuePending ? '正在加载包厢…' : '正在等安姐迎宾…';
      preparationNote.hidden = false;
      preparationNote.textContent = (venuePending ? '正在加载包厢' : '正在等安姐迎宾') + ' · 可打开「房间操作」直接入座';
      action('直接入座', () => send('journey.skip', { from: 'driving', to: 'seated' }), true);
    } else if (self.journey === 'driving') {
      title = '前往今夜有约';
      action('跳过行车', () => send('journey.skip', { from: 'driving' }), true);
    } else if (self.journey === 'arrival') {
      title = '安姐带你入座';
      if (guidePresent) {
        caption = '安姐 · ' + address(salutation, hostessLines['hostess-welcome']);
        say('arrival', 'hostess-welcome', self.journeyAt + arrivalMs);
      }
      action('直接入座', () => send('journey.skip', { from: 'arrival' }), true);
    } else if (!served) {
      title = '欢迎入座';
      if (welcoming) caption = '少爷 · 老板，晚上好！';
    } else if (toast) {
      title = '准备敬酒';
      if (turn?.activity) {
        const role = introductions[turn.speaker];
        const recipient = snap.members.find(m => m.memberId === turn.memberId);
        const mine = turn.memberId === self.memberId;
        const target = mine ? '您' : recipient.slot + ' 号座的客人';
        title = role.name + '向' + target + (turn.activity === '自我介绍' ? '介绍自己' : turn.activity);
        hint = time < turn.meetAt ? role.name + '正在走来' : time >= turn.leaveAt ? role.name + '正在回原座' : '';
        if (toasting) {
          // The private model has already responded. Do not replay the
          // opening greeting or broadcast its nickname to the whole room.
          if (turn.activity === '敬酒') caption = role.name + '与' + target + '碰杯';
          else {
            const intro = turn.activity === '自我介绍';
            caption = role.name + ' · ' + (intro ? role.text : '老板好！');
            if (canSpeak && intro && role.localSpeech) say(toast.id,null,turn.leaveAt,role.text);
            else if (canSpeak) say(toast.id, intro ? 'intro-'+turn.speaker : greetingClip(1),turn.leaveAt,'');
          }
        }
      } else if (self.welcome) {
        title = '安姐正在招待新朋友';
      } else if (turn) {
        const line = toastDialogue(turn, snap, salutation);
        title = line.heading;
        hint = '敬酒 ' + (toast.turns.indexOf(turn) + 1) + ' / ' + toast.turns.length;
        if (toasting && !sofa?.active) {
          caption = line.caption;
          if (canSpeak) say(toast.id + '/' + turn.speaker + '/' + turn.memberId, null, turn.endsAt, line.text);
        }
      }
    } else if (holdingResult) {
      title = '本局已结束';
      hint = '结算后开始轮舞';
    } else if (snap.show) {
      const partner = snap.show.partnerId && snap.members.find(m=>m.memberId===snap.show.partnerId);
      const lead = introductions[snap.show.segments[0].companionId].name;
      if (partner) {
        const guest = partner.memberId === self.memberId ? '您' : partner.slot + ' 号座的客人';
        title = lead + ' · 双人舞';
        hint = '舞伴 · ' + guest;
        caption = view?.phase === 'dance' ? lead + '与' + guest + ' · 《' + segment.title + '》' : songLine;
      } else {
        title = segment ? introductions[segment.companionId].name + ' · ' + segment.title : '安姐准备报幕';
        hint = snap.show.solo ? '独舞 · ' + lead :
          '轮舞 · ' + snap.show.segments.map(s => introductions[s.companionId].name).join('、');
        caption = segment ? songLine : snap.show.solo ? '' : '安姐 · ' + address(salutation, hostessLines['hostess-show-start']);
        if (!segment && !snap.show.solo && time < snap.show.endsAt) say(snap.show.id + '-start', 'hostess-show-start', snap.show.endsAt);
      }
    } else if (cast) {
      const owner = pending.ownerId === self.memberId;
      const { ready, total, guide, failed, unavailable, sceneFailed } = cast;
      const count = ready + '/' + total;
      const waitingGuide = ready === total && guide === 'loading';
      title = '安姐正在叫人';
      hint = waitingGuide ? '佳丽已就绪，正在等安姐带队…' : '本批佳丽已就绪 ' + count + ' 人';
      progress.max = total;
      progress.value = ready;
      if (confirmationFailed) {
        hint = '就绪消息未送达，请重试。';
        action('重新确认', () => confirmCast(pending));
      } else if (!pending.needsReady || confirming) {
        hint = pending.ownerReady ? '正在等其他客人准备好…' : owner ? '准备入场…' : '正在等发起人准备好…';
      } else if (unavailable || failed.length) {
        const names = failed.map(key => key === 'hostess' ? '安姐' : introductions[key].name);
        hint = sceneFailed ? '请重试 3D，也可继续听介绍。'
          : unavailable ? '人物资源不完整，请刷新页面重试。' : names.join('、') + '加载失败。';
        if (failed.length)
          action('重新加载', () => Promise.all(failed.map(key => scene.retryCharacter(key))));
        if (owner)
          action(sceneFailed ? '继续听介绍' : '使用替身继续', () => confirmCast(pending), true);
      }
      preparationNote.textContent = confirmationFailed || unavailable || failed.length
        ? '准备遇到问题，请查看「房间操作」' : waitingGuide ? '正在等安姐带队…' : '佳丽准备入场 · ' + count;
      if (owner) action('取消邀请', () => send('presentation.cancel', { presentationId: pending.id }), true);
    } else if (expired) {
      title = '本批介绍已经结束';
    } else if (p) {
      if (time < p.greeting?.startsAt) companionSpeech.prepareGreeting(p.candidates.length);
      title = time >= p.readyAt ? (requester ? requester.slot + ' 号座正在选择佳丽' : '等待客人选择')
        : greeting ? greetingText(castTitle, greeting.text)
        : line || time >= p.greeting?.endsAt ? '佳丽自我介绍' : '安姐带队入场';
      if (introducing && guidePresent) {
        const text = address(castTitle, '我来给您介绍一下。');
        caption = '安姐 · ' + text;
        say(p.id + '/hostess', null, p.greeting.startsAt, text);
      } else if (greeting) {
        const count = p.candidates.length;
        const who = count === 1 ? introductions[p.candidates[0]].name : '佳丽齐声';
        // Keep the requester’s title in the heading. The shared chorus matches the recorded words.
        caption = who + ' · ' + greeting.text;
        say(p.id + '/greeting', greetingClip(count), greeting.endsAt, '');
      } else if (line) {
        caption = introductions[line.companionId].name + ' · ' + address(castTitle, line.text);
        if (canSpeak && introductions[line.companionId].localSpeech)
          say(p.id + line.companionId, null, line.endsAt, address(castTitle,line.text));
        else if (canSpeak) say(p.id + line.companionId, 'intro-' + line.companionId, line.endsAt, castTitle);
      }
      if (p.ownerId===self.memberId && hasNextGroup(p))
        action('换一批佳丽',()=>nextGroup(p),true).disabled=Boolean(inviting);
      if (!choosing && time >= p.readyAt) caption = title;
      if (choosing) {
        if (time >= p.readyAt) title = '请选择陪坐佳丽';
        hint = viewport.dataset.scene === 'ready' ? '轻点佳丽，邀请她入座' : '在「房间操作」中选择佳丽入座';
        if (inviting==='next') hint='正在换一批佳丽…';
        else if (inviting) hint = '正在邀请' + introductions[inviting].name + '入座…';
        else if (inviteError) hint = inviteError;
        preparationNote.hidden = Boolean(advising);
        preparationNote.textContent = hint;
        for (const id of p.candidates) {
          const invite = action(
            '邀请' + introductions[id].name + '入座',
            () => chooseCompanion(p.id, id),
            true
          );
          invite.disabled = Boolean(inviting);
          invite.classList.add('companion-invite');
          if (!scene.usesStandin(id)) {
            const preview = document.createElement('img');
            preview.src = '/assets/portraits/' + id + '.png';
            preview.alt = '';
            invite.prepend(preview);
          }
        }
      }
    } else {
      title = self.companionId ? introductions[self.companionId].name + '陪你入座' : '已入座';
      const canInvite = !self.companionId && companions.size < Object.keys(introductions).length;
      if (asking) {
        title = '安姐来问候';
      } else if (canInvite && deferred) {
        hint = '安姐稍后再来';
      }
      // An upcoming first visit already offers the same action in the scene.
      if (canInvite && (!request || deferred) && !activeDice && !playing) {
        const call = action('邀请佳丽', () => answerOffer('start'), true);
        call.disabled = answering;
        call.prepend(icon('bell'));
      }
      if (activeDice)
        hint =
          snap.dice.phase === 'rolling'
            ? '本局正在摇盅。'
            : snap.dice.turn === self.memberId
              ? '轮到你叫骰'
              : '等待叫骰';
      if (companions.size) {
        if (snap.showQueued) hint = '本局结束后轮舞';
        else {
          const request = action(preparingShow ? '正在准备轮舞…' : '请安姐安排跳舞', () => send('show.request'), true);
          request.disabled = preparingShow;
          request.prepend(icon('stage'));
        }
      }
    }
    const batch = pending || p;
    if (self.castQueue) {
      const {id,position} = self.castQueue;
      hint = '安姐正在为其他客人介绍，您排在第 ' + position + ' 位';
      if (!caption && !pending) caption = hint + '，可在房间操作中取消';
      action('取消排队',()=>send('presentation.unqueue',{id}),true);
    } else if (batch && self.journey==='seated' && !self.companionId && batch.ownerId!==self.memberId) {
      action('排队邀请佳丽',()=>send('presentation.start',{queue:true,waitForModels:true,presentationId:batch.id}),true);
    } else if (available && !self.companionId && companions.size === Object.keys(introductions).length && !activeDice && !playing) {
      hint = '佳丽都已入座，有空位后可以再邀请。';
    }
    if (sofa?.phase === 'exit') {
      title = '安姐起身离席';
    } else if (sofa?.phase === 'idle') {
      action('和' + introductions[self.companionId].name + '聊聊', () => {
        selectChat(sofa.id, conversation.mode);
      }, true);
    } else if (sofa?.speaker) {
      title = introductions[sofa.speaker].name + '陪您聊天';
    }
    if (canCall) {
      const button=action('呼叫安姐',askHostess,true);
      button.prepend(icon('bell'));
    }
    showConversation(sofa, salutation, time);
    if (botLine) {
      caption = introductions[event.actor].name + ' · ' + address(salutation, event.subtitle);
      const clip = diceClip(event);
      if (clip && canSpeak) say(event.id, clip, event.at + 4000);
      else if (canSpeak && event.type==='bid') say(event.id,null,event.at+4000,address(salutation,event.subtitle));
    }
    if (order) {
      caption = order;
      say(game.roundId + '-order-' + game.revision, null, game.since + 5000, address(salutation, game.task.text));
    } else if (response) {
      caption = response;
      say(game.roundId + '-reply', null, game.since + 5000, address(salutation, game.message));
    }
    if (heading.textContent !== title) heading.textContent = title;
    if (instructions.textContent !== hint) instructions.textContent = hint;
    if (announcing) {
      if (introductions[segment.companionId].localSpeech)
        say(snap.show.id + segment.trackId,null,segment.danceAt,address(salutation,segment.announcement));
      else say(snap.show.id + segment.trackId, announcementClip(segment.companionId, segment.trackId), segment.danceAt);
    }
    if ((!caption && !sofa?.speaker && !advising && !asking) || view?.skipped || view?.phase === 'dance') companionSpeech.stop();
    if (justInvited && !caption) caption = '已邀请' + introductions[self.companionId].name + '入座';
    subtitle.textContent = caption;
    subtitle.hidden = !caption;
    const showDice = available && !playing && !partyResult;
    launch.hidden = !available;
    launchLabel.textContent = activeDice ? '返回骰桌' : directDice ? '查看骰局'
      : playing ? '返回 · ' + games[game.kind].title : '娱乐中心';
    launch.onclick = directDice ? openDice : party.open;
    back.hidden = directDice;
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
      roomVoice.suspend();
      companionSpeech.stop();
      return;
    }
    try {
      await client.refresh();
    } catch {}
  }
  const endChat = () => roomVoice.suspend();
  window.addEventListener('pagehide', endChat);
  client.start(initial);
  void resync();
  document.addEventListener('visibilitychange', resync);
  const timer = setInterval(paint, 200);
  return () => {
    stopped = true;
    controlsSize.disconnect();
    roomVoice.dispose();
    root.removeEventListener('click', unlockRoomSpeech, true);
    header.removeEventListener('click', unlockRoomSpeech, true);
    window.removeEventListener('pagehide', endChat);
    companionSpeech.dispose();
    for (const modal of dialogs) if (modal.open) modal.close();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', resync);
    document.removeEventListener('keydown', roomShortcut);
    document.removeEventListener('pointerdown', dismissMore, true);
    document.removeEventListener('focusin', dismissMore);
    roomToggle.remove();
    tools.remove();
    document.removeEventListener('fullscreenchange', closeDock);
    clearTimeout(musicDeadline);
    background.stop();
    roster.dispose();
    voice.dispose();
    client.disconnect();
    scene.dispose();
    player.dispose();
  };
}
