// Keep playback and recording on the same route while the room owns the mic.
// A temporary interruption may resume the context, never a sender or a track.
function keepDuplex(context,track) {
  let session, previous, released=false;
  function resume() {
    if (context.state!=='suspended' && context.state!=='interrupted') return;
    if (released || document.hidden || track.readyState!=='live' || session?.state==='interrupted') return;
    void context.resume().catch(()=>{});
  }
  try {
    session=navigator.audioSession;
    if (session) {
      previous=session.type;
      session.type='play-and-record';
      session.addEventListener('statechange',resume);
    }
  } catch { /* Audio Session support is optional. */ }
  context.addEventListener?.('statechange',resume);
  track.addEventListener?.('unmute',resume);
  resume();
  return ()=>{
    released=true;
    context.removeEventListener?.('statechange',resume);
    track.removeEventListener?.('unmute',resume);
    try {
      session?.removeEventListener?.('statechange',resume);
      if (session?.type==='play-and-record') session.type=previous;
    } catch { /* The platform may have taken over the route. */ }
  };
}

// The media publisher never sees the capture track. Disabling the output
// also gates existing WebRTC senders and any subsequent replacement sender.
export function roomInput({context,stream},lost) {
  const track=stream.getAudioTracks()[0];
  if (track?.readyState!=='live') throw Error('microphone');
  const source=context.createMediaStreamSource(stream);
  const output=context.createMediaStreamDestination();
  const mic=output.stream.getAudioTracks()[0];
  mic.enabled=false;
  track.enabled=true;
  track.onended=mic.onended=lost;
  const releaseAudio=keepDuplex(context,track);
  let open=false, closed=false;
  function gate(enabled) {
    if (closed || open===enabled) return;
    if (enabled) {
      source.connect(output);
      mic.enabled=true;
    } else {
      mic.enabled=false;
      source.disconnect(output);
    }
    open=enabled;
  }
  return {
    stream:output.stream, track, context, gate,
    get open(){return open;},
    async packets(localOnly, receive) {
      await context.audioWorklet.addModule(new URL('./sofa-mic.js',import.meta.url));
      if (closed) return;
      // A fresh worklet per destination discards partial packets on switch.
      const node=new AudioWorkletNode(context,'sofa-mic',{numberOfOutputs:0,channelCount:1,
        processorOptions:{localOnly}});
      node.onprocessorerror=lost;
      node.port.onmessage=({data})=>receive(data);
      let connected=false;
      const detach=()=>{
        node.port.onmessage=node.onprocessorerror=null;
        node.port.close();
        if (connected && !closed) source.disconnect(node);
        connected=false;
      };
      // Never buffer even a partial frame from before the server acknowledgement.
      detach.start=()=>{
        if (!closed && !connected) { source.connect(node); connected=true; }
      };
      if (localOnly) detach.start();
      return detach;
    },
    dispose() {
      closed=true;
      mic.enabled=false;
      track.onended=mic.onended=null;
      source.disconnect();
      mic.stop();
      stream.getTracks().forEach(t=>t.stop());
      releaseAudio();
    }
  };
}

// Inspect only the current private uplink. Keep timing and counts, never the PCM.
// This is feedback for the caller, not a replacement for server speech detection.
export function privateInputStatus(start,first=true) {
  let last, voiced=0, heard, onset;
  return {
    packet(samples,time) {
      if (last!==undefined && time-last>1500) { start=time; voiced=0; heard=undefined; }
      last=time;
      let energy=0;
      for (const x of samples) energy+=x*x;
      voiced=energy>=samples.length*100**2 ? voiced+1 : 0;
      if (voiced>=3) {
        if (heard===undefined || time-heard>2200) onset=time;
        heard=time;
      }
    },
    hint(time) {
      if (time-(last ?? start)>1500) return '麦克风采集中断，请关麦后重新私聊';
      if (last===undefined && first) return '正在启动麦克风…';
      if (heard!==undefined) return time-heard<2200 && time-onset<4000 ?
        '麦克风检测到声音…' : '暂未识别，请靠近麦克风再说一次';
      if (first && time-start>=3000) return '未检测到声音，请检查麦克风和输入设备';
      return '';
    }
  };
}

export function replyAudio(context, volume, drained) {
  const gain=context.createGain();
  gain.gain.value=volume;
  gain.connect(context.destination);
  const sources=new Set();
  let next=0, done=false, closed=false;
  function check() {
    if (!closed && done && !sources.size) {
      closed=true;
      gain.disconnect();
      drained();
    }
  }
  return {
    get playing(){return sources.size>0;},
    volume(value){gain.gain.value=value;},
    push(data) {
      if (done || closed) return;
      const samples=new Int16Array(Uint8Array.from(atob(data),ch=>ch.charCodeAt(0)).buffer);
      if (!samples.length || next>context.currentTime+25) return;
      const buffer=context.createBuffer(1,samples.length,24000);
      const out=buffer.getChannelData(0);
      for (let i=0;i<samples.length;i++) out[i]=samples[i]/32768;
      const source=context.createBufferSource();
      source.buffer=buffer;
      source.connect(gain);
      sources.add(source);
      source.onended=()=>{ source.disconnect(); sources.delete(source); check(); };
      next=Math.max(context.currentTime+.025,next);
      source.start(next);
      next+=buffer.duration;
    },
    finish(){done=true;check();},
    stop(){
      closed=true;
      for (const source of sources) { source.onended=null; source.stop(); source.disconnect(); }
      sources.clear();
      gain.disconnect();
    }
  };
}
