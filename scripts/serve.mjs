import http from 'node:http';
import { resolve } from 'node:path';
import { handleRequest } from './server-handler.mjs';
import { createRoomService } from '../server/api.js';
import { attachRealtime } from '../server/realtime.js';

const port = Number(process.env.PORT || 4173);
const databasePath = process.env.KTV_DATABASE || resolve(import.meta.dirname, '../data/v2/rooms.sqlite');
const origin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : undefined;

const rooms = createRoomService({
  databasePath,
  origin,
  secureCookies: origin?.startsWith('https://') || process.env.NODE_ENV === 'production',
  onRoomChanged(roomId, departedGuestId) {
    if (departedGuestId) realtime.invalidate(roomId, departedGuestId);
    realtime.publish(roomId);
  }
});
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return rooms.handle(req, res);
  return handleRequest(req, res);
});
const realtime = attachRealtime(server, rooms, { origin });
server.on('close', () => rooms.close());
function stop() {
  realtime.close();
  server.close();
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
server.once('error', (error) => {
  console.error(`无法启动服务：${error.message}`);
  process.exitCode = 1;
  stop();
});
server.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log(`KTV ready: http://localhost:${server.address().port}/`);
});
