import { requestedActivity, hostessWindow, hostessApproachMs } from '../src/sofa.js';
import { microphoneOptions } from './voice-entry.js';
import { createOfferVoice } from './offer-voice.js';

const messages = {
  performing:'互动中，麦克风已静音', resuming:'正在接着聊…',
  opening:'正在申请麦克风权限…', connecting:'正在连接百炼…', ready:'正在听，请直接说话',
  speaking:'正在听您说…', thinking:'正在想怎么回答…', reply:'正在回答…', silent:'没收到有效语音，暂时只显示字幕',
  quota:'免费额度已用完，语音聊天已停止。', forbidden:'请检查免费额度或模型权限，语音聊天已停止。',
  busy:'另一页正在使用语音聊天。', seat:'当前暂时不能语音聊天。', timeout:'本次聊天已结束。',
  mic:'请允许使用麦克风并检查设备。', room:'请先在声音设置里关闭包厢麦克风。',
  network:'语音连接已断开。', unsupported:'此浏览器无法启动语音，请使用支持麦克风的 HTTPS 浏览器。'
};

export function voiceStep(seat, local, now, openings) {
  const state = local.live ?? {};
  const status = state.status || 'offer';
  const first = state.start ?? local.restart ?? seat.start;
  const second = status === 'offer' && now - first >= 40000;
  const start = second ? first + 40000 : first;
  const text = status === 'offer' ? openings?.[second ? 1 : 0] : state.text;
  return {...seat, phase:'voice', start, status, text, message:messages[status],
    active:state.active, sound:state.sound, talking:state.talking || (status === 'offer' && now - start < 5200)};
}

export function createSofaVoice({local, now, paint, voice, speech, title, volume, onHostessEnd}) {
  let send, call, sequence = 0;
  const offer = createOfferVoice({nextSession:()=>++sequence,send:msg=>send?.(msg),voice,paint});
  function soundState() {
    if (!call) return;
    if (!volume()) return 'muted';
    const state = call.context?.state;
    if (state === 'suspended' || state === 'interrupted' || call.sessionAudio?.state === 'interrupted') return 'blocked';
  }
  function resume() {
    const context = call?.context;
    if (context && context.state !== 'running') void context.resume().catch(() => {});
  }
  function syncSound() {
    if (!call || !local.live) return;
    local.live.sound = soundState();
    paint();
  }
  // Keep the same audio route through mic permission and local speech on WebKit.
  function reserveAudio(c) {
    try {
      const audio = navigator.audioSession;
      if (!audio) return;
      const previous = audio.type;
      audio.type = 'play-and-record';
      c.sessionAudio = audio;
      const change = () => {
        if (call !== c) return;
        if (audio.state === 'active') resume();
        syncSound();
      };
      c.releaseAudio = () => {
        audio.removeEventListener('statechange', change);
        if (audio.type === 'play-and-record') audio.type = previous;
      };
      audio.addEventListener('statechange', change);
    } catch { /* Audio Session is optional. */ }
  }
  function display(status, text = '', talking = false) {
    local.live = {start:now(), status, text, talking, active:Boolean(call), sound:soundState(),
      ...(call?.hostess && {hostess:true,offerAt:call.offerAt,message:messages[status]})};
    paint();
  }
  function silence() {
    if (!call) return;
    call.turn = null;
    for (const source of call.sources) source.stop();
    call.sources.clear();
    call.next = 0;
    if (!call.waiting) speech.stop();
  }
  function stop(reason, handoff = false) {
    offer.stop();
    if (!call) return;
    const old = call;
    silence();
    call = null;
    clearTimeout(old.timeout);
    clearTimeout(old.quiet);
    clearTimeout(old.arrival);
    if (old.track) old.track.enabled = false;
    old.input?.disconnect?.();
    old.gain?.disconnect?.();
    clearTimeout(old.resumeTimer);
    old.mic?.disconnect();
    old.mic?.port.close();
    if (handoff) old.track.onended = null;
    else if (old.release) old.release();
    else old.stream?.getTracks().forEach(track => track.stop());
    if (old.context) {
      old.context.onstatechange = null;
      if (!handoff && !old.release) void old.context.close().catch(() => {});
    }
    try { old.releaseAudio?.(); } catch {}
    voice.reserveForChat(false);
    if (!handoff && old.started) send?.({type:'chat.stop', session:old.session});
    local.live = null;
    if (old.hostess) {
      local.hostessNotice = messages[reason] || '';
      onHostessEnd?.(old.waiting ? undefined : reason);
      paint();
    } else if (reason) display(reason);
  }
  async function start(round, entry, hostess=false, offerAt, approachMs=0, retained) {
    function releaseRetained() {
      if (!retained) return;
      retained.stream.getTracks().forEach(track=>track.stop());
      void retained.context.close().catch(()=>{});
    }
    function unavailable(reason) {
      releaseRetained();
      if (!hostess) { entry?.cancel(); return display(reason); }
      local.hostessNotice = messages[reason];
      onHostessEnd?.(reason);
      paint();
    }
    if (call || !send || !local.available || document.hidden) return releaseRetained();
    if (!window.AudioWorkletNode || !navigator.mediaDevices?.getUserMedia) {
      return unavailable('unsupported');
    }
    if (!voice.reserveForChat(true,hostess ? '安姐语音中' : undefined)) return unavailable('room');
    const prepared = retained ?? (hostess ? entry?.borrow(()=>stop()) : entry?.take());
    if (entry && !prepared) {
      voice.reserveForChat(false);
      return unavailable('mic');
    }
    const c = call = {session:++sequence, sources:new Set(), next:0, round, ...prepared, hostess,offerAt,
      waiting:hostess || Boolean(prepared)};
    c.arriveAt = now() + approachMs;
    c.greeting = [];
    if (!hostess) c.title = title();
    if (!c.waiting) speech.stop();
    c.timeout = setTimeout(() => stop('timeout'), 30000);
    display(hostess ? 'connecting' : c.waiting ? 'greeting' : 'opening');
    if (call !== c) return;
    try {
      reserveAudio(c);
      const context = c.context ??= new AudioContext();
      c.gain = context.createGain();
      c.gain.gain.value = volume();
      c.gain.connect(context.destination);
      context.onstatechange = () => {
        if (call !== c) return;
        // A route change can suspend WebKit mid-sentence. Try once while
        // the greeting is still queued, never after leaving the foreground.
        if (c.turn?.greeting && !c.turn.retried && !document.hidden && context.state === 'suspended') {
          c.turn.retried = true;
          resume();
        }
        syncSound();
      };
      resume();
      await context.audioWorklet.addModule(new URL('./sofa-mic.js', import.meta.url));
      if (call !== c) return;
      const stream = c.stream ?? await navigator.mediaDevices.getUserMedia(microphoneOptions);
      if (call !== c) return stream.getTracks().forEach(track => track.stop());
      c.stream = stream;
      resume();
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState !== 'live') return stop('mic');
      c.track = track;
      if (hostess) track.enabled = false;
      if (!c.release) track.onended = () => { if (call === c) stop('mic'); };
      const mic = c.mic = new AudioWorkletNode(context,'sofa-mic',{numberOfOutputs:0, channelCount:1});
      mic.onprocessorerror = () => { if (call === c) stop('unsupported'); };
      mic.port.onmessage = ({data}) => {
        if (call !== c || !c.ready || c.waiting || c.activity || document.hidden) return;
        const audio = btoa(String.fromCharCode(...new Uint8Array(data)));
        if (!send?.({type:'chat.audio',session:c.session,audio})) stop('network');
      };
      const input = c.input = context.createMediaStreamSource(stream);
      if (!hostess) input.connect(mic);
      if (!c.waiting) display('connecting');
      if (call !== c) return;
      c.started = hostess ? send?.({type:'chat.start',session:c.session,role:'hostess',consent:true,
        ...(offerAt !== undefined && {offerAt})}) :
        send?.({type:'chat.start',session:c.session,round,resumeActions:true,social:true,callHostess:true,
        ...(c.title ? {title:c.title} : {}), ...(c.waiting ? {afterGreeting:true, voicedToast:true} : {})});
      if (!c.started) stop('network');
    } catch (err) {
      if (call === c) stop(err.name === 'NotSupportedError' ? 'unsupported' : 'mic');
    }
  }

  function listen(round) {
    const c = call;
    if (!c?.waiting || c.round !== round || c.sources.size || document.hidden) return;
    c.greeted = true;
    if (!c.ready) return;
    if (c.hostess) {
      if (!c.greetingPlayed || c.track.readyState !== 'live' || c.context.state !== 'running') return stop('mic');
      try { c.input.connect(c.mic); } catch { return stop('mic'); }
    }
    if (!send?.({type:'chat.listen',session:c.session,greetingPlayed:!!c.greetingPlayed})) return stop('network');
    c.greeting = [];
    c.waiting = false;
    c.track.enabled = true;
    if (c.hostess) quiet(c,8000);
    resume();
    display('ready', c.hostess ? local.live.text : '');
  }

  function quiet(c,ms) {
    clearTimeout(c.quiet);
    c.quiet = setTimeout(()=>{ if (call === c) stop('timeout'); },ms);
  }

  function advanceGreeting(seat, time) {
    const c = call;
    if (!c?.waiting || c.round !== seat.id || document.hidden) return;
    if (time >= seat.listenAt) {
      // Never start a late greeting or leave a suspended queue blocking the mic.
      if (c.sources.size && soundState() === 'blocked') silence();
      listen(seat.id);
      return;
    }
    if (!seat.greetingAt || time < seat.greetingAt || !c.ready || !c.greeting.length) return;
    playGreeting(c);
  }
  function playGreeting(c) {
    const frames = c.greeting;
    c.greeting = [];
    const turn = c.turn = {greeting:true,done:true};
    resume();
    try {
      for (const data of frames) {
        if (call !== c) return;
        queue(c,turn,data);
      }
    } catch { stop('network'); }
  }

  function finish(c, turn) {
    if (call !== c || c.turn !== turn || !turn.done || c.sources.size) return;
    c.turn = null;
    if (turn.greeting) {
      c.greetingPlayed = true;
      return listen(c.round);
    }
    if (c.hostess) quiet(c,30000);
    display(turn.audible || !volume() ? 'ready' : 'silent', local.live.text);
    if (call === c && Number.isSafeInteger(turn.id))
      send?.({type:'chat.played', session:c.session, turn:turn.id});
  }
  function queue(c, turn, data) {
    const samples = new Int16Array(Uint8Array.from(atob(data), ch => ch.charCodeAt(0)).buffer);
    const context = c.context;
    if (!samples.length || c.next > context.currentTime + 30) return stop('network');
    const buffer = context.createBuffer(1,samples.length,24000);
    const output = buffer.getChannelData(0);
    for (let i=0; i<samples.length; i++) {
      output[i] = samples[i] / 32768;
      if (Math.abs(samples[i]) > 16) turn.audible = true;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(c.gain);
    c.sources.add(source);
    source.onended = () => {
      source.disconnect();
      c.sources.delete(source);
      finish(c, turn);
    };
    c.next = Math.max(context.currentTime + .025, c.next);
    source.start(c.next);
    c.next += buffer.duration;
  }
  function check(step, snapshot) {
    const c = call;
    if (!c) return;
    if (document.hidden) return stop();
    if (c.hostess) {
      if (!hostessWindow(snapshot,now(),c.offerAt)) stop();
      return;
    }
    const activity = requestedActivity(snapshot,c.round);
    if (activity && c.ready && !c.waiting) {
      if (c.activity) {
        if (c.activity !== activity.id || c.resuming) stop();
        return;
      }
      c.activity = activity.id;
      c.track.enabled = false;
      silence();
      local.live = {active:true, status:'performing', start:now()};
      return;
    }
    if (step?.phase !== 'voice' || step.id !== c.round) return stop();
    if (!c.activity || c.resuming) return;
    if (!(snapshot?.self.actionReturn ?? snapshot?.self.soloReturn) || c.track.readyState !== 'live') return stop('seat');
    c.resuming = true;
    local.live = {active:true, status:'resuming', start:now()};
    c.resumeTimer = setTimeout(() => { if (call === c) stop('timeout'); }, 8000);
    if (!send?.({type:'chat.resume',session:c.session,actionId:c.activity})) stop('network');
  }
  function onChat(message) {
    if (offer.onChat(message)) return;
    const {type, session, reason, data, blocked} = message;
    if (type === 'chat.available') {
      if (blocked) offer.stop(blocked);
      local.available = !blocked;
      local.mode ??= blocked ? 'preset' : 'voice';
      if (blocked && call) return stop(blocked);
      if (blocked && local.mode === 'voice' && !local.paused) return display(blocked);
      paint();
      return;
    }
    const c = call;
    if (!c || c.session !== session) return;
    if (type === 'chat.hostess' && !c.hostess && c.ready && !c.waiting && !c.activity) {
      if (document.hidden || c.track.readyState !== 'live' || !c.track.enabled) return stop();
      const {stream,context} = c;
      stop(undefined,true);
      local.paused = true;
      local.hostessNotice = '';
      // Keep the authorized device, discard the old worklet and all queued PCM.
      void start('hostess',undefined,true,undefined,hostessApproachMs,{stream,context});
      return;
    }
    if (type === 'chat.end') {
      if (reason === 'quota' || reason === 'forbidden') local.available = false;
      if (reason === 'paused' && !c.hostess) {
        local.paused = true;
        stop();
        return paint();
      }
      return stop(reason);
    }
    if (c.activity) {
      if (type !== 'chat.resumed' || !c.resuming || data !== c.activity) return;
      if (document.hidden || c.track.readyState !== 'live') return stop();
      clearTimeout(c.resumeTimer);
      c.activity = null;
      c.resuming = false;
      c.track.enabled = true;
      resume();
      return display('ready');
    }
    if (type === 'chat.greeting' && c.waiting && !c.ready) {
      if (c.greeting.length >= 160) return stop('network');
      c.greeting.push(data);
      return;
    }
    if (type === 'chat.ready') {
      if (c.ready) return;
      clearTimeout(c.timeout);
      c.timeout = setTimeout(() => { if (call === c) stop('timeout'); }, c.hostess ? 300000 : 600000);
      c.ready = true;
      if (c.waiting) {
        if (!data?.greeting) c.greeting = [];
        else if (data.caption) local.live.greetingCaption = data.caption;
        if (c.hostess) {
          if (!c.greeting.length || !data?.caption) return stop('network');
          const greet = () => {
            if (call !== c) return;
            if (document.hidden) return stop();
            display('reply',data.caption,true);
            if (call === c) playGreeting(c);
          };
          const wait = c.arriveAt - now();
          if (wait > 0) c.arrival = setTimeout(greet,wait);
          else greet();
          return;
        }
        if (c.greeted) listen(c.round);
        else paint();
        return;
      }
      display('ready');
    } else if (c.waiting) return;
    else if (type === 'chat.speaking') {
      if (c.hostess) quiet(c,30000);
      silence();
      display('speaking');
    } else if (type === 'chat.thinking') display('thinking');
    else if (type === 'chat.reply') {
      silence();
      c.turn = {id:data};
      display('reply');
    } else if (c.turn && type === 'chat.text') {
      local.live.text = (local.live.text + data).slice(-160);
    } else if (c.turn && type === 'chat.audio') {
      if (!local.live.talking) {
        local.live.talking = true;
        resume();
      }
      try { queue(c,c.turn,data); } catch { stop('network'); }
    } else if (c.turn && type === 'chat.done') {
      c.turn.done = true;
      finish(c,c.turn);
    }
  }
  return {
    start, stop, onChat, resume, listen, advanceGreeting, offer,
    hostess(entry,offerAt,approachMs) {
      if (offerAt !== undefined && (!entry?.ready || !entry.hostess)) return;
      offer.stop();
      local.hostessNotice = '';
      return start('hostess',entry,true,offerAt,approachMs);
    },
    check,
    setVolume(v) {
      if (!call?.gain) return;
      call.gain.gain.value = v;
      if (v) resume();
      syncSound();
    },
    connection(fn) {
      send = fn;
      if (!fn) {
        local.available = false;
        stop('network');
      }
    }
  };
}
