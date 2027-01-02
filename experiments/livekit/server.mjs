import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { AccessToken, TrackSource, RoomServiceClient, TokenVerifier } from 'livekit-server-sdk';
import { sessions } from '../../server/voice-sessions.js';

export async function startPilot({red=false, monitor=false, revocation=true} = {}) {
  const bin = process.env.LIVEKIT_BIN || 'livekit-server';
  if (execFileSync(bin,['--version'],{encoding:'utf8'}).trim() !== 'livekit-server version 1.14.1')
    throw Error('Expected livekit-server 1.14.1');
  const socket = createServer().listen(0,'127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  const stats = monitor ? createServer().listen(0,'127.0.0.1') : null;
  if (stats) await once(stats, 'listening');
  const metricsPort = stats?.address().port;
  stats?.close();
  socket.close();
  await once(socket, 'close');
  const key = randomUUID(), secret = randomBytes(32).toString('hex');
  const prometheus = monitor ? {port:metricsPort, username:'probe', password:randomUUID()} : undefined;
  const config = { port, prometheus, bind_addresses:['127.0.0.1'], keys:{[key]:secret},
    token_revocation:{enabled:revocation},
    rtc:{node_ip:'127.0.0.1', tcp_port:0, udp_port:port, enable_loopback_candidate:true,
      ips:{includes:['127.0.0.1/32']}, stun_servers:['127.0.0.1:'+port]} };
  const child = spawn(bin, [], {stdio:'ignore', env:{LIVEKIT_CONFIG:JSON.stringify(config)}});
  const done = once(child,'exit');
  const stop = () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); };
  const interrupt = () => process.exit(130);
  process.once('exit', stop);
  process.once('SIGTERM', interrupt);
  process.once('SIGINT', interrupt);
  async function close() {
    stop();
    await done;
    process.off('exit', stop);
    process.off('SIGTERM', interrupt);
    process.off('SIGINT', interrupt);
  }
  const http = 'http://127.0.0.1:'+port;
  const admin = new RoomServiceClient(http,key,secret);
  async function metrics() {
    const auth = Buffer.from('probe:'+prometheus.password).toString('base64');
    const res = await fetch('http://127.0.0.1:'+metricsPort+'/', {
      headers:{Authorization:'Basic '+auth}, signal:AbortSignal.timeout(3000), redirect:'error'
    });
    if (!res.ok) throw Error('LiveKit metrics unavailable');
    return res.text();
  }
  const verifier = new TokenVerifier(key,secret);
  const issue = async (room,identity,mode,ttl=60) => {
    const mic = mode === 'mic';
    const token = new AccessToken(key,secret,{identity,ttl});
    token.addGrant({roomJoin:true, room, canSubscribe:true, canPublish:mic, canPublishData:false,
      ...(mic ? {canPublishSources:[TrackSource.MICROPHONE]} : {})});
    const jwt = await token.toJwt();
    const {video,sub} = await verifier.verify(jwt);
    if (sub !== identity || video.room !== room || !video.roomJoin || !video.canSubscribe ||
        video.canPublish !== mic || video.canPublishData !== false || video.roomAdmin ||
        (mic && video.canPublishSources.join() !== 'microphone')) throw Error('Invalid grant');
    return jwt;
  };
  const revoke = (room,identity) => admin.removeParticipant(room,identity,{
    revokeTokenTs:BigInt(Math.floor(Date.now()/1000)+5)
  });
  try {
    for (let i=0; i<80; i++) {
      if (child.exitCode !== null) break;
      try {
        await admin.listRooms();
        const url = http.replace('http:', 'ws:');
        return {...sessions({issue,revoke,stop,url,red}), close, exited:done, admin, url, issue, revoke,
          appEnvironment:() => ({
            KTV_VOICE_TRANSPORT:'livekit',LIVEKIT_API_KEY:key,LIVEKIT_API_SECRET:secret,
            LIVEKIT_URL:url,LIVEKIT_API_URL:http
          }),
          ...(monitor ? {metrics} : {})};
      } catch { await sleep(100); }
    }
    throw Error('Local LiveKit did not start');
  } catch (error) {
    await close();
    throw error;
  }
}
