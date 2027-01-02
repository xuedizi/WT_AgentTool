// Runs inside a test page. Only transfer counters, never ICE addresses or SDP.
export async function sample() {
  const rows = {time: performance.now(), pcs: 0, routes: [], sent: 0, received: 0, inbound: {}, outbound: {}, rtt: []};
  if (window.testScene) {
    const scene = BABYLON.Engine.LastCreatedScene;
    if (scene !== window.testScene || document.querySelector('.lounge-viewport')?.dataset.scene !== 'ready')
      throw Error('3D scene was replaced');
    if (!scene.getTransformNodeByName('changle-weiyang')?.isEnabled() ||
        scene.meshes.filter(node=>/^member-.*-torso$/.test(node.name) && node.isEnabled()).length !== window.expectedGuests)
      throw Error('Missing hall or guests');
    rows.frame = scene.getFrameId();
  }
  await Promise.all(window.connections.map(async (pc, index) => {
    if (pc.connectionState !== 'connected') return;
    rows.pcs++;
    const stats = await pc.getStats();
    for (const r of stats.values()) {
      if (r.type === 'transport' && r.selectedCandidatePairId) {
        const pair = stats.get(r.selectedCandidatePairId);
        rows.routes.push([stats.get(pair?.localCandidateId)?.candidateType,
          stats.get(pair?.remoteCandidateId)?.candidateType]);
        rows.sent += r.bytesSent;
        rows.received += r.bytesReceived;
        if (pair?.currentRoundTripTime != null) rows.rtt.push(pair.currentRoundTripTime * 1000);
      }
      if (r.kind !== 'audio') continue;
      const key = index + '/' + r.id;
      if (r.type === 'inbound-rtp') rows.inbound[key] = {
        packets: r.packetsReceived, lost: r.packetsLost, samples:r.totalSamplesReceived,
        concealed:r.concealedSamples, jitterBufferDelay:r.jitterBufferDelay, emitted:r.jitterBufferEmittedCount, jitter: r.jitter * 1000, bytes: r.bytesReceived
      };
      if (r.type === 'outbound-rtp') rows.outbound[key] = r.bytesSent;
    }
  }));
  return rows;
}

const sum = list => list.reduce((a,b) => a+b, 0);
const round = x => Math.round(x*10)/10;
function p95(list) {
  const values = list.filter(Number.isFinite).sort((a,b) => a-b);
  return values.length ? round(values[Math.ceil(values.length*.95)-1]) : null;
}

export function compare(before, after, publishers, sfu) {
  const n = after.length;
  const rx = [], tx = [], pc = [], jitter = [], rtt = [], up = [], down = [], task = [];
  let packets = 0, lost = 0, payload = 0;
  for (const [i, row] of after.entries()) {
    const start = before[i];
    const ms = row.time - start.time;
    if (!(ms > 0) || row.sent < start.sent || row.received < start.received) throw Error('Unstable counters');
    up.push((row.sent - start.sent)*8/ms);
    down.push((row.received - start.received)*8/ms);
    task.push((row.task-start.task)*1000000/ms);
    pc.push(row.pcs);
    rtt.push(...row.rtt);
    const growing = Object.entries(row.inbound).filter(([key, r]) => r.packets > start.inbound[key]?.packets);
    rx.push(growing.length);
    tx.push(Object.keys(row.outbound).filter(k => row.outbound[k] > start.outbound[k]).length);
    for (const [key, r] of growing) {
      jitter.push(r.jitter);
      packets += r.packets-start.inbound[key].packets;
      lost += Math.max(0, r.lost-start.inbound[key].lost);
      payload += (r.bytes-start.inbound[key].bytes)*8/ms;
    }
  }
  const complete = rx.every((v,i) => v === publishers - Number(i < publishers)) &&
    tx.every((v,i) => v === (i >= publishers ? 0 : sfu ? 1 : n-1)) &&
    pc.every(v => sfu ? v > 0 && v <= 2 : v === n-1);
  return {n, publishers, complete, pc:sum(pc), tx:sum(tx), rx:sum(rx),
    publisherKbps:round(sum(up.slice(0,publishers))/publishers), peakPeerKbps:round(Math.max(...up)),
    totalDownKbps:round(sum(down)), audioDownKbps:round(payload), packets, lost,
    jitterP95ms:p95(jitter), rttP95ms:p95(rtt), taskMsPerSec:round(sum(task)/n)};
}
