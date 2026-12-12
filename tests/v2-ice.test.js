import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {iceConfiguration} from '../server/ice.js';

test('TURN credentials expire and are bound to the authenticated member', () => {
  const config = iceConfiguration('member123', {TURN_URLS:'turn:host:3478,turns:host:5349',TURN_SECRET:'secret',TURN_FORCE_RELAY:'1'},1000);
  assert.equal(config.iceTransportPolicy,'relay');
  const [turn] = config.iceServers;
  assert.deepEqual(turn.urls,['turn:host:3478','turns:host:5349']);
  assert.equal(turn.username,'3601:member123');
  assert.equal(turn.credential,createHmac('sha1','secret').update(turn.username).digest('base64'));
});
