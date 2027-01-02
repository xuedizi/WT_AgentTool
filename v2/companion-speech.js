// Larger groups share the fullest available chorus.
export const greetingClip = count => 'greeting/' + Math.min(count, 4);

async function loadClip(context, clip, signal) {
  const path = clip.startsWith('greeting/') ? clip : 'iris/' + clip;
  const response = await fetch('/assets/voices/' + path + '.mp3', {signal});
  if (!response.ok) return null;
  return context.decodeAudioData(await response.arrayBuffer());
}
export function diceClip(event) {
  if (event.type === 'open' || event.type === 'roll') return event.type;
  const match = event.type === 'bid' && /^(\d+) 个 ([1-6])$/.exec(event.subtitle);
  return match && Number(match[1])<=98 ? 'bid-' + match[1] + '-' + match[2] : null;
}

// Never send the guest's chosen name to an online speech service.
function localMandarin() {
  try {
    const local = window.speechSynthesis?.getVoices().filter(voice => voice.localService) ?? [];
    return local.find(voice => /^zh(?:[-_]Hans)?[-_]CN$/i.test(voice.lang)) ??
      local.find(voice => /^zh(?:[-_](?:Hans|Hant))?(?:[-_](?:TW|SG))?$/i.test(voice.lang));
  } catch {
    return null;
  }
}

function speakLocal(text, volume, seconds, signal) {
  const voice = text && seconds >= 0.65 && localMandarin();
  if (!voice || !window.SpeechSynthesisUtterance) return;
  return new Promise(resolve => {
    const synth = window.speechSynthesis;
    const line = new window.SpeechSynthesisUtterance(text);
    line.voice = voice;
    line.lang = voice.lang;
    line.volume = volume;
    line.rate = 1.15;
    const timer = setTimeout(cancel, seconds * 1000);
    function done(event) {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      line.onend = line.onerror = null;
      resolve(event?.type === 'end');
    }
    function cancel() {
      done();
      synth.cancel();
    }
    line.onend = line.onerror = done;
    signal.addEventListener('abort', cancel, {once:true});
    try { synth.speak(line); } catch { done(); }
  });
}

// Two crystal rims with different fundamentals, short impact noise and decaying partials.
export function glassClink(sampleRate) {
  const data = new Float32Array(Math.ceil(.82 * sampleRate));
  let seed = 113;
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate;
    seed = Math.imul(seed, 1664525) + 1013904223 | 0;
    const ring = (hz, decay) => Math.sin(2 * Math.PI * hz * t) * Math.exp(-t * decay);
    const impact = (seed / 2147483648) * Math.exp(-t * 310);
    data[i] = Math.min(1, t * 2600) * (.21 * ring(1148, 8) + .16 * ring(1392, 10) +
      .12 * ring(2837, 18) + .09 * ring(3485, 26) + .06 * ring(5098, 49) + .22 * impact);
  }
  return data;
}

export function createCompanionSpeech() {
  let context, gain, source, request, prepared;
  let volume = 0.8;
  let clinkBuffer, clinkSource, lastClink;
  let spoken, echoUntil=0;

  function say(text,seconds,signal) {
    const line=speakLocal(text,volume,seconds,signal);
    if (!line) return;
    spoken=line;
    return line.finally(()=>{
      if (spoken!==line) return;
      spoken=null;
      echoUntil=Date.now()+450;
    });
  }

  function stop() {
    if (clinkSource) {
      clinkSource.stop();
      clinkSource.disconnect();
      clinkSource = null;
    }
    request?.abort();
    request = null;
    if (source) {
      echoUntil=Date.now()+450;
      source.onended=null;
      source.stop();
      source.disconnect();
      source = null;
    }
  }

  return {
    get echo() { return !!(source || spoken) || Date.now()<echoUntil; },
    unlock() {
      localMandarin(); // Some browsers populate the list asynchronously on first use.
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!context) {
        context = new AudioContext();
        gain = context.createGain();
        gain.gain.value = volume;
        gain.connect(context.destination);
      }
      if (context.state !== 'running') void context.resume().catch(() => {});
      return context;
    },
    clink(id) {
      // Contact spans several frames. Never replay it after a mute or a late unlock.
      if (id === lastClink) return;
      lastClink = id;
      if (!volume || document.hidden || context?.state !== 'running') return;
      try {
        if (!clinkBuffer) {
          const samples = glassClink(context.sampleRate);
          clinkBuffer = context.createBuffer(1, samples.length, context.sampleRate);
          clinkBuffer.copyToChannel(samples, 0);
        }
        const hit = context.createBufferSource();
        hit.buffer = clinkBuffer;
        hit.connect(gain);
        hit.onended = () => {
          hit.disconnect();
          if (clinkSource === hit) clinkSource = null;
        };
        hit.start();
        clinkSource = hit;
      } catch {
        // Unavailable sound effects must never interrupt the scene or the spoken toast.
      }
    },
    prepareGreeting(count) {
      const clip = greetingClip(count);
      if (!context || prepared?.clip === clip) return;
      const controller = new AbortController();
      prepared?.controller.abort();
      const buffer = loadClip(context, clip, controller.signal).catch(() => null);
      prepared = {clip, controller, buffer};
    },
    async play(clip, remaining, text = '') {
      stop();
      if (!context || !volume || document.hidden || remaining() <= 0) return;
      const pending = new AbortController();
      request = pending;
      try {
        const greeting = clip?.startsWith('greeting/');
        // Only start a synthesized line while there is still time to say it.
        if (!clip) {
          if (remaining() >= 2) return await say(text,remaining(),pending.signal);
          return;
        }
        const [buffer] = await Promise.all([
          prepared?.clip === clip ? prepared.buffer : loadClip(context, clip, pending.signal),
          say(text,Math.min(1.35,remaining()-1),pending.signal)
        ]);
        if (!buffer && prepared?.clip === clip) prepared = null;
        if (!buffer || pending.signal.aborted || document.hidden || context.state !== 'running') return;
        const seconds = remaining();
        // Skip a missed greeting instead of playing only the first syllable.
        if (seconds <= 0 || (greeting && seconds < 1.15)) return;
        const clipSource = context.createBufferSource();
        clipSource.buffer = buffer;
        // Fit the introduction into its original slot without delaying the next speaker.
        const rate = text ? Math.min(1.12, Math.max(1, buffer.duration / seconds)) : 1;
        if (rate > 1) clipSource.playbackRate.value = rate;
        clipSource.connect(gain);
        clipSource.onended=()=>{
          if (source!==clipSource) return;
          clipSource.disconnect();
          source=null;
          echoUntil=Date.now()+450;
        };
        clipSource.start(0, 0, Math.min(buffer.duration, seconds * rate));
        source=clipSource;
      } catch {
        pending.abort();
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
      prepared?.controller.abort();
      stop();
      if (context) void context.close().catch(() => {});
    }
  };
}
