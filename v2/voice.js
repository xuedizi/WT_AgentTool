import { microphoneStartFailure, mountSoundCheck } from './sound-check.js';
import { VoiceSession } from '../src/voice.js';
import { createVoiceTransport } from './voice-transport.js';

export function mountVoice(container, roomId, memberId, {onSpeaking, onVolumeLimited} = {}) {
  const controls = document.createElement('section');
  controls.className = 'voice-controls';
  const heading = document.createElement('h3');
  heading.textContent = '真人语音';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const playback = document.createElement('p');
  playback.className = 'playback-warning';
  playback.setAttribute('role', 'alert');
  playback.hidden = true;
  controls.append(heading, status, playback);
  container.append(controls);

  function button(label, action) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.onclick = action;
    controls.append(node);
    return node;
  }

  let micWarning = '', router, duck=1, connectionStatus='';
  let visible=false;
  const speakers=new Set();
  const media = new VoiceSession({
    onSpeaking(id,active) {
      if (active) speakers.add(id); else speakers.delete(id);
      if (visible) onSpeaking?.(id,active);
    },
    onVolumeLimited() {
      limitation.textContent = '请用系统音量，设为 0% 可静音。';
      onVolumeLimited?.();
    },
    onPlayback: blocked => {
      playback.hidden = recover.hidden = !blocked;
      playback.textContent = blocked ? blocked + ' 路语音播放受阻' : '';
    },
    onStatus: ({ text, connected }) => {
      if (connectionStatus) return;
      if (transport.provider && media.listening && !connected)
        text=media.active ? '包间开麦' : '已关麦 · 只听';
      status.textContent = router && micWarning ? micWarning : micWarning ? micWarning + ' · ' + text : text;
    }
  });
  let reserved = false, disposed = false, openingMic = false, micGeneration = 0;
  const transport = createVoiceTransport(media, {
    roomId, memberId,
    notify(text,stage) {
      connectionStatus=stage ? text : '';
      status.textContent = text;
      if (stage) router?.progress(text,stage);
    },
    listening: (session) => {
      connectionStatus='';
      listen.textContent = '重新连接语音';
      if (session) router?.connected(session);
    },
    interrupted: () => router?.lost(),
    resetInput() {
      router?.lost();
      releaseMic();
      listen.textContent = '收听';
    }
  });
  if (transport.provider) {
    heading.textContent = '真人语音 · ' + transport.provider;
    const notice = document.createElement('p');
    notice.textContent = '语音经服务器转发，开麦后同房成员可听。';
    controls.insertBefore(notice,status);
  }
  const listen = button('收听', () => transport.listen());
  const mic = button('开麦', toggleMic);
  const recover = button('恢复声音', () => transport.resume());
  recover.className = 'recover-voice';
  recover.hidden = true;
  const label = document.createElement('label');
  const volume = document.createElement('input');
  volume.setAttribute('aria-label', '真人音量');
  volume.type = 'range';
  volume.min = 0;
  volume.max = 100;
  volume.value = media.volume * 100;
  volume.oninput = () => media.setVolume(duck * Number(volume.value) / 100);
  label.append('真人音量', volume);
  const limitation = document.createElement('p');
  controls.append(label, limitation);
  const check = mountSoundCheck(controls);
  const stopHiddenTest = () => {
    if (document.hidden || !container.open) check.stop();
  };
  container.addEventListener?.('toggle', stopHiddenTest);
  document.addEventListener?.('visibilitychange', stopHiddenTest);

  function releaseMic() {
    ++micGeneration;
    check.setStream(null);
    media.stream?.getTracks().forEach(track => {
      track.onended = null;
      track.stop();
    });
    media.stream = null;
    media.active = false;
    void transport.setTrack(null).catch(() => {});
    mic.textContent = reserved ? '佳丽语音中' : '开麦';
  }

  async function toggleMic() {
    if (reserved || openingMic || disposed) return;
    if (media.stream) {
      releaseMic();
      media.report();
      return;
    }
    if (transport.enable() === false) return;
    check.stop();
    const request = ++micGeneration;
    micWarning = '';
    openingMic = true;
    mic.disabled = true;
    check.setOpening(true);
    status.textContent = '等待麦克风授权';
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false
      });
      if (disposed || request !== micGeneration) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState === 'ended') {
        stream.getTracks().forEach(item => item.stop());
        throw Error('No active microphone');
      }
      track.onended = () => {
        if (media.stream !== stream || disposed) return;
        releaseMic();
        micWarning = '麦克风已断开，请检查设备后重新开麦';
        media.report();
      };
      media.stream = stream;
      check.setStream(stream);
      media.active = true;
      await transport.setTrack(track);
      if (request !== micGeneration) return;
      mic.textContent = '静音';
      media.report();
    } catch (err) {
      if (request !== micGeneration) return;
      releaseMic();
      transport.captureFailed?.();
      if (err.name === 'NotReadableError') micWarning = microphoneStartFailure;
      else micWarning = err.name === 'NotAllowedError' ? '麦克风权限被拒绝' : '麦克风不可用';
      status.textContent = micWarning + '，仍可仅收听';
    } finally {
      openingMic = false;
      mic.disabled = false;
      check.setOpening(false);
    }
  }

  return {
    sfu:!!transport.provider,
    manage(controller) {
      router=controller;
      mic.onclick=controller.toggle;
      listen.onclick=controller.listen;
    },
    listen:()=>transport.listen(),
    cancelPending:()=>transport.cancelPending?.(),
    get speaking(){return speakers.size>0;},
    waiting(value) { check.stop(); check.setOpening(value); },
    async publish(stream,source) {
      if (disposed || transport.enable()===false) throw Error('offline');
      check.stop();
      check.setOpening(false);
      check.setStream(source);
      media.stream=stream;
      media.active=true;
      mic.textContent='静音';
      await transport.setTrack(stream.getAudioTracks()[0]);
      media.report();
    },
    routing(label,attenuate) {
      micWarning=label;
      duck=attenuate ? .3 : 1;
      volume.oninput();
      media.report();
    },
    release() {
      check.setOpening(false);
      releaseMic();
      media.report();
    },
    reserveForChat(value, label = '佳丽语音中', localOnly = false) {
      if (value && (reserved || disposed || openingMic || media.stream)) return false;
      reserved = value;
      check.stop();
      check.setOpening(value);
      mic.disabled = value;
      volume.disabled = value && !localOnly;
      mic.textContent = value ? label : '开麦';
      media.setVolume(value && !localOnly ? 0 : Number(volume.value) / 100);
      return true;
    },
    stopSoundCheck: check.stop,
    setMonitoring(enabled) {
      if (visible!==enabled) for (const id of speakers) onSpeaking?.(id,enabled);
      visible=enabled;
      media.setMonitoring(enabled || (!!router && !document.hidden));
    },
    setMemberMix: (id, patch) => media.setMemberMix(id, patch),
    onSignal: transport.onSignal,
    onConnection: transport.onConnection,
    update: transport.update,
    dispose() {
      disposed = true;
      transport.dispose();
      releaseMic();
      document.removeEventListener?.('visibilitychange', stopHiddenTest);
      container.removeEventListener?.('toggle', stopHiddenTest);
      controls.remove();
    }
  };
}
