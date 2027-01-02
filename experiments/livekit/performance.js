import { compare } from './stats.js';

const round = x => Math.round(x * 100) / 100;
const sum = items => items.reduce((x,y) => x+y,0);

export function readServer(text, time) {
  const values = {};
  const bytes = {incoming:0, outgoing:0};
  for (const line of text.split('\n')) {
    const match = /^(\w+)(?:\{([^}]*)\})? ([\d.e+-]+)$/.exec(line);
    if (!match) continue;
    const [,name,labels,value] = match;
    if (name === 'livekit_packet_bytes') {
      const direction = labels?.match(/direction="(incoming|outgoing)"/)?.[1];
      if (direction) bytes[direction] += Number(value);
    }
    if (['process_cpu_seconds_total','process_resident_memory_bytes','go_goroutines',
      'livekit_room_total','livekit_participant_total'].includes(name)) values[name] = Number(value);
  }
  const row = {time, ...bytes, cpu:values.process_cpu_seconds_total,
    rss:values.process_resident_memory_bytes/1048576, goroutines:values.go_goroutines,
    rooms:values.livekit_room_total, users:values.livekit_participant_total};
  if (!Object.values(row).every(Number.isFinite)) throw Error('Missing server metrics');
  return row;
}

export function loadStats(samples) {
  const first = samples[0], last = samples.at(-1);
  const ms = last.time - first.time;
  const rates = samples.slice(1).map((r,i) => {
    const prev = samples[i];
    if (r.time <= prev.time || r.rooms !== first.rooms || r.users !== first.users ||
        r.outgoing < prev.outgoing || r.incoming < prev.incoming) throw Error('Invalid server counters');
    return (r.cpu-prev.cpu)*100000/(r.time-prev.time);
  });
  if (!rates.length || !rates.every(r => Number.isFinite(r) && r >= 0)) throw Error('Invalid server counters');
  return {rooms:last.rooms, users:last.users, cpuPct:round((last.cpu-first.cpu)*100000/ms),
    peakCpuPct:round(Math.max(...rates)), rssMiB:round(Math.max(...samples.map(r=>r.rss))),
    goroutines:Math.max(...samples.map(r=>r.goroutines)),
    inKbps:round((last.incoming-first.incoming)*8/ms), outKbps:round((last.outgoing-first.outgoing)*8/ms)};
}

export function quality(before,after,sfu,relay) {
  const result = compare(before,after,after.length,sfu);
  const routes = after.flatMap(r=>r.routes);
  for (const group of [before,after]) {
    if (!group.every(row => row.pcs > 0 && row.pcs === row.routes.length &&
      row.routes.every(([local,remote]) => relay
        ? local === 'relay' && (sfu || remote === 'relay')
        : local === 'host' && remote === 'host'))) throw Error('Unexpected or unconfirmed ICE route');
  }
  let samples = 0, concealed = 0, delay = 0, emitted = 0, active = 0;
  const fps = [];
  for (const [i,page] of after.entries()) {
    const start = before[i];
    if (page.frame != null) {
      if (page.frame <= start.frame) throw Error('3D scene stalled');
      fps.push((page.frame-start.frame)*1000/(page.time-start.time));
    }
    for (const [key,now] of Object.entries(page.inbound)) {
      const prev = start.inbound[key];
      if (!prev) continue;
      for (const field of ['samples','concealed','jitterBufferDelay','emitted']) {
        if (!(now[field] >= prev[field])) throw Error('Invalid playout counters');
      }
      const count = now.samples-prev.samples;
      if (count > 0) {
        samples += count;
        concealed += now.concealed-prev.concealed;
        delay += now.jitterBufferDelay-prev.jitterBufferDelay;
        emitted += now.emitted-prev.emitted;
        active++;
      }
    }
  }
  if (!(samples>0 && concealed>=0 && emitted>0 && delay>=0)) throw Error('Invalid playout counters');
  return {...result, complete:result.complete && active===after.length*(after.length-1),
    routes:routes.length, lossPct:round(result.lost*100/(result.lost+result.packets)),
    concealedPct:round(concealed*100/samples), bufferMs:round(delay*1000/emitted),
    ...(fps.length ? {views:fps.length, fps:round(sum(fps)/fps.length), minFps:round(Math.min(...fps))} : {})};
}

// Separate the one page actually rendering the mobile scene from its audio-only peers.
export function mobileMetrics(first,last) {
  const ms = last.time-first.time;
  if (!(ms>0 && last.frame>first.frame && last.task>=first.task &&
      last.sent>=first.sent && last.received>=first.received)) throw Error('Invalid mobile counters');
  return {
    upKbps:round((last.sent-first.sent)*8/ms),
    downKbps:round((last.received-first.received)*8/ms),
    taskMsPerSec:round((last.task-first.task)*1000000/ms),
    fps:round((last.frame-first.frame)*1000/ms)
  };
}
