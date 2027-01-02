import { companionDialogue } from './companion-dialogue.js';
import { prepareAction, toolsForCall } from './companion-actions.js';

const spokenWords = line => line.replace(/[\s\p{P}]/gu,'');

// One instance per authorized seat call. The provider gets dialogue only,
// never the room operations, pending reservation or another seat's context.
export function createCompanionAgent({speaker,round,title,recentSolo,socialEnabled,operations,endChat,onDeadline,transfer}) {
  const social = socialEnabled ? {nickname:operations?.myNickname?.()} : null;
  const tools = toolsForCall(socialEnabled,transfer);
  const dialogue = companionDialogue({speaker,title,recentSolo,social,tools});
  const context = {speaker,social,operations,endChat,transfer};
  return createVoiceAgent({
    dialogue, onDeadline,
    prepare:(item,currentRound=round) => operations && prepareAction(item,{...context,round:currentRound}),
    dispose() { if (social) social.nickname = social.question = null; },
    greeting(line,transcript,usable) {
      if (!social) return {greeting:usable && spokenWords(transcript) === spokenWords(line)};
      const valid = usable && spokenWords(transcript).length > 0 && transcript.length <= 48 &&
        !/[\p{Cc}<>@]/u.test(transcript);
      social.asked = valid && !social.nickname;
      return {greeting:valid,...(valid && {caption:transcript})};
    },
    needsOpening(greetingPlayed) {
      if (social && !greetingPlayed) social.asked = false;
      return !social?.asked;
    },
  });
}

// One explicit customer turn buys at most one reservation. Both private
// roles use the same interruption, playback and disconnect semantics.
export function createVoiceAgent({dialogue, onDeadline, prepare, dispose, greeting, needsOpening}) {
  let heardUser = false, userTurn = false, closed = false;
  let pending, deadline;

  function takePending() {
    clearTimeout(deadline);
    const action = pending;
    pending = undefined;
    return action;
  }
  function cancel() {
    userTurn = false;
    takePending()?.cancel();
  }

  return {
    dialogue,
    greeting, needsOpening,
    speaking() {
      cancel();
      heardUser = true;
    },
    reply() {
      // An unsolicited opening or tool follow-up cannot initiate another action.
      userTurn = heardUser;
      heardUser = false;
    },
    pause() {
      heardUser = userTurn = false;
    },
    prepare(item,currentRound) {
      if (closed || pending || !userTurn) return;
      userTurn = false;
      const action = prepare(item,currentRound);
      if (!action || action.result) return action?.result;
      // Refreshing the room while reserving can synchronously end this call.
      if (closed) {
        action.cancel();
        return;
      }
      pending = action;
      // The service rechecks the live seat on both playback and timeout.
      deadline = setTimeout(onDeadline,8000).unref();
      return {status:'reserved',action:item.name};
    },
    get pending() { return Boolean(pending); },
    commit() {
      // Detach before publishing room state, which may pause or close us.
      takePending()?.execute();
    },
    cancel,
    close() {
      closed = true;
      cancel();
      dispose?.();
    }
  };
}
