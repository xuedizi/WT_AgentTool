import { randomUUID } from 'node:crypto';
import { roomRoles } from '../src/room-roles.js';
import { sofaWindow } from '../src/sofa.js';
import { createCompanionAgent, createVoiceAgent } from './companion-agent.js';
import { createHostessAgent } from './hostess-agent.js';
import { conversationOnly } from './companion-dialogue.js';

// New calls share the existing per-guest slot and quota circuit breaker.
// Only an explicitly authorised public turn owns a room-wide output sink.
export function startRoomDialogue({call, message, view, snapshot, operations, provider,
  live, current, fail, stages}) {
  const {client,session,reply} = call;
  const {target, binding, scope, mediaSession} = message;
  const shared = call.public = scope === 'public';
  const matches = state => roomRoles(state).some(role => role.id === target && role.binding === binding);
  const valid = () => current() && operations.media?.(mediaSession,shared);
  if (!['private','public'].includes(scope) || message.consent !== true ||
      (shared && message.confirmed !== true) || !valid() || !matches(view)) return fail('seat');
  const room = client.roomId;
  if (shared && stages.has(room)) return fail('busy');
  call.valid = state => valid() && matches(state);
  const slot = view.members.find(m=>m.memberId===view.self.memberId)?.slot;
  const id = shared ? randomUUID() : undefined;
  let broadcast, order = 0, playbackEnd = 0, total = 0, chars = 0;
  let phase = 'connecting', turn = 0, awaiting = false, userAudio = false;
  const send = (type,data) => reply({type:'chat.'+type,session,data});
  function stage(event,data) {
    broadcast?.({type:'chat.stage',id,event,seq:++order,data});
  }
  if (shared) {
    stages.set(room,id);
    call.release = reason => {
      if (stages.get(room)!==id) return;
      stages.delete(room);
      stage(reason==='complete' ? 'end' : 'cancel');
    };
  }
  function timeout(ms,reason='timeout') {
    clearTimeout(call.timer);
    call.timer=setTimeout(()=>fail(reason),ms).unref();
  }
  function check() {
    if (!live()) return false;
    try {
      const state=snapshot();
      if (call.valid(state)) return state;
    } catch { /* membership expired */ }
    fail('seat');
    return false;
  }
  function execute() {
    if (!agent.pending || !check()) return;
    try { agent.commit(); } catch { fail('seat'); }
  }
  const hooks = {operations,endChat:()=>fail('paused'),onDeadline:execute};
  const ownCompanion = !shared && target===view.self.companionId;
  let danceCue='';
  const agent = call.agent = shared || (target!=='hostess' && view.self.companionId!==target)
    ? createVoiceAgent({dialogue:conversationOnly(target,shared),prepare:()=>{},onDeadline:execute})
    : target==='hostess' ? createHostessAgent({view,...hooks})
    : createCompanionAgent({speaker:target,socialEnabled:true,...hooks});
  const privateCompanion = !shared && target!=='hostess';
  let topicTurn=0, replyText='';
  call.waiting = true;
  call.open = () => {
    if (phase!=='ready' || !check()) return;
    phase='listening';
    if (shared) {
      broadcast=operations.audience();
      stage('start',{target,slot});
    }
    timeout(shared ? 8000 : target==='hostess' ? 8000 : 60000);
    // Give a caller already speaking time to reach voice detection. No replay
    // on reconnect and no follow-up timer if the caller stays silent.
    if (privateCompanion && call.stream?.prompt) {
      call.idle=setTimeout(()=>{
        if (phase!=='listening' || !check()) return;
        phase='opening';
        call.stream.prompt(true);
      },800).unref();
    }
    send('listening',{id});
  };
  call.played = () => {
    if (shared || !awaiting || !check()) return;
    awaiting=call.awaiting=false;
    execute();
  };
  call.acceptInput = () => {
    if (!valid()) { fail('seat'); return false; }
    if (phase==='reconnecting') return false;
    if (shared && !['listening','speaking'].includes(phase)) return false;
    if (shared && (call.frames = (call.frames || 0)+1)>700) { fail('timeout'); return false; }
    return true;
  };
  function emit(event,data) {
    if (!live()) return;
    if (!valid()) return fail('seat');
    if (event==='ready' && phase==='connecting') {
      phase='ready';
      call.ready=true;
      return send('ready',{route:1,scope,target,id});
    }
    if (event==='reconnecting' && !shared && !call.waiting && check()) {
      clearTimeout(call.idle);
      phase='reconnecting';
      replyText='';
      awaiting=call.awaiting=call.received=userAudio=false;
      danceCue='';
      agent.cancel();
      agent.pause();
      if (!live()) return false;
      timeout(15000);
      send('reconnecting');
      return live();
    }
    if (event==='reconnected' && phase==='reconnecting' && check()) {
      phase='listening';
      timeout(target==='hostess' ? 8000 : 60000);
      return send('reconnected');
    }
    if (call.waiting || phase==='done') return;
    if (event==='speaking') {
      if (!call.received || (shared && phase!=='listening')) return;
      clearTimeout(call.idle);
      replyText='';
      topicTurn=turn;
      if (ownCompanion) {
        const state=check();
        if (!state) return;
        danceCue=!state.showQueued && sofaWindow(state,state.serverTime)?.phase==='chat'
          ? '最新现场状态：开场敬酒已结束，安姐已离席，当前可申请独舞。之前的忙碌结果已失效。若顾客再说“你去跳舞”，这是新的邀请，立即重新调用 dance_solo，不要重复上次的答复。'
          : '';
      }
      phase='speaking';
      call.received=false;
      userAudio=true;
      awaiting=call.awaiting=false;
      agent.speaking();
      timeout(shared ? 20000 : 60000);
      return send('speaking');
    }
    if (event==='thinking' && phase==='speaking') {
      phase='thinking';
      timeout(15000);
      return send('thinking');
    }
    if (event==='cancelAction') {
      agent.cancel();
      if (shared) fail('network');
      return;
    }
    if (event==='reply' && shared && phase!=='thinking') return fail('unclear');
    if (event==='reply' && (phase==='opening' || (userAudio && (phase==='thinking' || phase==='reply')))) {
      if (!check()) return;
      phase='reply';
      replyText='';
      agent.reply();
      call.turn=++turn;
      timeout(30000);
      if (shared) stage('reply');
      else send('reply',turn);
      return;
    }
    if (phase!=='reply') return;
    if (event==='tool') {
      if (!userAudio) return;
      // A routed call can outlive the toast or an earlier sofa round. Bind
      // each new request to the checked round, never refresh a reservation.
      const state=!shared && check();
      if (!state) return;
      try { return agent.prepare(data,state.sofa?.id); } catch { fail('seat'); return; }
    }
    if (event==='text' || event==='audio') {
      if (privateCompanion && event==='text' && typeof data==='string')
        replyText=(replyText+data).slice(-256);
      if (!shared) return send(event,data);
      if (typeof data!=='string') return fail('network');
      if (event==='audio') {
        const bytes=Buffer.byteLength(data,'base64');
        if (!bytes || bytes%2 || (total+=bytes)>24*48000) return fail('network');
        playbackEnd=Math.max(playbackEnd,Date.now())+bytes/48;
      } else if ((chars+=data.length)>2048) return fail('network');
      stage(event,data);
    } else if (event==='done') {
      userAudio=false;
      if (shared) {
        phase='done';
        if (!total && !chars) return fail('unclear');
        // Do not trust an early playback acknowledgement to free the room.
        timeout(Math.max(0,playbackEnd-Date.now())+350,'complete');
      } else {
        if (privateCompanion) {
          if (replyText) agent.dialogue.noteReply(replyText);
          replyText='';
          topicTurn=turn;
        }
        phase='listening';
        awaiting=call.awaiting=true;
        timeout(target==='hostess' ? 30000 : 60000);
        send('done');
      }
    }
  }
  timeout(15000);
  call.limit=setTimeout(()=>fail('timeout'),shared ? 90000 : target==='hostess' ? 300000 : 600000).unref();
  // Short private questions can be filtered as backchannels by semantic VAD.
  // Select detection here, after validating the route, never from client options.
  const dialogue={...agent.dialogue,acousticVad:!shared,canReconnect:!shared};
  if (privateCompanion) {
    dialogue.prompt=()=>agent.dialogue.opening;
    dialogue.rewrite=()=>agent.dialogue.rewrite(topicTurn);
    dialogue.refreshOnSpeech=true;
    dialogue.instructions=()=>agent.dialogue.instructions(topicTurn)+danceCue;
  }
  call.stream=provider(dialogue,emit,fail);
  if (!live()) call.stream.close();
}
