import { companionOrder, companionReply } from './guest-address.js';
import { icon } from './lounge-icons.js';
import { die } from './dice.js';
import { games, gestures } from '../src/games/catalog.js';
import { introductions } from '../src/lounge-program.js';

function add(parent, tag, text = '', cls = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  parent.append(el);
  return el;
}
function button(parent, text, fn, cls = '') {
  const b = add(parent, 'button', text, cls);
  b.type = 'button';
  b.onclick = fn;
  return b;
}
const count = (g) => (g.min === g.max ? g.min + ' 人' : g.min + '–' + g.max + ' 人');
function diceLine(body, label, dice, rank) {
  const line = add(body, 'div', '', 'party-dice');
  add(line, 'span', label);
  const strip = add(line, 'span');
  for (const face of dice) die(strip, face);
  if (rank !== undefined) add(line, 'b', rank === 10 ? '牛牛' : rank ? '牛' + rank : '无牛');
}
const hand = (n) => ['✊ ✊', '✋ ✊', '✋ ✋'][n / 5];

export function mountParty(root, send, openDice, showDialog, getTitle) {
  const dialog = add(root, 'dialog', '', 'party-dialog');
  dialog.setAttribute('aria-label', '包厢娱乐中心');
  button(dialog, '×', () => dialog.close(), 'dice-close').setAttribute('aria-label', '收起娱乐中心');
  const body = add(dialog, 'section', '', 'party-body');
  const error = add(dialog, 'div', '', 'party-error');
  error.setAttribute('role', 'alert');
  let snap, kind, selected, screen, opened, key, clock, holding;
  function open() {
    if (!snap) return;
    const r = snap.party?.round;
    screen = r?.deadline || holding ? 'round' : 'menu';
    render();
    showDialog(dialog);
  }
  function select(k) {
    kind = k;
    screen = 'setup';
    selected = new Set([snap.self.memberId]);
    render();
  }
  function render() {
    const phaseKey = snap.party?.round?.roundId + '/' + snap.party?.round?.revision;
    const samePhase = screen === 'round' && body.dataset.phase === phaseKey;
    const gesture = samePhase && body.querySelector('[aria-pressed=true]')?.getAttribute('aria-label');
    const picks = samePhase ? Array.from(body.querySelectorAll('select'), el => el.value) : [];
    const scroll = samePhase ? body.scrollTop : 0;
    body.dataset.phase = screen === 'round' ? phaseKey : '';
    body.replaceChildren();
    body.scrollTop = 0;
    error.textContent = '';
    const { self, members, party } = snap;
    const id = self.memberId;
    const name = (a) =>
      a === id ? '我' : (introductions[a]?.name ?? members.find((m) => m.memberId === a)?.name ?? '已离席');
    const r = party?.round;
    const row = () => add(body, 'div', '', 'party-row');
    const note = (t) => add(body, 'p', t);
    const headline = (t) => add(body, 'h3', t);
    const submit = (box, label, type, payload, cls = 'gold') =>
      button(
        box,
        label,
        async (e) => {
          const b = e.currentTarget;
          b.disabled = true;
          try {
            await send(
              type,
              typeof payload === 'function' ? payload() : payload,
              type === 'game.move' ? { roundId: r.roundId, expectedRoundRevision: r.revision } : {}
            );
          } catch (err) {
            error.textContent =
              {
                ROOM_BUSY: '包厢已有活动',
                QUEUE_CHANGED: '名单有变，请重新选人',
                STALE_ROUND: '回合已更新，请查看最新进度',
                ALREADY_PLAYED: '本轮已锁定'
              }[err.code] ?? '提交失败，请检查当前回合后重试';
          } finally {
            b.disabled = false;
          }
        },
        cls
      );
    const back = () =>
      button(
        body,
        '‹ 全部游戏',
        () => {
          screen = 'menu';
          render();
        },
        'party-link'
      );
    dialog.classList.toggle('in-round', screen === 'round');
    clock = add(body, 'small', '', 'party-caption');
    if (screen === 'menu') {
      headline('娱乐中心');
      const grid = add(body, 'div', '', 'party-grid');
      function gameCard(key, title, size, queue, run) {
        const b = button(grid, '', run, 'game-card game-' + key);
        b.append(icon(key));
        const copy = add(b, 'span');
        add(copy, 'strong', title);
        const status = queue.includes(id) ? ' · 已报名' : queue.length ? ' · ' + queue.length + ' 人报名' : '';
        add(copy, 'small', size + status);
        return b;
      }
      const dice = gameCard('dice', '摇骰子 067', '2 人起', snap.dice?.queue ?? [], openDice);
      dice.setAttribute('aria-label', '摇骰子 067');
      dice.setAttribute('aria-description', dice.querySelector('small').textContent);
      if (snap.dice?.result) add(dice, 'span', '查看骰局', 'game-review');
      for (const [k, g] of Object.entries(games))
        gameCard(k, g.title, count(g), party?.queues[k] ?? [], () => select(k));
      if (r)
        button(
          body,
          '上局回顾 · ' + games[r.kind].title,
          () => {
            screen = 'round';
            render();
          },
          'party-link'
        );
      return;
    }
    if (screen === 'setup') {
      const g = games[kind],
        queue = party?.queues[kind] ?? [];
      headline(g.title + ' · ' + count(g));
      const rules = add(body, 'details', '', 'party-rules');
      add(rules, 'summary', '玩法');
      add(rules, 'p', g.rules);
      const options = [
        ...queue.filter((a) => a !== id),
        ...members.filter((m) => m.journey === 'seated' && m.companionId).map((m) => m.companionId)
      ];
      for (const a of selected) if (a !== id && !options.includes(a)) selected.delete(a);
      if (options.length === 1 && g.min === 2) selected.add(options[0]);
      const box = row();
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', '选择同玩的人');
      box.hidden = !options.length;
      const picks = options.map((a) =>
        button(box, name(a), () => {
          if (selected.has(a)) selected.delete(a);
          else {
            if (g.max === 2) selected = new Set([id]);
            if (selected.size < g.max) selected.add(a);
          }
          refresh();
        })
      );
      const foot = row();
      const start = submit(foot, '开局', 'game.start', () => ({ kind, players: [...selected] }));
      const joined = queue.includes(id);
      submit(foot, joined ? '取消报名' : '报名等朋友开局', 'game.queue', { kind, join: !joined }, '');
      function refresh() {
        picks.forEach((b, i) => b.setAttribute('aria-pressed', String(selected.has(options[i]))));
        start.disabled = selected.size < g.min;
        start.textContent = start.disabled ? '还差 ' + (g.min - selected.size) + ' 人' : '开局 · ' + selected.size + ' 人';
      }
      refresh();
      back();
      return;
    }
    headline(games[r.kind].title);
    const move = (box, label, p, cls) => submit(box, label, 'game.move', p, cls);
    const active = r.players.includes(id);
    if (!active) note('旁观中');
    if (r.king) note('♛ 国王 · ' + name(r.king) + (r.myNumber ? '　我的号码 · ' + r.myNumber : ''));
    if (r.number) note(r.number + ' 号是 ' + name(r.target));
    if (r.last) {
      const { moves, caller, total, hit } = r.last;
      note('上轮 · ' + r.players.map((a) => name(a) + ' ' + hand(moves[a].value)).join('　'));
      note(
        name(caller) + ' 叫 ' + moves[caller].guess + '，合计 ' + total + (hit ? ' · 猜中！' : ' · 换人叫拳')
      );
    }
    if (r.scores)
      for (const a of r.players) {
        const { dice, rank } = r.scores[a];
        diceLine(body, name(a), dice, rank);
      }
    if (r.winners?.length) add(body, 'strong', r.winners.map(name).join('、') + ' 获胜');
    if (r.task) {
      const prompt = companionOrder(r, id, getTitle()) || r.task.text;
      note(name(r.target) + ' · ' + (r.task.type === 'truth' ? '真心话' : '大冒险') + '\n' + prompt);
    }
    if (r.phase === 'spin') note('瓶子转动中… ' + r.players.map(name).join(' · '));
    if (r.phase === 'play') {
      note('已锁定 ' + r.ready.length + ' / ' + r.players.length);
      if (r.caller) note(name(r.caller) + ' 叫拳' + (r.streak ? ' · 再中一次就赢' : ''));
      if (r.mine) diceLine(body, '我的暗骰', r.mine);
      if (active && !r.ready.includes(id)) {
        if (r.kind === 'bull') move(row(), '摇五骰', {});
        else {
          note('选择手势' + (r.caller === id ? '，再猜双方总数' : '，确认后同时亮拳'));
          const choices = row(),
            actions = row();
          const buttons = gestures.map((label, i) =>
            button(choices, hand(i * 5) + ' ' + i * 5, () => {
              buttons.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
              actions.replaceChildren();
              if (r.caller === id)
                for (const n of [0, 5, 10])
                  move(actions, '叫 ' + (i * 5 + n), { value: i * 5, guess: i * 5 + n });
              else move(actions, '锁定手势', { value: i * 5 });
            })
          );
          buttons.forEach((b, i) => b.setAttribute('aria-label', gestures[i] + ' ' + i * 5));
          if (gesture) buttons.find(b => b.getAttribute('aria-label') === gesture)?.click();
        }
      } else note('等待其他人锁定…');
    }
    if (r.turn && r.turn !== id)
      note('等待' + name(r.turn) + { order: '发布任务', choose: '选择挑战', task: '完成挑战' }[r.phase]);
    if (r.turn === id) {
      if (r.phase === 'order') {
        note('选择一个号码，再指定任务');
        const number = add(body, 'select');
        number.setAttribute('aria-label', '指定号码');
        for (let i = 1; i < r.players.length; i++) add(number, 'option', i + ' 号').value = i;
        const task = add(body, 'select');
        task.setAttribute('aria-label', '指定任务');
        r.options.forEach((t, i) => (add(task, 'option', t).value = i));
        if (picks.length === 2) [number.value, task.value] = picks;
        move(row(), '发布任务', () => ({ number: Number(number.value), index: Number(task.value) }));
      } else {
        const foot = row();
        if (r.phase === 'choose') {
          move(foot, '真心话', { action: 'truth' });
          move(foot, '大冒险', { action: 'dare' });
        } else {
          note('可现场表演或口头作答，由你确认完成。');
          move(foot, '完成', { action: 'done' });
          if (!r.swapped) move(foot, '换题', { action: 'swap' }, '');
        }
        move(foot, '跳过', { action: 'skip' }, '');
      }
    }
    if (samePhase) body.scrollTop = scroll;
    if (r.message) {
      note(companionReply(r, getTitle()) || (r.phase === 'result' && r.target ? name(r.target) + ' · ' : '') + r.message);
      if (!holding) {
        button(body, '再来一局', () => select(r.kind), 'gold');
        back();
      }
    }
    if (!active && r.deadline) {
      const joined = party.queues[r.kind].includes(id);
      submit(
        row(),
        joined ? '取消下局报名' : '加入下一局',
        'game.queue',
        { kind: r.kind, join: !joined },
        ''
      );
    }
  }
  function update(snapshot, visible, hold, time) {
    snap = snapshot;
    holding = hold;
    const r = snap.party?.round;
    if (!visible) {
      if (dialog.open) dialog.close();
      return;
    }
    if (r?.deadline && opened !== r.roundId) {
      opened = r.roundId;
      screen = 'round';
      if (r.players.includes(snap.self.memberId)) open();
    }
    if (!dialog.open) return;
    const next = JSON.stringify([
      snap.party, snap.dice?.queue, Boolean(snap.dice?.result),
      snap.members.map((m) => [m.memberId, m.companionId]), hold
    ]);
    if (key !== next) {
      key = next;
      render();
    }
    if (r?.deadline)
      clock.textContent = '本轮剩余 ' + Math.max(0, Math.ceil((r.deadline - time) / 1000)) + ' 秒';
  }
  return { dialog, open, update };
}
