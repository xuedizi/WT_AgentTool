import { watchSpeaker } from './speaker-activity.js';

const clampVolume = value => Math.max(0, Math.min(1, value));

export class VoiceSession {
  active = false;
  listening = false;
  stream = null;
  peers = new Map();
  volume = .8;
  mixes = new Map();
  monitoring = false;

  constructor({ onStatus, onPlayback = () => {}, onSpeaking = () => {}, onVolumeLimited = () => {} }) {
    this.onStatus = onStatus;
    this.onPlayback = onPlayback;
    this.onSpeaking = onSpeaking;
    this.onVolumeLimited = onVolumeLimited;
    this.PeerConnection = globalThis.RTCPeerConnection;
    this.iceServers = [];
  }

  report() {
    const connected = [...this.peers.values()].filter(p => p.pc ? p.pc.connectionState === 'connected' : !!p.track).length;
    const mode = this.active ? '麦克风已开启' : '仅收听';
    this.onStatus({
      text: connected ? mode + ' · 已连接 ' + connected + ' 位客人'
        : this.listening ? mode + '，等待语音连接' : '语音未连接',
      connected: connected > 0
    });
  }

  reportPlayback() {
    this.onPlayback([...this.peers.values()].filter(peer => peer.blocked).length);
  }

  async play(peer) {
    // A new track or another user gesture supersedes even a pending play().
    const attempt = peer.attempt = {};
    let blocked = false;
    try {
      await peer.audio.play();
    } catch {
      blocked = true;
    }
    if (peer.attempt !== attempt) return;
    peer.blocked = blocked;
    peer.playing = !blocked;
    this.syncMonitor(peer);
    this.reportPlayback();
  }

  setMonitoring(enabled) {
    if (enabled === this.monitoring) return;
    this.monitoring = enabled;
    for (const peer of this.peers.values()) this.syncMonitor(peer);
  }

  syncMonitor(peer) {
    const audible = this.monitoring && peer.playing && !peer.audio.paused &&
      !peer.audio.muted && !peer.track?.muted && (!peer.pc || (peer.pc.connectionState === 'connected' &&
      peer.pc.iceConnectionState !== 'disconnected' && peer.pc.iceConnectionState !== 'failed'));
    if (!audible) {
      peer.stopMonitor?.();
      peer.stopMonitor = null;
    } else if (!peer.stopMonitor && peer.receiver?.getStats) {
      peer.stopMonitor = watchSpeaker(peer.receiver, active => this.onSpeaking(peer.memberId, active));
    }
  }

  detachMonitor(peer) {
    peer.playing = false;
    this.syncMonitor(peer);
    peer.track?.removeEventListener('mute', peer.refresh);
    peer.track?.removeEventListener('unmute', peer.refresh);
    peer.track?.removeEventListener('ended', peer.ended);
    peer.receiver = null;
  }

  clearTrack(peer) {
    peer.attempt = null;
    this.detachMonitor(peer);
    peer.track = null;
    if (peer.audio) {
      peer.audio.onpause = peer.audio.onplaying = null;
      peer.audio.srcObject = null;
      peer.audio.remove();
      peer.audio = null;
    }
    peer.blocked = false;
    this.reportPlayback();
  }

  closePeer(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.cancelRecovery?.();
    if (peer.pc) peer.pc.onicecandidate = peer.pc.ontrack = peer.pc.onconnectionstatechange = peer.pc.oniceconnectionstatechange = null;
    this.clearTrack(peer);
    peer.pc?.close();
  }

  makePeer(id, remoteSession, awaitOffer = false) {
    const pc = new this.PeerConnection({ iceServers: this.iceServers, ...this.rtcOptions });
    const sender = awaitOffer ? null : pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
    const peer = { memberId: id, pc, sender, remoteSession };
    this.peers.set(id, peer);
    if (this.stream && sender) void sender.replaceTrack(this.stream.getAudioTracks()[0]);
    pc.ontrack = ({ track, streams, receiver }) => {
      if (this.peers.get(id) !== peer || track?.readyState === 'ended') return;
      this.attachTrack(peer, track, receiver, streams[0]);
    };
    return peer;
  }

  // Mesh and the isolated SFU adapter share the same playback and mix lifecycle.
  attachTrack(peer, track, receiver, stream) {
    this.detachMonitor(peer);
    peer.refresh = () => this.syncMonitor(peer);
    if (!peer.audio) {
      const audio = peer.audio = document.createElement('audio');
      audio.onpause = audio.onplaying = peer.refresh;
      audio.setAttribute('playsinline', '');
      document.body.append(audio);
    }
    peer.track = track;
    peer.receiver = receiver;
    this.applyMix(peer);
    track?.addEventListener('mute', peer.refresh);
    track?.addEventListener('unmute', peer.refresh);
    peer.ended = () => { if (peer.track === track) this.clearTrack(peer); };
    track?.addEventListener('ended', peer.ended);
    peer.audio.srcObject = stream || new MediaStream([track]);
    void this.play(peer);
  }

  async gather(pc) {
    if (pc.iceGatheringState === 'complete') return;
    await new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', changed);
        resolve();
      };
      const changed = () => { if (pc.iceGatheringState === 'complete') finish(); };
      const timer = setTimeout(finish, 6500);
      pc.addEventListener('icegatheringstatechange', changed);
    });
  }

  setVolume(value) {
    if (!Number.isFinite(value)) return;
    this.volume = clampVolume(value);
    for (const peer of this.peers.values()) this.applyMix(peer);
  }

  setMemberMix(id, patch) {
    const mix = this.mixes.get(id) ?? { volume: 1, muted: false };
    if (Number.isFinite(patch.volume)) mix.volume = clampVolume(patch.volume);
    if (typeof patch.muted === 'boolean') mix.muted = patch.muted;
    this.mixes.set(id, mix);
    this.applyMix(this.peers.get(id));
    return mix;
  }

  applyMix(peer) {
    if (!peer?.audio) return;
    const mix = this.mixes.get(peer.memberId);
    const volume = this.volume * (mix?.volume ?? 1);
    // Some media elements ignore or reject fractional volume. Preserve the mute
    // control even there, and don't let a rejected setter prevent play().
    peer.audio.muted = volume === 0 || !!mix?.muted;
    let limited;
    try {
      peer.audio.volume = volume;
      limited = Math.abs(peer.audio.volume - volume) > .001;
    } catch {
      limited = true;
    }
    if (limited && !this.volumeLimited) {
      this.volumeLimited = true;
      this.onVolumeLimited();
    }
    this.syncMonitor(peer);
  }

  // Preferences belong to a room member, not a transient RTC connection.
  retainMembers(ids) {
    for (const id of this.peers.keys()) if (!ids.has(id)) this.closePeer(id);
    for (const id of this.mixes.keys()) if (!ids.has(id)) this.mixes.delete(id);
  }

  resume() {
    // Start all plays in the click handler, before awaiting any one of them.
    return Promise.all([...this.peers.values()].filter(peer => peer.audio).map(peer => this.play(peer)));
  }
}
