// Only keep the previous inbound counters. No audio buffers, history or output graph.
export function watchSpeaker(receiver, onChange) {
  let stopped = false, speaking = false, previous;
  let pollTimer, quietTimer;

  function quiet() {
    if (!speaking) return;
    speaking = false;
    onChange(false);
  }

  function sample(row) {
    const last = previous;
    const { packetsReceived, totalAudioEnergy, totalSamplesDuration, audioLevel } = row;
    previous = { packetsReceived, totalAudioEnergy, totalSamplesDuration };
    // Some browsers retain a nonzero level after a remote sender stops sending.
    if (last && packetsReceived != null && packetsReceived === last.packetsReceived) return;
    let level = audioLevel;
    if (last && totalSamplesDuration > last.totalSamplesDuration && totalAudioEnergy >= last.totalAudioEnergy) {
      level = Math.sqrt((totalAudioEnergy - last.totalAudioEnergy) /
        (totalSamplesDuration - last.totalSamplesDuration));
    }
    // Lower the threshold during speech and allow short pauses between syllables.
    if (!Number.isFinite(level) || level < (speaking ? .015 : .03)) return;
    clearTimeout(quietTimer);
    quietTimer = setTimeout(quiet, 450);
    if (!speaking) {
      speaking = true;
      onChange(true);
    }
  }

  async function poll() {
    try {
      const stats = await receiver.getStats();
      if (stopped) return;
      for (const row of stats.values()) {
        if (row.type === 'inbound-rtp' && (row.kind ?? row.mediaType) === 'audio') {
          sample(row);
          break;
        }
      }
    } catch {
      // A receiver can disappear while its report is pending. Playback stays independent.
    }
    if (!stopped) pollTimer = setTimeout(poll, speaking ? 100 : 200);
  }

  void poll();
  return () => {
    stopped = true;
    clearTimeout(pollTimer);
    clearTimeout(quietTimer);
    quiet();
  };
}
