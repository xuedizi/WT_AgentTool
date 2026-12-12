import { VoiceSession } from '../src/voice.js';
import { api } from '../src/room-client.js';

async function selectedRoute(pc) {
  try {
    const stats = await pc.getStats();
    const reports = [...stats.values()];
    const transport = reports.find((row) => row.type === 'transport' && row.selectedCandidatePairId);
    const pair =
      stats.get(transport?.selectedCandidatePairId) ||
      reports.find((row) => row.type === 'candidate-pair' && row.nominated && row.state === 'succeeded');
    const types = [
      stats.get(pair?.localCandidateId)?.candidateType,
      stats.get(pair?.remoteCandidateId)?.candidateType
    ];
    if (types.includes('relay')) return 'relay';
    if (types.every(Boolean)) return 'direct';
  } catch {
    /* Some browsers limit access to ICE statistics. */
  }
  return null;
}

export function mountVoice(container, roomId, memberId) {
  const controls = document.createElement('section');
  controls.className = 'voice-controls';
  const heading = document.createElement('h3');
  heading.textContent = '真人语音';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  controls.append(heading, status);
  container.append(controls);

  function button(label, action) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.onclick = action;
    controls.append(node);
    return node;
  }

  let micWarning = '';
  const media = new VoiceSession({
    onStatus: ({ text }) => {
      status.textContent = micWarning ? micWarning + ' · ' + text : text;
    }
  });
  let transport,
    session,
    disposed = false,
    wanted = false,
    openingMic = false;
  let generation = 0,
    micGeneration = 0;
  let retryTimer,
    retryCount = 0;
  const listen = button('收听', () => {
    wanted = true;
    retryCount = 0;
    void join();
  });
  const mic = button('开麦', toggleMic);
  button('恢复声音', () => media.resume());
  const label = document.createElement('label');
  const volume = document.createElement('input');
  volume.type = 'range';
  volume.min = 0;
  volume.max = 100;
  volume.value = media.volume * 100;
  volume.oninput = () => media.setVolume(Number(volume.value) / 100);
  label.append('真人音量', volume);
  controls.append(label);
  status.textContent = '语音未开启';

  function reset() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    ++generation;
    session = null;
    media.listening = false;
    for (const id of media.peers.keys()) media.closePeer(id);
  }

  async function join() {
    if (session) transport?.({ type: 'voice.leave', fromSession: session });
    reset();
    if (disposed || !wanted) return;
    if (!isSecureContext || !media.PeerConnection) {
      status.textContent = '语音需要 HTTPS 或 localhost，以及支持 WebRTC 的浏览器';
      return;
    }
    if (!transport) {
      status.textContent = '等待包厢连接';
      return;
    }
    const current = generation;
    try {
      const config = await api('/rooms/' + encodeURIComponent(roomId) + '/ice');
      if (generation !== current) return;
      media.iceServers = config.iceServers;
      media.rtcOptions = { iceTransportPolicy: config.iceTransportPolicy || 'all' };
      session = crypto.randomUUID();
      transport({ type: 'voice.join', session });
      media.listening = true;
      listen.textContent = '重新连接语音';
      media.report();
    } catch {
      if (current === generation) status.textContent = '语音配置获取失败，请重新收听';
    }
  }

  function releaseMic() {
    ++micGeneration;
    media.stream?.getTracks().forEach((track) => track.stop());
    media.stream = null;
    media.active = false;
    for (const { sender } of media.peers.values()) void sender?.replaceTrack(null).catch(() => {});
    mic.textContent = '开麦';
  }

  async function toggleMic() {
    if (openingMic || disposed) return;
    if (media.stream) {
      releaseMic();
      media.report();
      return;
    }
    if (!wanted) {
      wanted = true;
      void join();
    }
    const request = ++micGeneration;
    micWarning = '';
    openingMic = true;
    mic.disabled = true;
    status.textContent = '等待麦克风授权';
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false
      });
      if (disposed || !wanted || request !== micGeneration) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      media.stream = stream;
      media.active = true;
      for (const { sender } of media.peers.values()) await sender?.replaceTrack(stream.getAudioTracks()[0]);
      if (request !== micGeneration) return;
      mic.textContent = '静音';
      media.report();
    } catch (err) {
      if (request !== micGeneration) return;
      releaseMic();
      micWarning = err.name === 'NotAllowedError' ? '麦克风权限被拒绝' : '麦克风不可用';
      status.textContent = micWarning + '，仍可仅收听';
    } finally {
      openingMic = false;
      mic.disabled = false;
    }
  }

  function reportAttempt(peer, status) {
    if (peer.reported.has(status)) return;
    peer.reported.add(status);
    // Obtain only the route category. Keep delivery off the media path and
    // preserve event order even when the first HTTP request is delayed.
    const route = status === 'connected' ? selectedRoute(peer.pc) : null;
    peer.reporting = peer.reporting
      .then(async () => {
        await api('/rooms/' + encodeURIComponent(roomId) + '/voice-metrics', 'POST', {
          peerId: peer.memberId,
          attemptId: peer.attemptId,
          status,
          route: await route
        });
      })
      .catch(() => {});
  }

  function peerStateChanged(peer) {
    if (disposed || !wanted) return;
    const interrupted = (pc) =>
      [pc.connectionState, pc.iceConnectionState].some(
        (state) => state === 'failed' || state === 'disconnected'
      );
    if (!interrupted(peer.pc)) {
      if (peer.pc.connectionState === 'connected') reportAttempt(peer, 'connected');
      media.report();
      return;
    }
    const failed = [peer.pc.connectionState, peer.pc.iceConnectionState].includes('failed');
    if (failed) reportAttempt(peer, 'failed');
    if (retryCount >= 3) {
      status.textContent = '语音连接失败，可点击“重新连接语音”再试';
      return;
    }
    status.textContent = '语音连接中断，正在重试…';
    if (retryTimer !== undefined) return;
    const current = generation;
    retryTimer = setTimeout(
      () => {
        retryTimer = undefined;
        if (current !== generation || !transport || !wanted || disposed) return;
        if (![...media.peers.values()].some((item) => interrupted(item.pc))) return;
        retryCount++;
        void join();
      },
      failed ? 1000 * 2 ** retryCount : 8000
    );
  }

  async function signal(message) {
    if (!session || message.toSession !== session || disposed) return;
    const { from, fromSession, type } = message;
    if (type === 'voice.replaced') {
      wanted = false;
      reset();
      releaseMic();
      listen.textContent = '收听';
      status.textContent = '语音已切换到另一个页面';
      return;
    }
    if (!from || !fromSession || from === memberId) return;
    let peer = media.peers.get(from);
    if (type === 'voice.left') {
      if (peer?.remoteSession === fromSession) media.closePeer(from);
      media.report();
      return;
    }
    const current = session;
    const live = () => session === current && media.peers.get(from) === peer;
    async function sendDescription(description) {
      if (!live()) return;
      await peer.pc.setLocalDescription(description);
      await media.gather(peer.pc);
      if (live())
        transport?.({
          type: 'voice.signal',
          fromSession: current,
          to: from,
          toSession: fromSession,
          sdp: peer.pc.localDescription.toJSON()
        });
    }
    try {
      if (type === 'voice.peer') {
        if (peer?.remoteSession === fromSession) return;
        media.closePeer(from);
        peer = media.makePeer(from, fromSession, memberId > from);
        Object.assign(peer, {
          memberId: from,
          attemptId: crypto.randomUUID(),
          reported: new Set(),
          reporting: Promise.resolve()
        });
        reportAttempt(peer, 'started');
        peer.pc.onconnectionstatechange = () => peerStateChanged(peer);
        peer.pc.oniceconnectionstatechange = () => peerStateChanged(peer);
        if (memberId < from) await sendDescription(await peer.pc.createOffer());
      } else if (type === 'voice.signal' && peer?.remoteSession === fromSession) {
        const { sdp } = message;
        if (sdp.type === 'offer' && memberId > from && peer.pc.signalingState === 'stable') {
          await peer.pc.setRemoteDescription(sdp);
          if (!live()) return;
          const audio = peer.pc.getTransceivers().find((t) => t.receiver.track.kind === 'audio');
          if (!audio) return;
          audio.direction = 'sendrecv';
          peer.sender = audio.sender;
          await peer.sender.replaceTrack(media.stream?.getAudioTracks()[0] || null);
          if (live()) await sendDescription(await peer.pc.createAnswer());
        } else if (
          sdp.type === 'answer' &&
          memberId < from &&
          peer.pc.signalingState === 'have-local-offer'
        ) {
          await peer.pc.setRemoteDescription(sdp);
        }
      }
    } catch {
      if (live()) status.textContent = '语音协商失败，请重新连接语音';
    }
  }

  return {
    onSignal(message) {
      void signal(message);
    },
    onConnection(send) {
      transport = send;
      retryCount = 0;
      if (wanted) void join();
    },
    update(snapshot) {
      for (const id of media.peers.keys()) {
        if (!snapshot.members.some((member) => member.memberId === id)) media.closePeer(id);
      }
    },
    dispose() {
      disposed = true;
      if (session) transport?.({ type: 'voice.leave', fromSession: session });
      wanted = false;
      reset();
      releaseMic();
      controls.remove();
    }
  };
}
