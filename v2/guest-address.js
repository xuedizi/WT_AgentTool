import { aiEntries } from '../src/aigirl.js';
import { introductions, toastLines } from '../src/lounge-program.js';

export {guestTitle} from '../src/lounge-program.js';

export function address(title, text) {
  return title ? title + '，' + text : text;
}

export function greetingText(title, text) {
  // The shared chorus stays unchanged in the snapshot.
  return title ? text.replace(/^(老板|您)好/, title + '好') : text;
}

export function companionReply(round, title) {
  const speaker = introductions[round?.target];
  if (!speaker || round.phase !== 'result' || !round.task || !round.message ||
      ['超时跳过挑战', '已跳过挑战'].includes(round.message)) return '';
  return speaker.name + ' · ' + address(title, round.message);
}

export function companionOrder(round, memberId, title) {
  if (!round?.task || round.target !== memberId || !introductions[round.king]) return '';
  return introductions[round.king].name + ' · ' + address(title, round.task.text);
}

export function toastDialogue(turn, snapshot, title) {
  const recipient = snapshot.members.find(member => member.memberId === turn.memberId);
  const mine = turn.memberId === snapshot.self.memberId;
  const speaker = turn.speaker === 'hostess' ? '安姐' : introductions[turn.speaker].name;
  const target = mine ? '您' : recipient.slot + ' 号座的客人';
  const text = address(mine ? title : '', turn.speaker === 'hostess' ? toastLines.hostess : toastLines.companion);
  return {
    heading: speaker + '向' + target + '敬酒',
    caption: speaker + (mine ? '' : '（敬 ' + recipient.slot + ' 号座）') + ' · ' + text,
    text
  };
}

// Only offer activities mentioned by someone in this batch.
const interests = {
  ...Object.fromEntries(aiEntries.map(([id,{interest,reason}])=>[id,[interest,reason]])),
  luna: ['唱老歌', '她喜欢老情歌，能陪您唱副歌。'],
  iris: ['摇骰子', '她玩骰子最会唬人，跟她过两招？'],
  coco: ['看热舞', '快歌一响，她就想第一个上场。'],
  beibei: ['挑首歌', '她喜欢和客人一起选歌。']
};

export function guideAdvice(candidates, preference, title) {
  const options = candidates.filter(id => interests[id]).map(id => interests[id][0]);
  const id = candidates.find(id => interests[id]?.[0] === preference);
  const text = id ? '我推荐' + introductions[id].name + '。' + interests[id][1] : '今晚您想怎么放松？';
  return {options, id, text:address(title, text)};
}

const turnMs = 950;
const strideMs = 720;
const fraction = value => Math.min(1, Math.max(0, value));

// Keep the local camera and marks continuous when the guest changes their mind.
export function adviceMotion(cue, time) {
  if (!cue) return {focus:0, amount:0};
  const elapsed = time - cue.start;
  const focus = Math.min(1, cue.from + fraction(Math.min(elapsed, cue.until - cue.start) / turnMs));
  const returning = fraction((time - cue.until) / turnMs);
  const back = fraction(elapsed / strideMs);
  const forward = fraction((time - cue.until - turnMs) / strideMs);
  const reversing = Boolean(cue.prior && back < 1);
  return {
    focus:focus * (1 - returning),
    id:reversing ? cue.prior : cue.id,
    amount:reversing ? cue.amount * (1 - back) : cue.id ? forward : 0,
    walking:reversing || Boolean(cue.id && forward > 0 && forward < 1)
  };
}

export function beginAdvice(batch, previous, id, start) {
  const before = adviceMotion(previous?.batchId === batch.id ? previous : null, start);
  return {
    batchId:batch.id, start, id, from:before.focus,
    prior:before.amount > 0 ? before.id : null, amount:before.amount,
    until:Math.min(start + (id ? 7500 : 6500), batch.expiresAt - turnMs)
  };
}
