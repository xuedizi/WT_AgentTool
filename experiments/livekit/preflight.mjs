import assert from 'node:assert/strict';
import { startPilot } from './server.mjs';
import { livekitConfig, startLivekit } from '../../server/livekit.js';

for (const revocation of [false,true]) {
  const pilot=await startPilot({revocation});
  try {
    const config=livekitConfig(pilot.appEnvironment());
    if (!revocation) {
      await assert.rejects(startLivekit(config,{}),/preflight/);
      console.log('PASS reject SFU without revocation');
    } else {
      await startLivekit(config,{});
      await assert.rejects(startLivekit({...config,secret:'x'.repeat(48)},{}),/preflight/);
      console.log('PASS preflight, invalid credentials rejected');
    }
    assert.equal((await pilot.admin.listRooms()).length,0);
  } finally { await pilot.close(); }
}
