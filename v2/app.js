import { guestTitle } from './guest-address.js';
import { icon } from './lounge-icons.js';
import { prepareScene } from './scene-engine.js';
import { ROOM_CAPACITY } from '../src/room-capacity.js';
import { api, submitEntry } from '../src/room-client.js';
import { mountLounge } from './lounge.js';
import { prepareNameModel, supportsLocalNames } from './role-names.js';
import { createVoiceEntry } from './voice-entry.js';
import * as voiceTransport from './voice-transport.js';
import { outfits, portrait } from './portraits.js';

const stage = document.querySelector('#stage');
const notice = document.querySelector('#notice');
const url = new URL(location.href);
let invite = url.searchParams.get('invite');
let me,
  unwatch,
  busy = false;
const messages = {
  ROOM_FULL: `这间包厢已有 ${ROOM_CAPACITY} 位客人。朋友离开后可以再试一次。`,
  INVITE_EXPIRED: '这个邀请已失效，请朋友发一个新链接。',
  INVALID_EMAIL: '请填写有效的邮箱地址。',
  ROOM_CLOSED: '这间包厢已关闭。'
};
function page(title, intro) {
  cancelNamePreview();
  stage.replaceChildren();
  notice.textContent = '';
  const h = document.createElement('h1');
  h.textContent = title;
  stage.append(h);
  if (intro) {
    const p = document.createElement('p');
    p.className = 'intro';
    p.textContent = intro;
    stage.append(p);
  }
  document.title = title.startsWith('今夜有约 · ') ? title : title + ' · 今夜有约';
  return h;
}
function clearInvite() {
  invite = null;
  url.searchParams.delete('invite');
  history.replaceState(null, '', url);
}
async function act(fn) {
  if (busy) return;
  busy = true;
  const buttons = [...stage.querySelectorAll('button:enabled, input[name=names]:enabled')];
  buttons.forEach((b) => (b.disabled = true));
  notice.textContent = '';
  try {
    await fn();
  } catch (err) {
    if (err.status === 401) {
      stop();
      me = null;
      register();
    } else notice.textContent = messages[err.code] || '暂时无法连接，请稍后重试。';
  } finally {
    busy = false;
    buttons.forEach((b) => (b.disabled = false));
  }
}
function button(label, fn, secondary = false, parent = stage) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = secondary ? 'secondary' : 'primary';
  b.textContent = label;
  b.onclick = () => act(fn);
  parent.append(b);
  return b;
}
let salutation = '';
let offerVoice = false, offerNames=false, entry, pendingModel;
function cancelNamePreview() {
  pendingModel?.close();
  pendingModel=undefined;
}
function resetEntry() {
  entry?.cancel?.();
  entry = undefined;
}
function voiceNotice(parent) {
  const note = document.createElement('p');
  note.className = 'voice-entry-note';
  note.id = 'voice-entry-note';
  note.textContent = '入座后默认开麦，同包间连麦成员可听，语音可能经服务器转发。可随时关麦。普通开麦不会呼叫角色。';
  parent.append(note);
  if (offerNames && supportsLocalNames()) {
    const opt=document.createElement('label');
    opt.className='hostess-opt';
    const names=document.createElement('input');
    names.type='checkbox';
    names.name='names';
    names.autocomplete='off';
    names.onchange=()=>{
      cancelNamePreview();
      if (names.checked && !navigator.connection?.saveData) pendingModel=prepareNameModel();
    };
    const info=document.createElement('small');
    info.textContent='仅开麦进入时生效，前台最长 10 分钟。勾选后可提前加载并缓存模型，首次下载约 6 MB（未压缩约 17 MB）。入座开麦后才在本机识别。单独喊名字即可，近音可能误触。公麦下朋友可听见呼叫词，接通后再说。角色语音由阿里云百炼处理，称呼与偏好仅本房使用，离房清除。服务动作全房可见。';
    opt.append(names,'同时开启本机点名和角色私聊',info);
    parent.append(opt);
  }
}
async function prepareEntry(mode) {
  resetEntry();
  const names=offerVoice && mode!=='text' && mode!=='listen' &&
    !!stage.querySelector('input[name=names]:checked');
  if (!names) cancelNamePreview();
  if (!offerVoice || mode==='text') { entry = false; return; }
  voiceTransport.prepareVoice?.();
  if (mode==='listen') { entry={mode}; return; }
  const model=names ? (pendingModel?.active ? pendingModel : prepareNameModel()) : undefined;
  pendingModel=undefined;
  const device=createVoiceEntry(()=>model?.close());
  const current=entry={mode:'room',device,cancel:device.cancel,names,model};
  notice.textContent = '请允许使用麦克风，拒绝后仅收听。';
  if (!await device.prepare() && entry===current) {
    device.cancel();
    entry={mode:'listen',denied:true};
  }
}
function saveTitle(guestId, value) {
  salutation = value;
  sessionStorage.setItem('ktv-room-title:' + guestId, salutation);
}

function surnameField(form) {
  const hint = '同包厢可见';
  const label = document.createElement('label');
  label.textContent = '贵姓';
  const preview = document.createElement('span');
  preview.className = 'title-preview';
  preview.textContent = hint;
  preview.setAttribute('aria-hidden', 'true');
  const input = document.createElement('input');
  Object.assign(input, {
    type: 'text', name: 'surname', required: true, autocomplete: 'off',
    placeholder: '可用化姓，如张、欧阳'
  });
  input.setAttribute('aria-description', hint);
  input.oninput = () => {
    const value = guestTitle(input.value);
    input.setCustomValidity(input.value && !value ? '请输入 1 至 4 个汉字，可用化姓。' : '');
    preview.textContent = value ? value + ' · ' + hint : hint;
  };
  label.append(preview, input);
  form.append(label);
  return input;
}

function register(guest = null) {
  resetEntry();
  page(guest ? '欢迎回来' : invite !== null ? '朋友邀你入厢' : '进入包厢');
  const form = document.createElement('form');
  const surname = surnameField(form);
  let email;
  if (!guest) {
    email = document.createElement('input');
    const label = document.createElement('label');
    label.textContent = '邮箱地址';
    Object.assign(email, {
      type: 'email', name: 'email', required: true, maxLength: 254,
      autocomplete: 'email', placeholder: 'you@example.com'
    });
    label.append(email);
    form.append(label);
  }
  const submit = document.createElement('button');
  submit.className = 'primary';
  submit.textContent = offerVoice ? '进入包间并开麦' : '进入体验';
  if (offerVoice) {
    voiceNotice(form);
    submit.setAttribute('aria-describedby','voice-entry-note');
  }
  form.append(submit);
  if (offerVoice) {
    const listen = document.createElement('button');
    listen.className = 'secondary';
    listen.value = 'listen';
    listen.textContent = '只听进入';
    form.append(listen);
    const text = document.createElement('button');
    text.className = 'secondary';
    text.value = 'text';
    text.textContent = '仅文字进入';
    form.append(text);
  }
  stage.append(form);
  form.onsubmit = (event) => {
    event.preventDefault();
    const value = guestTitle(surname.value);
    if (!value) return;
    act(async () => {
      try {
        const [session] = await Promise.all([
          guest || api('/sessions', 'POST', {email:email.value.trim()}),
          prepareEntry(event.submitter?.value)
        ]);
        saveTitle(session.guestId, value);
        await restore();
      } catch (err) {
        resetEntry();
        throw err;
      }
    });
  };
}

function warmRoom(options) {
  if (!navigator.connection?.saveData) prepareScene(undefined, options);
}
function choose() {
  warmRoom({preview:me.avatarId || 'suit'});
  const heading = page('选择造型', invite !== null ? '即将加入朋友的包厢' : '');
  if (salutation) heading.prepend(salutation + '，');
  const cards = document.createElement('div');
  cards.className = 'cards';
  cards.role = 'radiogroup';
  cards.setAttribute('aria-label', '顾客造型');
  for (const [id, name] of Object.entries(outfits)) {
    const label = document.createElement('label');
    label.className = 'card';
    const input = document.createElement('input');
    Object.assign(input, {
      type: 'radio',
      name: 'avatar',
      value: id,
      checked: id === (me.avatarId || 'suit')
    });
    label.append(input, portrait(id), name);
    cards.append(label);
  }
  stage.append(cards);
  async function begin(mode) {
    const avatarId = cards.querySelector(':checked').value;
    warmRoom({avatarId});
    if (entry === undefined) await prepareEntry(mode);
    try {
      await api('/me/avatar', 'PUT', { avatarId });
      me.avatarId = avatarId;
      await enter();
    } catch (err) {
      resetEntry();
      if (err.status !== 401) choose();
      throw err;
    }
  }
  if (offerVoice && entry === undefined) {
    voiceNotice(stage);
    button('进入包间并开麦',()=>begin('room')).setAttribute('aria-describedby','voice-entry-note');
    button('只听进入',()=>begin('listen'),true);
    button('仅文字进入',()=>begin('text'),true);
  } else {
    button('开始体验',()=>begin(false));
    if (entry?.device?.ready) {
      const cancel = button('麦克风已静音 · 取消自动开麦',()=>{
        resetEntry();
        entry = false;
        cancel.remove();
        notice.textContent = '本次使用文字聊天。';
      },true);
    } else if (offerVoice) notice.textContent = entry?.mode==='listen' ? (entry.denied ? '麦克风不可用，本次只听。' : '入座后只听。') : '已选文字聊天';
  }
}
function inviteChoices(label,replaceRoomId) {
  if (!offerVoice) return button(label,()=>enter(replaceRoomId));
  voiceNotice(stage);
  async function proceed(mode) {
    await prepareEntry(mode);
    await enter(replaceRoomId);
  }
  button(label+'并开麦',()=>proceed('room')).setAttribute('aria-describedby','voice-entry-note');
  button(label+'（只听）',()=>proceed('listen'),true);
  button(label+'（仅文字）',()=>proceed('text'),true);
}
function operationKey() {
  return JSON.stringify(['ktv-room-request', me.guestId, invite]);
}
async function enter(replaceRoomId) {
  if (invite !== null && !/^[\w-]+$/.test(invite)) {
    resetEntry();
    page('暂时无法入厢', messages.INVITE_EXPIRED);
    button(me.roomId ? '返回我的包厢' : '返回选角', async () => {
      clearInvite();
      await restore();
    });
    return;
  }
  try {
    warmRoom({avatarId:me.avatarId});
    const snapshot = await submitEntry({
      path: invite !== null ? '/invites/' + encodeURIComponent(invite) + '/join' : '/rooms',
      storage: sessionStorage,
      key: replaceRoomId ? operationKey() + replaceRoomId : operationKey(),
      replaceRoomId,
      displayTitle: salutation || undefined,
      reconcile: async () => {
        me = await api('/me');
      }
    });
    clearInvite();
    openRoom(snapshot);
  } catch (err) {
    resetEntry();
    if (invite === null) throw err;
    if (err.status === 401) throw err;
    if (messages[err.code]) {
      page('暂时无法入厢', messages[err.code]);
      if (err.code === 'ROOM_FULL') inviteChoices('再试一次',replaceRoomId);
      button(
        me.roomId ? '返回我的包厢' : '返回选角',
        async () => {
          clearInvite();
          await restore();
        },
        err.code === 'ROOM_FULL'
      );
    } else if (me.roomId && err.code === 'ALREADY_IN_ROOM') {
      page('切换到朋友的包厢？', '你已经在另一间包厢。离开会释放你目前的位置。');
      inviteChoices('离开并接受邀请',me.roomId);
      button(
        '留在当前包厢',
        async () => {
          clearInvite();
          await restore();
        },
        true
      );
    } else throw err;
  }
}
function stop() {
  unwatch?.();
  unwatch = null;
  if (document.fullscreenElement === document.body) document.exitFullscreen().catch(() => {});
  document.removeEventListener('fullscreenchange', updateFullscreen);
  document.querySelector('.room-fullscreen')?.remove();
  document.body.classList.remove('in-room');
  document.querySelector('header .room-name')?.remove();
}
function updateFullscreen() {
  const toggle = document.querySelector('.room-fullscreen');
  if (!toggle) return;
  const active = document.fullscreenElement === document.body;
  toggle.title = active ? '退出全屏' : '进入全屏';
  toggle.setAttribute('aria-label', toggle.title);
  toggle.replaceChildren(icon(active ? 'restore' : 'fullscreen'));
}
function openRoom(snapshot) {
  stop();
  const roomId = snapshot.roomId;
  const displayName = snapshot.members.find(m => m.memberId === snapshot.self.memberId)?.name;
  const roomTitle = displayName?.endsWith('总') ? displayName : '';
  me.roomId = roomId;
  document.body.classList.add('in-room');
  const roomName = page('今夜有约 · 天字演艺厅');
  roomName.className = 'room-name';
  const title = document.createElement('span');
  title.textContent = '天字演艺厅';
  roomName.replaceChildren(title);
  document.querySelector('header .brand').after(roomName);
  if (document.fullscreenEnabled && document.body.requestFullscreen) {
    const toggle = document.createElement('button');
    toggle.className = 'room-fullscreen';
    toggle.type = 'button';
    document.querySelector('header').append(toggle);
    document.addEventListener('fullscreenchange', updateFullscreen);
    updateFullscreen();
    toggle.onclick = async () => {
      notice.textContent = '';
      try {
        if (document.fullscreenElement === document.body) await document.exitFullscreen();
        else await document.body.requestFullscreen();
      } catch {
        notice.textContent = '浏览器未能切换全屏，请检查全屏权限。';
      }
    };
  }
  const lounge = document.createElement('div');
  lounge.className = 'lounge-layout';
  stage.append(lounge);
  const status = document.createElement('p');
  status.className = 'connection';
  status.role = 'status';
  const guests = document.createElement('section');
  guests.className = 'room-guests';
  guests.append(status);
  const box = document.createElement('div');
  const inviteButton = button(
    '邀请朋友',
    async () => {
      const result = await api('/rooms/' + encodeURIComponent(roomId) + '/invite', 'POST');
      const link = new URL(result.url, location.origin).href;
      box.replaceChildren();
      const label = document.createElement('label');
      label.textContent = '包厢邀请链接';
      const input = document.createElement('input');
      input.readOnly = true;
      input.value = link;
      label.append(input);
      box.append(label);
      input.focus();
      input.select();
      try {
        await navigator.clipboard.writeText(link);
        notice.textContent = '已复制邀请链接。';
      } catch {
        notice.textContent = '选中并复制上面的链接，发送给朋友。';
      }
    },
    true,
    guests
  );
  inviteButton.prepend(icon('invite'));
  box.className = 'share';
  const leaveButton = button(
    '离开包厢',
    async () => {
      if (!window.confirm('确定离开包厢并释放你的位置？')) return;
      await api('/rooms/' + encodeURIComponent(roomId) + '/leave', 'POST');
      stop();
      me.roomId = null;
      if (salutation) choose();
      else register(me);
    },
    true,
    guests
  );
  leaveButton.classList.add('leave-room');
  leaveButton.prepend(icon('leave'));
  guests.append(box);
  unwatch = mountLounge(
    lounge,
    guests,
    snapshot,
    (text) => {
      status.textContent = text;
      status.classList.toggle('connected', text === '已连接');
    },
    () => {
      stop();
      start();
    },
    () => roomTitle,
    entry
  );
  entry = undefined;
}
async function restore() {
  try {
    me = await api('/me');
  } catch (err) {
    if (err.status === 401) {
      register();
      return;
    }
    throw err;
  }
  // Older tabs collected ktv-title under a private-only notice. Never publish it.
  salutation = guestTitle(sessionStorage.getItem('ktv-room-title:' + me.guestId));
  // Restore live rooms immediately, even when the tab predates personalized greetings.
  if (!salutation && !me.roomId) return register(me);
  if (!me.avatarId || (offerVoice && entry === undefined && !me.roomId && invite !== null)) {
    choose();
    return;
  }
  if (invite !== null) {
    await enter();
    return;
  }
  if (me.roomId) {
    warmRoom();
    const snapshot = await api('/rooms/' + encodeURIComponent(me.roomId));
    sessionStorage.removeItem(operationKey());
    openRoom(snapshot);
    return;
  }
  choose();
}
async function start() {
  try {
    const options=await Promise.race([api('/entry-options').catch(()=>null),
      new Promise(resolve=>setTimeout(()=>resolve(null),3000))]);
    offerNames=!!(options?.sofaVoice && window.AudioWorkletNode);
    offerVoice = Boolean(window.AudioContext && navigator.mediaDevices?.getUserMedia);
    await restore();
  } catch {
    page('连接暂时中断', '检查网络后，可以继续刚才的操作。');
    button('重新连接', start);
  }
}
start();
