// These two aliases exist only on the in-memory loopback site.
import { createVoiceTransport as mesh } from './lab-mesh.js';
import { createVoiceTransport as livekit } from './lab-sfu.js';

export function createVoiceTransport(media,options) {
  let send, current, snapshot, disposed=false, epoch=-1;
  let closing = Promise.resolve();

  function stop() {
    const old=current;
    current=null;
    if (old) {
      const monitoring = media.monitoring;
      const done = old.dispose({keepPreferences:!disposed});
      closing=Promise.all([closing,done]).then(()=>{});
      closing.catch(()=>{});
      media.setMonitoring(monitoring);
    }
    options.resetInput();
  }

  async function adopt(message) {
    const {mode,epoch:next}=message;
    if (!send || disposed || next<=epoch || !Number.isSafeInteger(next)) return;
    const socket=send;
    epoch=next;
    stop();
    try { await closing; } catch {
      options.notify('旧语音未确认停止，暂不加入新连接');
      return;
    }
    if (send!==socket || epoch!==next || disposed) return;
    if (mode==='paused') {
      options.notify('整房语音切换中');
      send({type:'voice.stopped',epoch});
      return;
    }
    if (!['mesh','livekit'].includes(mode)) return;
    const adapter=current=(mode==='mesh'?mesh:livekit)(media,options);
    adapter.onConnection(msg=>{
      if (current===adapter && send===socket && epoch===next) socket({...msg,epoch:next});
    });
    if (snapshot) adapter.update(snapshot);
    options.notify((mode==='mesh'?'Mesh':'LiveKit')+' 已就绪，请主动加入语音');
  }

  return {
    onConnection(fn) {
      send=fn;
      epoch=-1;
      stop();
    },
    onSignal(msg) {
      if (msg.type==='voice.topology') void adopt(msg);
      else current?.onSignal(msg);
    },
    listen() { current?.listen(); },
    enable() {
      if (!current) return false;
      current.enable();
    },
    captureFailed() { current?.captureFailed?.(); },
    async setTrack(track) { await current?.setTrack(track); },
    resume() { return current?.resume(); },
    update(value) {
      snapshot=value;
      if (current) current.update(value);
      else media.retainMembers(new Set(value.members.map(m=>m.memberId)));
    },
    dispose() { disposed=true; send=null; stop(); media.retainMembers(new Set()); media.setMonitoring(false); }
  };
}
