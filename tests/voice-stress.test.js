import test from 'node:test';
import assert from 'node:assert/strict';
import { channel } from '../experiments/livekit/relay.mjs';
import { loadStats, quality, readServer } from '../experiments/livekit/performance.js';

test('TURN loss uses reproducible uplink drops and delays both directions', () => {
  const a = channel('loss', 1), b = channel('loss', 1);
  for (let t=0; t<10000; t++) {
    const up = a.schedule(true,100,t), down = a.schedule(false,100,t);
    assert.equal(up,b.schedule(true,100,t));
    assert.equal(down,b.schedule(false,100,t));
    assert.ok(up === null || (up >= 30 && up <= 50));
    assert.ok(down >= 30 && down <= 50);
  }
  assert.ok(a.counts.randomDrops > 400 && a.counts.randomDrops < 600);
  assert.equal(a.counts.sent+a.counts.randomDrops,10000);
  assert.equal(a.counts.upstreamBytes,a.counts.sent*100);
});

test('one uplink budget across Mesh peers, no charge for downlink, no accumulated burst', () => {
  const link = channel('limited', 5);
  assert.ok(link.schedule(true,1600,0));
  assert.equal(link.schedule(true,1,0),null);
  assert.ok(link.schedule(false,1800,10));
  assert.ok(link.schedule(true,320,10));
  assert.equal(link.schedule(true,1601,1000),null);
  assert.deepEqual(link.counts,{sent:2,randomDrops:0,capDrops:2,upstreamBytes:1920});
  for (const stage of ['clean','recovery']) assert.equal(channel(stage,5).schedule(true,5000,0),0);
});

function page(t,scale=1) {
  return {time:1000*t, frame:31*t, pcs:1, task:t/10, sent:t*5000, received:t*4000,
    routes:[['relay','relay']], rtt:[100], outbound:{mic:t*1000},
    inbound:{audio:{samples:scale*t*1000, concealed:t*20, jitterBufferDelay:t*10,
      emitted:scale*t*1000, packets:t*90, lost:t*10, bytes:t*2000, jitter:5}}};
}
test('playout and loss use window deltas weighted by samples or packets', () => {
  const before = [page(1),page(1,3)], after = [page(2),page(2,3)];
  const q = quality(before,after,false,true);
  assert.ok(q.complete);
  assert.equal(q.concealedPct,1);
  assert.equal(q.lossPct,10);
  assert.equal(q.bufferMs,5);
  assert.equal(q.fps,31);
  assert.equal(q.views,2);
  after[0].inbound.audio.samples=1000;
  assert.equal(quality(before,after,false,true).complete,false);
});

test('selected routes are verified at both ends of the window, even with working audio', () => {
  const before = [page(1),page(1)], after = [page(2),page(2)];
  before[0].routes=[['relay','host']];
  assert.throws(()=>quality(before,after,false,true),/ICE/);
  assert.ok(quality(before,after,true,true).complete);
  after[1].routes=[['host','host']];
  assert.throws(()=>quality(before,after,true,true),/ICE/);
  assert.throws(()=>quality(before,after,true,false),/ICE/);
  after[1].routes=[];
  assert.throws(()=>quality(before,after,true,true),/ICE/);
});

test('a stalled scene or a single reset playout counter invalidates the window', () => {
  const before = [page(1),page(1)], after = [page(2),page(2)];
  before[1].frame=62;
  assert.throws(()=>quality(before,after,true,true),/scene/);
  before[1].frame=31;
  after[0].inbound.audio.concealed=15;
  assert.throws(()=>quality(before,after,true,true),/playout/);
});

const prometheus = `# TYPE process_cpu_seconds_total counter
process_cpu_seconds_total 0.2
process_resident_memory_bytes 2.097152e+06
go_goroutines 123
livekit_room_total{node_id="omit"} 2
livekit_participant_total 20
livekit_packet_bytes{direction="incoming"} 1000
livekit_packet_bytes{direction="outgoing",retransmit="true"} 500
livekit_packet_bytes{retransmit="false",direction="outgoing"} 3500`;

test('server counters aggregate labels without retaining them and use one core as 100%', () => {
  const first=readServer(prometheus,0);
  assert.deepEqual(first,{time:0,incoming:1000,outgoing:4000,cpu:.2,rss:2,goroutines:123,rooms:2,users:20});
  const middle={...first,time:1000,cpu:1.5,rss:3};
  const last={...first,time:3000,cpu:1.7,incoming:4000,outgoing:10000};
  assert.deepEqual(loadStats([first,middle,last]),{rooms:2,users:20,cpuPct:50,
    peakCpuPct:130,rssMiB:3,goroutines:123,inKbps:8,outKbps:16});
});

test('reject partial samples, server restarts and disappearing members', () => {
  assert.throws(()=>readServer('',0),/metrics/);
  const first=readServer(prometheus,0);
  const last={...first,time:2000,cpu:1,incoming:1500,outgoing:9000};
  for (const change of [{cpu:.1},{incoming:1},{time:0},{users:19}]) {
    assert.throws(()=>loadStats([first,{...first,time:1000,...change},last]),/counters/);
  }
});
