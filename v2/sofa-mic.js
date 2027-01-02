// Average native samples over each 16 kHz interval, carrying fractional
// boundaries across render quanta. Send 40 ms packets with no speaker loopback.
class SofaMic extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.localOnly=options?.processorOptions?.localOnly;
    this.packet = new Int16Array(640);
    this.index = this.weight = this.sum = 0;
    this.level = 1;
  }
  // A quiet follow-up after a loud answer can miss semantic VAD. Use the
  // complete 40 ms input packet for peak headroom, with no added latency.
  levelPacket() {
    let peak = 0, energy = 0;
    for (const sample of this.packet) {
      peak = Math.max(peak,Math.abs(sample));
      energy += sample * sample;
    }
    const rms = Math.sqrt(energy / this.packet.length);
    // Do not lift near-silence. Never reduce an already loud voice.
    const limit = Math.min(5, Math.max(1, 10000 / Math.max(1,peak)));
    const gain = rms < 100 ? 1 : Math.min(limit, Math.max(1, 2100 / rms));
    const from = Math.min(this.level,limit);
    if (gain !== 1 || from !== 1) {
      for (let i=0;i<this.packet.length;i++)
        this.packet[i] *= from + (gain - from) * Math.min(1,i/160);
    }
    this.level = gain;
  }
  process(inputs) {
    const input = inputs[0][0];
    if (!input) return true;
    for (const sample of input) {
      const take = Math.min(16000, sampleRate - this.weight);
      this.sum += take * sample;
      this.weight += take;
      if (this.weight < sampleRate) continue;
      this.packet[this.index++] = Math.max(-32768, Math.min(32767, this.sum * 32768 / sampleRate));
      this.weight = 16000 - take;
      this.sum = sample * this.weight;
      if (this.index === this.packet.length) {
        if (!this.localOnly) this.levelPacket();
        this.port.postMessage(this.packet.buffer, [this.packet.buffer]);
        this.packet = new Int16Array(640);
        this.index = 0;
      }
    }
    return true;
  }
}
registerProcessor('sofa-mic', SofaMic);
