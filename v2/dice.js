import { isLegalBid } from '../src/games/packages/dice067/rules.js';
import { introductions } from '../src/lounge-program.js';

const companions = Object.fromEntries(Object.entries(introductions).map(([id, entry]) => [id, entry.name]));
const messages = {
  STALE_ROUND: '牌桌已更新，请按当前局面操作。',
  INVALID_BID: '请增加数量，或保持数量并提高点数。',
  NOT_YOUR_TURN: '请等上家叫牌。',
  QUEUE_CHANGED: '参与名单已更新，请重新选择。',
  MIN_PLAYERS: '至少需要两位参与者才能开局。'
};
const pips = [[4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
const panelStates = new WeakMap();

function add(parent, tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  parent.append(el);
  return el;
}

export function die(parent, face, className = '') {
  const tile = add(parent, 'span', 'die ' + className);
  tile.setAttribute('role', 'img');
  tile.setAttribute('aria-label', face + '点');
  for (let i = 0; i < 9; i++) add(tile, 'i', pips[face - 1].includes(i) ? 'pip' : '');
}

function button(parent, label, handler, primary = false) {
  const b = add(parent, 'button', primary ? 'cup-primary' : '', label);
  b.type = 'button';
  b.onclick = handler;
  return b;
}

function renderPicker(parent, last, draft, command) {
  const picker = add(parent, 'div', 'cup-picker');
  const quantity = add(picker, 'div', 'cup-quantity');
  const minus = button(quantity, '−', () => step(-1));
  minus.setAttribute('aria-label', '减少数量');
  const count = add(quantity, 'input');
  Object.assign(count, { type: 'number', min: '1', step: '1', value: draft.count });
  count.setAttribute('aria-label', '数量');
  const plus = button(quantity, '+', () => step(1));
  plus.setAttribute('aria-label', '增加数量');
  const faces = add(picker, 'div', 'cup-faces');
  const choices = pips.map((_, i) => {
    const b = button(faces, '', () => {
      draft.face = i + 1;
      refresh();
    });
    b.setAttribute('aria-label', '选' + (i + 1) + '点');
    die(b, i + 1);
    return b;
  });
  const raise = command(
    parent,
    '叫骰',
    'dice.bid',
    () => ({ count: Number(count.value), face: draft.face }),
    true
  );
  if (last) command(parent, '开盅', 'dice.open');
  function step(delta) {
    count.value = Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, (Number(count.value) || 1) + delta));
    refresh();
  }
  function refresh() {
    draft.count = count.value;
    minus.disabled = Number(count.value) <= 1;
    plus.disabled = Number(count.value) >= Number.MAX_SAFE_INTEGER;
    raise.disabled = !isLegalBid(last, { count: Number(count.value), face: draft.face });
    choices.forEach((b, i) => b.setAttribute('aria-pressed', draft.face === i + 1));
  }
  count.oninput = refresh;
  refresh();
}

export function renderDicePanel(container, snapshot, send, { resultOnly = false } = {}) {
  const previous = panelStates.get(container);
  previous?.timers.forEach(clearTimeout);
  container.replaceChildren();
  const d = snapshot.dice,
    self = snapshot.self;
  if (!d || self.journey !== 'seated') return;
  const last = d.publicBids?.[d.publicBids.length - 1];
  const draftKey = JSON.stringify([d.roundId, self.memberId, d.publicBids?.length]);
  const state =
    previous?.key === draftKey
      ? previous
      : {
          key: draftKey,
          peek: false,
          choices: new Map(),
          count: last ? last.count + 1 : 3,
          face: last?.face ?? 5
        };
  state.timers = [];
  panelStates.set(container, state);
  const name = (id) =>
    id === self.memberId
      ? '你'
      : (companions[id] ?? snapshot.members.find((p) => p.memberId === id)?.name ?? '已离席客人');
  const candidates = d.candidates ?? [];
  const selected = (id) => state.choices.get(id) ?? (id === self.memberId || id === self.companionId || d.queue.includes(id));
  const active = ['rolling', 'bidding'].includes(d.phase);
  const card = add(container, 'section', 'cup-round');
  const title = add(card, 'div', 'cup-heading');
  add(title, 'h2', '', '摇骰子 067');
  const steps = add(title, 'span', 'cup-steps');
  steps.setAttribute('aria-hidden', 'true');
  const stage = d.result ? 4 : last ? 3 : d.hand ? 2 : 1;
  for (let i = 0; i < 4; i++) add(steps, 'i', i < stage ? 'done' : '');
  const error = document.createElement('p');
  error.setAttribute('role', 'alert');
  function command(parent, label, type, payload = () => ({}), primary = false) {
    const b = button(
      parent,
      label,
      async () => {
        if (b.disabled) return;
        b.disabled = true;
        error.textContent = '';
        const extra = ['dice.roll', 'dice.bid', 'dice.open'].includes(type)
          ? { roundId: d.roundId, expectedRoundRevision: d.revision }
          : {};
        try {
          await send(type, payload(), extra);
        } catch (e) {
          error.textContent = messages[e.code] ?? '操作未完成，请重试。';
        } finally {
          b.disabled = type === 'dice.start' && candidates.filter(selected).length < 2;
        }
      },
      primary
    );
    return b;
  }

  const table = add(card, 'div', 'cup-table');
  const bubble = add(table, 'div', 'cup-bubble');
  bubble.setAttribute('role', 'status');
  if (last) {
    add(bubble, 'span', '', name(last.actor) + '　' + last.count + ' ×');
    die(bubble, last.face);
  } else {
    bubble.textContent = active
      ? '摇盅中 · ' + d.ready.length + ' / ' + d.players.length
      : d.result
        ? d.result.reason
        : '准备开局';
    if (d.phase === 'bidding') bubble.textContent = '轮到' + name(d.turn) + '首叫';
  }

  const grid = add(table, 'div', 'cup-seats');
  const members = d.players ?? candidates;
  const ownHand = active && members.includes(self.memberId) && (d.hand ?? self.hand);
  let ownSeat,
    tally = 0;
  for (const [i, id] of members.entries()) {
    const seat = add(grid, 'div', 'cup-seat');
    if (!d.players) seat.hidden = !selected(id);
    add(seat, 'div', 'cup-mat');
    const hand = add(seat, 'div', 'cup-hand');
    const cup = add(seat, 'div', 'cup-shell');
    cup.setAttribute('aria-hidden', 'true');
    add(cup, 'div', 'cup-body');
    add(cup, 'div', 'cup-rim');
    const label = add(seat, 'b', 'cup-name', name(id));
    const result = d.result?.cups?.find((c) => c.id === id);
    if (result && last) {
      for (const face of result.hand) {
        const hit = result.contribution > 0 && (face === last.face || (!d.broken && face === 1));
        die(hand, face, hit ? 'hit' : 'miss');
      }
      const detail = add(seat, 'span', 'cup-score', result.kind + '　+' + result.contribution);
      detail.hidden = true;
      const delay = d.endedAt + 200 + i * 540 - (snapshot.serverTime ?? Date.now());
      const reveal = () => {
        seat.classList.add('is-revealed');
        detail.hidden = false;
        tally += result.contribution;
        bubble.firstChild.textContent = tally + ' / ' + last.count + '　';
        if (i === members.length - 1 && members.length === 2) {
          const winner = members.find((player) => !d.result.losers.includes(player));
          const winnerLabel = grid.children[members.indexOf(winner)]?.querySelector('.cup-name');
          if (winnerLabel) winnerLabel.prepend('🏆 ');
        }
      };
      if (delay > 0) state.timers.push(setTimeout(reveal, delay));
      else reveal();
    } else if (id === self.memberId && ownHand) {
      ownSeat = seat;
      ownHand.forEach((n) => die(hand, n));
      seat.classList.toggle('is-peeking', state.peek);
    }
    if (active && d.event?.type === 'roll' && d.event.actor === id) {
      const age = Math.max(0, (snapshot.serverTime ?? Date.now()) - d.event.at);
      if (age < 950) {
        seat.style.setProperty('--shake-delay', -age + 'ms');
        seat.classList.add('is-shaking');
      }
    }
    if (id === d.turn) label.classList.add('current');
  }

  const foot = add(card, 'div', 'cup-controls');
  if (active) {
    const status = add(foot, 'div', 'cup-status');
    add(status, 'span', '', d.phase === 'rolling' ? '等待摇盅' : '轮到' + name(d.turn) + '叫骰');
    if (d.deadline)
      add(status, 'span', '', '截止 ' + new Date(d.deadline).toLocaleTimeString('zh-CN', { hour12: false }));
    if (ownSeat) {
      const peek = button(foot, state.peek ? '收骰' : '看我的骰', () => {
        state.peek = !state.peek;
        ownSeat.classList.toggle('is-peeking', state.peek);
        peek.textContent = state.peek ? '收骰' : '看我的骰';
        peek.setAttribute('aria-pressed', state.peek);
      });
      peek.setAttribute('aria-pressed', state.peek);
    }
    if (d.phase === 'rolling' && members.includes(self.memberId) && !d.ready.includes(self.memberId))
      command(foot, '摇盅', 'dice.roll', undefined, true);
    if (d.phase === 'bidding' && d.turn === self.memberId) renderPicker(foot, last, state, command);
  }
  if (d.result) {
    add(foot, 'h3', '', d.phase === 'cancelled' ? '本局取消' : '本局结果');
    add(foot, 'p', '', d.result.reason);
    if (d.result.losers.length) add(foot, 'p', '', '输家 · ' + d.result.losers.map(name).join('、'));
  }
  if (last || d.phase === 'bidding') {
    const details = add(foot, 'details', 'cup-history');
    add(details, 'summary', '', '叫骰记录与规则');
    const list = add(details, 'ol');
    for (const b of d.publicBids) add(list, 'li', '', name(b.actor) + '叫 ' + b.count + ' 个 ' + b.face);
    add(
      details,
      'p',
      '',
      d.broken ? '本局已叫过 1，1 只计本点。' : '本局尚未叫 1，普通骰型中的 1 可替代其他点数。'
    );
  }
  if (resultOnly) return;
  const queued = d.queue.includes(self.memberId);
  if (d.queue.length) add(foot, 'p', '', '下局报名 · ' + d.queue.map(name).join('、'));
  if (snapshot.members.length > 1 || queued)
    command(foot, queued ? '取消下局报名' : '加入下一局', 'dice.queue', () => ({ join: !queued }));
  if (!active) {
    const picker = add(foot, 'fieldset', 'cup-participants');
    const legend = add(picker, 'legend', '', '本局参与者');
    const start = command(foot, d.roundId ? '再来一局' : '玩 067', 'dice.start',
      () => ({ players: candidates.filter(selected) }), true);
    const refresh = () => {
      const count = candidates.filter(selected).length;
      legend.textContent = count < 2 ? '至少选择 2 人' : '已选 ' + count + ' 人';
      start.disabled = count < 2;
    };
    for (const [index, id] of candidates.entries()) {
      const label = add(picker, 'label');
      const input = add(label, 'input');
      Object.assign(input, { type: 'checkbox', checked: selected(id), disabled: id === self.memberId });
      label.append(name(id) + (companions[id] ? '（佳丽）' : '（顾客）'));
      input.onchange = () => {
        state.choices.set(id, input.checked);
        if (!d.players) grid.children[index].hidden = !input.checked;
        refresh();
      };
    }
    refresh();
  }
  foot.append(error);
}
