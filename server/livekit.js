import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { AccessToken, TrackSource, RoomServiceClient } from 'livekit-server-sdk';
import { sessions } from './voice-sessions.js';
import { handshake } from './livekit-handshake.js';
import { iceConfiguration } from './ice.js';

export function livekitConfig(env) {
  const production = env.NODE_ENV === 'production';
  const configured = ['LIVEKIT_URL','LIVEKIT_API_URL','LIVEKIT_API_KEY','LIVEKIT_API_SECRET']
    .some(name => env[name] !== undefined);
  const mode = env.KTV_VOICE_TRANSPORT ?? (production || configured ? 'livekit' : 'mesh');
  if (mode === 'mesh') return null;
  const error = () => { throw Error('Invalid LiveKit configuration. Check transport, URLs and credentials.'); };
  const key = env.LIVEKIT_API_KEY, secret = env.LIVEKIT_API_SECRET;
  if (mode !== 'livekit' || !/^[\w-]{4,128}$/.test(key ?? '') || !secret || secret.length < 32) error();
  function endpoint(value, internal) {
    if (!URL.canParse(value)) error();
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') error();
    const local = ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
    if (internal) {
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (local || url.hostname === 'livekit'))) error();
    } else if (url.protocol !== 'wss:' && !(local && !production && url.protocol === 'ws:')) error();
    return url.origin;
  }
  const url = endpoint(env.LIVEKIT_URL,false);
  const api = endpoint(env.LIVEKIT_API_URL ?? url.replace(/^ws/,'http'),true);
  return {key,secret,url,api};
}

export async function livekitAssets() {
  const read = path => readFile(new URL(path,import.meta.url));
  const sdk = await read('../node_modules/livekit-client/dist/livekit-client.umd.js');
  if (createHash('sha256').update(sdk).digest('hex') !==
    'd82d9d2075fd0b0dfb28d3f00f2e6149932f2f04289f00c29f0bbb18cc246eac') {
    throw Error('Unexpected LiveKit browser SDK');
  }
  return new Map([
    ['/v2/voice-transport.js',await read('../v2/livekit-voice.js')],
    ['/vendor/livekit-2.26.3.js',sdk],
    ['/vendor/livekit-LICENSE.txt',await read('../node_modules/livekit-client/LICENSE')]
  ]);
}

export async function signJoin({key,secret},room,identity,mode) {
  const token = new AccessToken(key,secret,{identity,ttl:60});
  const mic = mode === 'mic';
  token.addGrant({roomJoin:true,room,canSubscribe:true,canPublish:mic,canPublishData:false,
    ...(mic ? {canPublishSources:[TrackSource.MICROPHONE]} : {})});
  return token.toJwt();
}

export async function revokeParticipant(admin,room,identity) {
  // Each grant has its own identity. Repeat the same cutoff after a transport error.
  const options = {revokeTokenTs:BigInt(Math.floor(Date.now()/1000)+5)};
  try {
    await admin.removeParticipant(room,identity,options);
  } catch {
    await sleep(250);
    await admin.removeParticipant(room,identity,options);
  }
}

export async function startLivekit(config,env=process.env) {
  const admin = new RoomServiceClient(config.api,config.key,config.secret,{requestTimeout:4,failover:false});
  const issue = (room,identity,mode) => signJoin(config,room,identity,mode);
  const revoke = (room,identity) => revokeParticipant(admin,room,identity);
  // Verify enforcement, including an unused grant, before admitting the first member.
  const probe = randomUUID(), id = randomUUID();
  const token = await issue(probe,id,'listen');
  const endpoint = config.api.replace(/^http/,'ws');
  try {
    await admin.listRooms([probe]);
    if (await handshake(endpoint,await issue(probe,randomUUID(),'listen')) !== 101) throw Error();
    await revoke(probe,id);
    if (await handshake(endpoint,token) !== 401) throw Error();
  } catch {
    throw Error('LiveKit preflight failed. Check endpoint, credentials and token revocation.');
  } finally {
    await admin.deleteRoom(probe).catch(()=>{});
  }
  const files = await livekitAssets();
  const service = sessions({
    issue,revoke,url:config.url,
    ice:identity => {
      const rtc = iceConfiguration(identity,env);
      return rtc.iceServers.length ? rtc : undefined;
    },
    async isolate(name) {
      console.error('LiveKit media control failed. Affected voice room suspended.');
      // Close the affected SFU room before admitting anyone to a fresh room.
      for (const delay of [0,1000,3000]) {
        await sleep(delay);
        try {
          if ((await admin.listRooms([name])).length) await admin.deleteRoom(name);
          return;
        } catch { /* retain the admission block until removal is confirmed */ }
      }
      throw Error('LiveKit room cleanup unavailable');
    }
  });
  return {files,service};
}
