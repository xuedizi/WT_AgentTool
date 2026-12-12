import { createHmac } from 'node:crypto';

export function iceConfiguration(memberId, env = process.env, now = Date.now()) {
  const urls = (value, protocol) =>
    (value || '')
      .split(',')
      .map((url) => url.trim())
      .filter((url) => protocol.test(url));
  const iceServers = [];
  const stun = urls(env.STUN_URLS, /^stuns?:/i);
  if (stun.length) iceServers.push({ urls: stun });
  const turn = urls(env.TURN_URLS, /^turns?:/i);
  if (turn.length && env.TURN_SECRET) {
    const username = Math.floor(now / 1000) + 3600 + ':' + memberId;
    const credential = createHmac('sha1', env.TURN_SECRET).update(username).digest('base64');
    iceServers.push({ urls: turn, username, credential });
  }
  return { iceServers, iceTransportPolicy: env.TURN_FORCE_RELAY === '1' ? 'relay' : 'all' };
}
