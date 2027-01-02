// One page, one room, one handoff. Never store consent in the login session.
export const microphoneOptions = {
  audio:{echoCancellation:true, noiseSuppression:true, channelCount:1}, video:false
};

export function createVoiceEntry(onCancel) {
  let stream, context, timer, cancelled = false, resolveCancelled, borrower;
  const cancellation = new Promise(resolve => { resolveCancelled = resolve; });
  function hidden() { if (document.hidden) cancel(); }
  function detach() {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange',hidden);
    window.removeEventListener('pagehide',cancel);
    if (stream) stream.getAudioTracks()[0].onended = null;
  }
  function cancel() {
    if (cancelled) return;
    cancelled = true;
    borrower?.();
    resolveCancelled(false);
    onCancel?.();
    detach();
    stream?.getTracks().forEach(track => track.stop());
    if (context) void context.close().catch(()=>{});
    stream = context = null;
  }
  async function prepare() {
    if (document.hidden || cancelled || context) return false;
    document.addEventListener('visibilitychange',hidden);
    window.addEventListener('pagehide',cancel);
    timer = setTimeout(cancel,20000);
    try {
      context = new AudioContext();
      void context.resume().catch(()=>{});
      const result = await navigator.mediaDevices.getUserMedia(microphoneOptions);
      const track = result.getAudioTracks()[0];
      if (track) track.enabled = false;
      if (cancelled || document.hidden || track?.readyState !== 'live') {
        result.getTracks().forEach(t=>t.stop());
        cancel();
        return false;
      }
      stream = result;
      track.onended = cancel;
      clearTimeout(timer);
      timer = setTimeout(cancel,600000);
      return true;
    } catch {
      cancel();
      return false;
    }
  }
  return {
    prepare:()=>Promise.race([prepare(),cancellation]),
    cancel,
    get ready() { return Boolean(stream && !cancelled); },
    borrow(onCancel) {
      if (!stream || cancelled || borrower) return null;
      borrower = onCancel;
      return {stream,context,release() {
        if (borrower === onCancel) borrower = null;
      }};
    },
    take() {
      if (!stream || cancelled) return null;
      borrower?.();
      detach();
      const input = {stream,context};
      cancelled = true;
      stream = context = null;
      return input;
    }
  };
}
