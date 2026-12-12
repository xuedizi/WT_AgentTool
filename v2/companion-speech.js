// All clips are rendered from the same Iris reference, including complete dice bids.
export function diceClip(event) {
  if (event.type === 'open' || event.type === 'roll') return event.type;
  const match = event.type === 'bid' && /^(\d+) 个 ([1-6])$/.exec(event.subtitle);
  return match ? 'bid-' + match[1] + '-' + match[2] : null;
}

export function createCompanionSpeech() {
  let context, gain, source, request;
  let volume = 0.8;

  function stop() {
    request?.abort();
    request = null;
    if (source) {
      source.stop();
      source.disconnect();
      source = null;
    }
  }

  return {
    unlock() {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!context) {
        context = new AudioContext();
        gain = context.createGain();
        gain.gain.value = volume;
        gain.connect(context.destination);
      }
      if (context.state !== 'running') void context.resume().catch(() => {});
    },
    async play(clip, remaining) {
      stop();
      if (!context || !clip || !volume) return;
      const pending = new AbortController();
      request = pending;
      try {
        const response = await fetch('/assets/voices/iris/' + clip + '.mp3', { signal: pending.signal });
        if (!response.ok) return;
        const buffer = await context.decodeAudioData(await response.arrayBuffer());
        if (pending.signal.aborted || document.hidden || context.state !== 'running') return;
        const seconds = Math.min(buffer.duration, remaining());
        if (seconds <= 0) return;
        source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(gain);
        source.start(0, 0, seconds);
      } catch {
        // The room continues to show the actual line as a subtitle.
      } finally {
        if (request === pending) request = null;
      }
    },
    setVolume(value) {
      volume = value;
      if (gain) gain.gain.value = value;
      if (!value) stop();
    },
    stop,
    dispose() {
      stop();
      if (context) void context.close().catch(() => {});
    }
  };
}
