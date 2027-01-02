import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { startPilot } from './server.mjs';
import { handshake } from '../../server/livekit-handshake.js';

const name = randomUUID();
const old = await startPilot();
let previous;
try {
  const short = await old.issue(name,randomUUID(),'listen',2);
  assert.equal(await handshake(old.url,short),101);
  // Leave time for the server's clock tolerance. Explicit removal is tested separately.
  await sleep(65000);
  assert.equal(await handshake(old.url,short),401);
  previous = await old.issue(name,randomUUID(),'mic');
  assert.equal(await handshake(old.url,previous),101);
  console.log('PASS 2s credential accepted initially and rejected after 65s');
} finally { await old.close(); }

const fresh = await startPilot();
try {
  assert.equal(await handshake(fresh.url,previous),401);
  assert.equal(await handshake(fresh.url,await fresh.issue(name,randomUUID(),'mic')),101);
  console.log('PASS disposable SFU restarted with new keys, old credential rejected');
} finally { await fresh.close(); }
