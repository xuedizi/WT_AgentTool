import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { VoiceSession } from '../src/voice.js';

test('播放受阻独立于连接，逐轨恢复，忽略旧请求、旧轨和旧会话', async t => {
  const original = globalThis.document;
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
  globalThis.document = {
    body: { append() {} },
    createElement: () => ({
      setAttribute() {}, remove() {}, play: async () => { throw Error('blocked'); }
    })
  };
  const counts = [];
  const media = new VoiceSession({onStatus() {}, onPlayback: blocked => counts.push(blocked)});
  media.PeerConnection = class { connectionState = 'connected'; close() {} };
  const create = id => {
    const peer = media.makePeer(id, 'session', true);
    peer.pc.ontrack({streams:[{}], track:new EventTarget()});
    return peer;
  };
  const a = create('a'), b = create('b');
  await setImmediate();
  media.report();
  assert.equal(counts.at(-1), 2);
  a.audio.play = async () => {};
  await media.resume();
  await media.resume();
  assert.equal(counts.at(-1), 1);
  let reject;
  b.audio.play = () => new Promise((_, fail) => { reject = fail; });
  const pending = media.resume();
  b.audio.play = async () => {};
  await media.resume();
  reject(Error('stale'));
  await pending;
  assert.equal(counts.at(-1), 0);
  const track = new EventTarget();
  a.audio.play = async () => { throw Error('blocked'); };
  a.pc.ontrack({streams:[{}],track});
  await setImmediate();
  assert.equal(counts.at(-1), 1);
  track.dispatchEvent(new Event('ended'));
  assert.equal(counts.at(-1), 0);
  b.audio.play = () => new Promise((_, fail) => { reject = fail; });
  b.pc.ontrack({streams:[{}],track:new EventTarget()});
  b.audio.play = async () => {};
  b.pc.ontrack({streams:[{}],track:new EventTarget()});
  reject(Error('old track'));
  await setImmediate();
  assert.equal(counts.at(-1), 0);
  b.audio.play = () => new Promise((_, fail) => { reject = fail; });
  const late = media.resume();
  media.closePeer('b');
  create('b');
  await setImmediate();
  assert.equal(counts.at(-1), 1);
  media.closePeer('b');
  reject(Error('old session'));
  await late;
  assert.equal(counts.at(-1), 0);
});
