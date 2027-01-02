// The seat and time window are shared by the renderer and the room's voice gate.
export const exitDuration = slot => 6600 + Math.floor((slot - 1) / 2) * 2200;

// A guest can prepare their private greeting during their own toast. The public
// camera still follows the remaining toasts and the guide's departure.
export function voiceSeat(snap, now, prepareToast = false) {
  const {toast, self, sofa} = snap;
  if (!self?.companionId || self.journey !== 'seated') return null;
  if (toast) {
    const turn = toast.turns?.find(t => t.memberId === self.memberId && t.speaker === self.companionId);
    if (!turn?.greetingAt || snap.show || snap.presentation || snap.preparation) return null;
    const start = prepareToast ? (turn.startsAt ?? turn.greetingAt) : turn.greetingAt;
    if (now < start) return null;
    return {id:toast.id, speaker:self.companionId, start, greetingAt:turn.greetingAt, listenAt:turn.endsAt};
  }
  const step = sofaWindow(snap,now);
  if (!step || step.phase === 'watch' || self.chosenAt > sofa.startsAt) return null;
  return {id:sofa.id, speaker:self.companionId, start:sofa.startsAt, listenAt:sofa.startsAt};
}

export function sofaWindow(snap, now) {
  const {sofa, self, dice, party, show, presentation, preparation, toast} = snap;
  if (!sofa || now < sofa.startsAt || toast || show || presentation || preparation ||
      self.journey !== 'seated' || ['rolling','bidding'].includes(dice?.phase) ||
      party?.round?.deadline || now < dice?.endedAt + 5000 || now < party?.round?.since + 5000) return null;
  const start = sofa.startsAt + exitDuration(sofa.slot);
  if (now < start) return {phase:'exit', start:sofa.startsAt, end:start, slot:sofa.slot, id:sofa.id};
  if (!self.companionId || self.chosenAt > sofa.startsAt) return {phase:'watch', id:sofa.id};
  return {phase:'chat', id:sofa.id, speaker:self.companionId, start};
}

export function recentSolo(self, now) {
  const result = self.actionReturn ?? self.soloReturn;
  return result && now >= result.endedAt && now - result.endedAt < 120000 ? result : undefined;
}

// Only the requesting seat has the private event id.
export function requestedActivity(snap, round, speaker = snap?.self?.companionId) {
  const show = snap?.show;
  if (!speaker || snap?.sofa?.id !== round || snap.self?.journey !== 'seated' || snap.self.companionId !== speaker) return;
  const id = snap.self.voiceActionId;
  if (id) return [show,snap.toast].find(event => event?.id === id);
}

// A private call may start before a pairing or after the toast. Never talk
// over a shared activity. The server rechecks the same window at commit.
export function hostessWindow(snap, now, offerAt) {
  if (!snap?.table || now < snap.table.endsAt || snap.self.journey !== 'seated' ||
      snap.toast || snap.show || snap.presentation || snap.preparation || snap.showQueued ||
      ['rolling','bidding'].includes(snap.dice?.phase) || snap.party?.round?.deadline ||
      now < snap.dice?.endedAt + 5000 || now < snap.party?.round?.since + 5000 ||
      (snap.sofa && now < snap.sofa.startsAt + exitDuration(snap.sofa.slot))) return false;
  return offerAt === undefined || (Number.isSafeInteger(offerAt) && !snap.self.companionId &&
    snap.self.castOffer?.startsAt === offerAt && now >= offerAt);
}

export const hostessApproachMs = 1650;

// Availability only. Automatic calls additionally require a fresh page opt-in.
export const hostessPolicy = Object.freeze({auto:true,roomMemory:true});

export const hostessNotice = '阿里云百炼处理语音，服务动作全房可见。'+
  (hostessPolicy.roomMemory ? '安姐只在本包厢记住您告诉她的称呼、偏好和提醒，可要求忘记，离房清除。' :
    '称呼和偏好只记到挂断，已安排的服务和提醒保留，可要求忘记。')+
  '首次静默 8 秒、交谈后静默 30 秒或满 5 分钟结束，可随时挂断。';
