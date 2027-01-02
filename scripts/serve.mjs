import { bailianProvider } from '../server/bailian.js';
import { createSofaService } from '../server/sofa-service.js';
import { livekitConfig, startLivekit } from '../server/livekit.js';
import http from 'node:http';
import { resolve } from 'node:path';
import { handleRequest } from './server-handler.mjs';
import { createRoomService } from '../server/api.js';
import { attachRealtime } from '../server/realtime.js';

const port = Number(process.env.PORT || 4173);
const databasePath = process.env.KTV_DATABASE || resolve(import.meta.dirname, '../data/v2/rooms.sqlite');
const origin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : undefined;

const config = livekitConfig(process.env);
const livekit = config && await startLivekit(config);
const sofaService = createSofaService(bailianProvider(process.env));
const rooms = createRoomService({
  sofaAvailable: () => sofaService && !sofaService.status().blocked,
  livekit:!!livekit,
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
  return handleRequest(req, res, livekit?.files);
});
if (process.env.KTV_SOFA_CHAT === 'bailian' && !sofaService)
  console.warn('百炼未启用，请核对北京工作空间、密钥及免费额度用完即停确认。当前使用预设聊天。');
const realtime = attachRealtime(server, rooms, { origin, voiceService:livekit?.service, sofaService });
server.on('close', () => rooms.close());
async function stop() {
  realtime.close();
  server.close();
  await livekit?.service.drain().catch(() => { process.exitCode = 1; });
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
server.once('error', (error) => {
  console.error(`无法启动服务：${error.message}`);
  process.exitCode = 1;
  stop();
});
server.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log(livekit ? 'Voice: LiveKit' : 'Voice: Mesh');
  console.log(`KTV ready: http://localhost:${server.address().port}/`);
});
