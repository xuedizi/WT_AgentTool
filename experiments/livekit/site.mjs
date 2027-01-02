import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { livekitAssets } from '../../server/livekit.js';
import { createRoomService } from '../../server/api.js';
import { attachRealtime } from '../../server/realtime.js';
import { handleRequest } from '../../scripts/server-handler.mjs';

// A fresh lab service. No configuration path from scripts/serve.mjs.
export async function site(pilot) {
  const files = pilot ? await livekitAssets() : new Map();
  if (pilot?.switching) {
    files.set('/v2/lab-sfu.js',files.get('/v2/voice-transport.js'));
    files.set('/v2/lab-mesh.js', await readFile(new URL('../../v2/mesh-voice.js', import.meta.url)));
    files.set('/v2/voice-transport.js', await readFile(new URL('switch-voice.js', import.meta.url)));
  }
  let origin;
  const server = createServer((req, res) => {
    if (req.headers.host !== new URL(origin).host) return res.writeHead(403).end();
    if (req.url.startsWith('/api/')) return rooms.handle(req, res);
    return handleRequest(req, res, files);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  const rooms = createRoomService({
    databasePath: ':memory:', origin, secureCookies: false,
    onRoomChanged(id, guest) {
      if (guest) realtime.invalidate(id, guest);
      realtime.publish(id);
    }
  });
  const realtime = attachRealtime(server, rooms, {origin, voiceService:pilot});
  return { origin, async close() {
    realtime.close();
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
    rooms.close();
    await pilot?.drain();
  }};
}
