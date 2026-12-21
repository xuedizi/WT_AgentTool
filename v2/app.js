import { ROOM_CAPACITY } from '../src/room-capacity.js';
import { api, submitEntry } from '../src/room-client.js';
import { mountLounge } from './lounge.js';
import { outfits, portrait } from './portraits.js';

const stage = document.querySelector('#stage');
const notice = document.querySelector('#notice');
const url = new URL(location.href);
let invite = url.searchParams.get('invite');
let me,
  room,
  unwatch,
  busy = false;
const messages = {
  ROOM_FULL: `这间包厢已有 ${ROOM_CAPACITY} 位客人。朋友离开后可以再试一次。`,
  INVITE_EXPIRED: '这个邀请已失效，请朋友发一个新链接。',
  INVALID_EMAIL: '请填写有效的邮箱地址。',
  ROOM_CLOSED: '这间包厢已关闭。'
};
function page(title, intro) {
  stage.replaceChildren();
  notice.textContent = '';
  const h = document.createElement('h1');
  h.textContent = title;
  const p = document.createElement('p');
  p.className = 'intro';
  p.textContent = intro;
  stage.append(h, p);
  document.title = title.startsWith('今夜有约 · ') ? title : title + ' · 今夜有约';
}
function clearInvite() {
  invite = null;
  url.searchParams.delete('invite');
  history.replaceState(null, '', url);
}
async function act(fn) {
  if (busy) return;
  busy = true;
  const buttons = [...stage.querySelectorAll('button:enabled')];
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
function register() {
  page(invite !== null ? '朋友邀你入厢' : '今夜，进包厢坐坐', '登记邮箱后，挑一身造型入场。');
  const form = document.createElement('form');
  const label = document.createElement('label');
  label.textContent = '邮箱地址';
  const email = document.createElement('input');
  Object.assign(email, {
    type: 'email',
    name: 'email',
    required: true,
    maxLength: 254,
    autocomplete: 'email',
    placeholder: 'you@example.com'
  });
  label.append(email);
  form.append(label);
  const submit = document.createElement('button');
  submit.className = 'primary';
  submit.textContent = '进入体验';
  form.append(submit);
  stage.append(form);
  form.onsubmit = (event) => {
    event.preventDefault();
    act(async () => {
      await api('/sessions', 'POST', { email: email.value.trim() });
      await restore();
    });
  };
}
function choose() {
  page('选择你的造型', invite !== null ? '选好造型，就能加入朋友的包厢。' : '包厢里的朋友会看到你选的造型。');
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
  button('开始体验', async () => {
    const avatarId = cards.querySelector(':checked').value;
    await api('/me/avatar', 'PUT', { avatarId });
    me.avatarId = avatarId;
    await enter();
  });
}
function operationKey() {
  return JSON.stringify(['ktv-room-request', me.guestId, invite]);
}
async function enter(replaceRoomId) {
  if (invite !== null && !/^[\w-]+$/.test(invite)) {
    page('暂时无法入厢', messages.INVITE_EXPIRED);
    button(me.roomId ? '返回我的包厢' : '返回选角', async () => {
      clearInvite();
      await restore();
    });
    return;
  }
  try {
    const snapshot = await submitEntry({
      path: invite !== null ? '/invites/' + encodeURIComponent(invite) + '/join' : '/rooms',
      storage: sessionStorage,
      key: replaceRoomId ? operationKey() + replaceRoomId : operationKey(),
      replaceRoomId,
      reconcile: async () => {
        me = await api('/me');
      }
    });
    clearInvite();
    openRoom(snapshot);
  } catch (err) {
    if (invite === null) throw err;
    if (err.status === 401) throw err;
    if (messages[err.code]) {
      page('暂时无法入厢', messages[err.code]);
      if (err.code === 'ROOM_FULL') button('再试一次', () => enter(replaceRoomId));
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
      button('离开并接受邀请', () => enter(me.roomId));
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
  room = null;
  document.body.classList.remove('in-room');
}
function openRoom(snapshot) {
  stop();
  room = snapshot;
  me.roomId = room.roomId;
  document.body.classList.add('in-room');
  page('今夜有约 · 天字演艺厅', '');
  const lounge = document.createElement('div');
  lounge.className = 'lounge-layout';
  stage.append(lounge);
  const status = document.createElement('p');
  status.className = 'connection';
  status.role = 'status';
  const list = document.createElement('ul');
  list.className = 'members';
  const guests = document.createElement('section');
  guests.className = 'room-guests';
  const roster = document.createElement('details');
  const counter = document.createElement('summary');
  roster.append(counter, list);
  guests.append(roster, status);
  function draw(next) {
    room = next;
    counter.textContent = `包厢成员 · ${room.members.length} / ${ROOM_CAPACITY}`;
    list.replaceChildren();
    for (const member of room.members) {
      const row = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = member.name;
      row.append(portrait(member.avatarId), name);
      if (member.memberId === room.self.memberId) {
        const self = document.createElement('small');
        self.textContent = '本人';
        row.append(self);
      }
      list.append(row);
    }
  }
  const box = document.createElement('div');
  button(
    '邀请朋友',
    async () => {
      const result = await api('/rooms/' + encodeURIComponent(room.roomId) + '/invite', 'POST');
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
  box.className = 'share';
  guests.append(box);
  button(
    '离开包厢',
    async () => {
      if (!window.confirm('确定离开包厢并释放你的位置？')) return;
      await api('/rooms/' + encodeURIComponent(room.roomId) + '/leave', 'POST');
      stop();
      me.roomId = null;
      choose();
    },
    true,
    guests
  );
  unwatch = mountLounge(
    lounge,
    guests,
    room,
    draw,
    (text) => {
      status.textContent = text;
    },
    () => {
      stop();
      start();
    }
  );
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
  if (!me.avatarId) {
    choose();
    return;
  }
  if (invite !== null) {
    await enter();
    return;
  }
  if (me.roomId) {
    const snapshot = await api('/rooms/' + encodeURIComponent(me.roomId));
    sessionStorage.removeItem(operationKey());
    openRoom(snapshot);
    return;
  }
  choose();
}
async function start() {
  try {
    await restore();
  } catch {
    page('连接暂时中断', '检查网络后，可以继续刚才的操作。');
    button('重新连接', start);
  }
}
start();
