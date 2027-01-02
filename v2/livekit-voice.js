import { loadScript } from '../src/engine-loader.js';

const sdkUrl = '/vendor/livekit-2.26.3.js';
const sdkTimeout = 30000;
const loadSDK = () => loadScript(sdkUrl, {timeoutMs:sdkTimeout});

// The loader shares pending downloads. Entry may be cancelled before a room exists.
export function prepareVoice() {
  if (!globalThis.LivekitClient) void loadSDK().catch(() => {});
}

// Only the room server issues a media session and selects the signaling endpoint.
export function createVoiceTransport(media, {memberId, notify, listening, resetInput, interrupted}) {
  let send, current, disposed = false;
  let members = new Set();

  function clearOutputs() {
    for (const id of media.peers.keys()) media.closePeer(id);
  }

  function stop() {
    const old = current;
    current = null;
    media.listening = false;
    clearOutputs();
    if (!old) return;
    clearTimeout(old.timer);
    old.room?.removeAllListeners();
    const closing = old.room?.disconnect(false);
    closing?.catch(() => {});
    return closing;
  }

  function fail(text,reason) {
    if (reason) console.warn('LiveKit',reason);
    if (current?.session) send?.({type:'voice.leave', fromSession:current.session});
    stop();
    resetInput();
    notify(text, 'failed');
  }

  function cancelPending() {
    if (current && !current.connected && !current.downgrade) fail('语音已暂停，可重新收听');
  }
  function visibility() {
    if (document.hidden) cancelPending();
  }
  globalThis.document?.addEventListener?.('visibilitychange',visibility);

  // Hold the previous grant during backoff. The server checks ownership before
  // replacing it, so a retry cannot take the room back from another page.
  function problem(entry, stage, retryable=true) {
    if (entry !== current) return;
    // Never include exceptions, URLs, tokens, identities or room details.
    console.warn('LiveKit', stage, entry.retried ? 'retry' : 'initial');
    if (!retryable || entry.downgrade || entry.retried || !send || globalThis.document?.hidden)
      return fail('语音连接失败，请重新收听');
    stop();
    const next = current = {mode:entry.mode,session:entry.session,retried:true,waiting:true,map:new Map()};
    notify('正在恢复语音连接…', 'retry');
    next.timer = setTimeout(() => {
      if (next !== current) return;
      if (globalThis.document?.hidden) return cancelPending();
      next.waiting=false;
      prepare(next);
    },1000);
  }

  function request(entry) {
    if (current !== entry) return;
    if (globalThis.document?.hidden && !entry.downgrade) return cancelPending();
    clearTimeout(entry.timer);
    const previous = entry.session;
    entry.session = crypto.randomUUID();
    entry.stage = 'authorization';
    notify('正在加入包间语音…', 'joining');
    entry.timer = setTimeout(() => problem(entry,entry.stage+'-timeout',entry.stage!=='publish'),25000);
    send({type:'voice.sfu.join', session:entry.session, mode:entry.mode, previous});
  }

  function prepare(entry) {
    if (globalThis.LivekitClient?.Room) return request(entry);
    notify('正在准备语音…', 'preparing');
    // A browser without link preload can leave a script pending indefinitely.
    entry.timer=setTimeout(()=>problem(entry,'sdk-timeout'),sdkTimeout+1000);
    loadSDK().then(() => {
      if (globalThis.LivekitClient?.Room) request(entry);
      else problem(entry,'sdk-invalid',false);
    },error => problem(entry,error.message==='脚本加载超时'?'sdk-timeout':'sdk-load'));
  }

  function join(mode, manual = false) {
    // Backgrounding an established call releases the mic but keeps listening.
    // This one-way permission downgrade must never publish or start a retry.
    const downgrade = mode==='listen' && current?.mode==='mic' && current.connected && globalThis.document?.hidden;
    if (disposed || (globalThis.document?.hidden && !downgrade)) return;
    if (!send) return fail('等待包厢连接，请连接后重新收听');
    if (current?.mode === mode && !current.connected) return;
    const previous = manual ? undefined : current?.session;
    stop();
    const entry = current = {mode,session:previous,downgrade,map:new Map()};
    prepare(entry);
  }

  // Reconcile the authoritative roster with SDK state. Neither track arrival
  // nor an identity on its own is sufficient to start playback.
  function reconcile(entry) {
    if (current !== entry || !entry.connected) return;
    const active = new Map();
    for (const participant of entry.room.remoteParticipants.values()) {
      const id = entry.map.get(participant.identity);
      for (const pub of participant.audioTrackPublications.values()) {
        const allowed = !!id && id !== memberId && members.has(id) && pub.source === 'microphone';
        if (pub.isDesired !== allowed) pub.setSubscribed(allowed);
        if (allowed && pub.isSubscribed && !pub.isMuted && pub.track?.mediaStreamTrack.readyState === 'live')
          active.set(id,pub.track);
      }
    }
    for (const [id,peer] of media.peers) {
      if (active.get(id) !== peer.remote) media.closePeer(id);
    }
    for (const [id,remote] of active) {
      if (media.peers.has(id)) continue;
      const peer = {memberId:id, remote};
      media.peers.set(id, peer);
      media.attachTrack(peer, remote.mediaStreamTrack, {getStats:() => remote.getRTCStatsReport()});
    }
    media.report();
  }

  async function connect(entry, {url,token,red,ice}) {
    if (entry.started) return;
    entry.started = true;
    try {
      entry.stage = 'signaling';
      const {Room, RoomEvent, Track} = globalThis.LivekitClient;
      const room = entry.room = new Room({disconnectOnPageLeave:true, stopLocalTrackOnUnpublish:false});
      room.on(RoomEvent.SignalConnected, () => {
        if (current === entry && entry.stage === 'signaling') entry.stage='media';
      });
      for (const event of ['TrackPublished','TrackSubscribed','TrackUnsubscribed','TrackUnpublished',
        'ParticipantDisconnected','TrackMuted','TrackUnmuted','ParticipantConnected']) {
        room.on(RoomEvent[event], () => queueMicrotask(() => reconcile(entry)));
      }
      room.on(RoomEvent.Reconnecting, () => {
        if (current !== entry) return;
        entry.connected = false;
        interrupted?.();
        clearOutputs();
        if (current === entry) notify('语音重连中…','retry');
      });
      room.on(RoomEvent.Reconnected, () => {
        if (current !== entry) return;
        entry.connected = true;
        listening(entry.session);
        reconcile(entry);
      });
      room.on(RoomEvent.Disconnected, () => {
        if (current !== entry) return;
        if (entry.established) fail('语音已断开，请重新收听','disconnected');
        else if (entry.stage==='publish') problem(entry,'publish',false);
        // The SDK may emit Disconnected before rejecting connect(). Let the
        // rejection classify a denied credential instead of retrying blindly.
        else entry.disconnected=true;
      });
      await room.connect(url, token, {autoSubscribe:false, rtcConfig:ice ?? {iceServers:[]}});
      if (current !== entry) return room.disconnect(false);
      if (entry.disconnected) return problem(entry,entry.stage);
      if (entry.mode === 'mic') {
        entry.stage = 'publish';
        const track = media.stream?.getAudioTracks()[0];
        if (!track || track.readyState === 'ended') throw Error('No microphone');
        await room.localParticipant.publishTrack(track,{
          source:Track.Source.Microphone, dtx:false, red, audioPreset:{maxBitrate:32000}
        });
      }
      if (current !== entry) return room.disconnect(false);
      clearTimeout(entry.timer);
      entry.downgrade = false;
      entry.established = entry.connected = media.listening = true;
      listening(entry.session);
      reconcile(entry);
    } catch (error) {
      const cancelled = ['Cancelled','LeaveRequest'].includes(error?.reasonName);
      const denied = error?.reasonName==='NotAllowed' && error.status!==401;
      const stage = error?.reasonName==='NotAllowed' ? 'credential' : entry.stage;
      problem(entry,stage,!entry.established && !cancelled && !denied && entry.stage!=='publish');
    }
  }

  return {
    provider:'LiveKit',
    cancelPending,
    listen() { join(media.active ? 'mic' : 'listen', true); },
    enable() {
      if (!send || disposed) {
        notify('等待包厢连接，请连接后重新开麦');
        return false;
      }
    },
    captureFailed() {
      if (!current && send) join('listen');
    },
    async setTrack(track) {
      if (disposed || !send) {
        if (track) throw Error('Offline');
        return;
      }
      if (track) join('mic');
      else if (current?.mode === 'mic') join('listen');
    },
    resume() {
      void current?.room?.startAudio().catch(() => {});
      return media.resume();
    },
    onConnection(transport) {
      if (disposed) return;
      send = transport;
      if (!send && current) fail('包厢连接中断，恢复后请重新收听','room-offline');
    },
    onSignal(msg) {
      const entry = current;
      if (!entry || (msg.toSession !== entry.session &&
          !(msg.type === 'voice.sfu.closed' && !msg.toSession))) return;
      if (msg.type === 'voice.sfu.closed' || msg.type === 'voice.replaced')
        return fail(msg.type === 'voice.replaced' ? '语音已切换到另一个页面' : '语音服务暂不可用，请稍后重新收听',msg.type);
      if (entry.waiting || !entry.session) return;
      if (msg.type === 'voice.sfu.ready') void connect(entry,msg);
      if (msg.type === 'voice.sfu.roster') {
        entry.map = new Map(msg.roster.map(p => [p.identity,p.memberId]));
        reconcile(entry);
      }
    },
    update(snapshot) {
      members = new Set(snapshot.members.map(p => p.memberId));
      media.retainMembers(members);
      if (current) reconcile(current);
    },
    dispose({keepPreferences=false}={}) {
      disposed = true;
      globalThis.document?.removeEventListener?.('visibilitychange',visibility);
      if (current?.session) send?.({type:'voice.leave', fromSession:current.session});
      const closing = stop();
      media.setMonitoring(false);
      if (!keepPreferences) media.retainMembers(new Set());
      return closing;
    }
  };
}
