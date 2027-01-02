// Borrow the muted entry track for a single answer. The toast still owns the
// eventual handoff. Do not acquire another microphone or replay queued audio.
export function createOfferVoice({nextSession, send, voice, paint}) {
  let call, status = '';
  function closeInput(c) {
    c.track.enabled = false;
    c.input?.disconnect();
    c.mic?.disconnect();
    c.mic?.port.close();
    c.input = c.mic = null;
  }
  function stop(reason = '') {
    const c = call;
    call = null;
    status = reason;
    if (!c) return;
    clearTimeout(c.timer);
    closeInput(c);
    c.release();
    voice.reserveForChat(false);
    if (c.started) send({type:'chat.stop',session:c.session});
  }
  function timeout(c, ms) {
    clearTimeout(c.timer);
    c.timer = setTimeout(() => {
      if (call === c) stop('timeout');
    },ms);
  }
  function listen(c) {
    if (call !== c || !c.ready || !c.finished || c.listening || c.thinking) return;
    if (document.hidden || c.track.readyState !== 'live') return stop();
    if (c.context.state !== 'running') return stop('mic');
    try { c.input.connect(c.mic); } catch { return stop('mic'); }
    if (!send({type:'chat.listen',session:c.session})) return stop('network');
    c.listening = true;
    c.track.enabled = true;
    timeout(c,8000);
    status = 'listening';
    paint();
  }
  async function start(entry, offerAt, speech, answer) {
    if (call || !entry?.ready || document.hidden) return;
    if (!voice.reserveForChat(true,'安姐语音中')) {
      status = 'busy';
      return;
    }
    const borrowed = entry.borrow(() => stop());
    if (!borrowed) {
      voice.reserveForChat(false);
      return;
    }
    const {stream,context} = borrowed;
    const track = stream.getAudioTracks()[0];
    const c = call = {session:nextSession(), answer, context, track, release:borrowed.release};
    status = 'waiting';
    timeout(c,12000);
    Promise.resolve(speech).then(() => {
      if (call !== c) return;
      c.finished = true;
      status = 'connecting';
      listen(c);
    }).catch(() => { if (call === c) stop('mic'); });
    try {
      void context.resume().catch(()=>{});
      await context.audioWorklet.addModule(new URL('./sofa-mic.js',import.meta.url));
      if (call !== c) return;
      if (document.hidden) return stop();
      c.mic = new AudioWorkletNode(context,'sofa-mic',{numberOfOutputs:0,channelCount:1});
      c.mic.onprocessorerror = () => { if (call === c) stop('mic'); };
      c.mic.port.onmessage = ({data}) => {
        if (call !== c || !c.listening || document.hidden || !track.enabled) return;
        const audio = btoa(String.fromCharCode(...new Uint8Array(data)));
        if (!send({type:'chat.audio',session:c.session,audio})) stop('network');
      };
      c.input = context.createMediaStreamSource(stream);
      c.started = send({type:'chat.start',session:c.session,offerAt});
      if (!c.started) stop('network');
    } catch {
      if (call === c) stop('mic');
    }
  }
  function onChat({type,session,data,reason}) {
    const c = call;
    if (!c || session !== c.session) return false;
    if (document.hidden) stop();
    else if (type === 'chat.ready') {
      c.ready = true;
      listen(c);
    } else if (type === 'chat.thinking' && c.listening) {
      c.listening = false;
      c.thinking = true;
      closeInput(c);
      timeout(c,5500);
      status = 'thinking';
    } else if (type === 'chat.end') stop(reason);
    else if (type === 'chat.offer' && c.thinking) {
      stop();
      if (data === 'now' || data === 'later') c.answer(data);
    }
    return true;
  }
  return {start,stop,onChat,get status(){ return status; }};
}
