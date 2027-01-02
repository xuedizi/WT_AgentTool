import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { iceConfiguration } from '../../server/ice.js';

const host = '127.0.0.1';

// One shared uplink per browser, including all its Mesh connections. The
// channel sees TURN datagrams only. Never inspect, persist or log the payload.
export function channel(profile, seed) {
  if (profile === 'offline') {
    const counts = {blockedUp:0,blockedDown:0};
    return {counts,schedule(up) {
      counts[up ? 'blockedUp' : 'blockedDown']++;
      return null;
    }};
  }
  const constrained = profile === 'limited';
  const delayed = constrained || profile === 'loss';
  const rate = 256/8; // bytes/ms
  const burst = rate*50;
  let credit = burst, previous = 0;
  const random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const counts = {sent:0, randomDrops:0, capDrops:0, upstreamBytes:0};
  return { counts, schedule(up,bytes,now) {
    if (up) {
      if (constrained) {
        credit = Math.min(burst,credit+(now-previous)*rate);
        previous = now;
        if (credit < bytes) { counts.capDrops++; return null; }
        credit -= bytes;
      }
      if (profile === 'loss' && random() < .05) { counts.randomDrops++; return null; }
      counts.sent++;
      counts.upstreamBytes += bytes;
    }
    return delayed ? 30 + Math.floor(random()*21) : 0;
  }};
}

async function bind() {
  const socket = createSocket('udp4');
  socket.bind(0,host);
  await once(socket,'listening');
  return socket;
}

export async function startRelay() {
  const bin = process.env.COTURN_BIN || 'turnserver';
  if (execFileSync(bin,['--version'],{encoding:'utf8'}).trim() !== '4.19.2')
    throw Error('Expected coturn 4.19.2');
  const reserve = await bind();
  const port = reserve.address().port;
  reserve.close();
  const secret = randomBytes(32).toString('hex');
  const dir = await mkdtemp(join(tmpdir(),'ktv-coturn-'));
  const path = join(dir,'local.conf');
  await writeFile(path,[
    'listening-ip='+host, 'relay-ip='+host, 'listening-port='+port, 'no-tcp', 'no-tcp-relay',
    'no-dtls', 'no-tls', 'realm=lab.invalid', 'use-auth-secret', 'static-auth-secret='+secret,
    'allow-loopback-peers', 'denied-peer-ip=0.0.0.0-255.255.255.255', 'allowed-peer-ip='+host,
    'no-multicast-peers', 'relay-threads=1', 'no-cli', 'cli-password='+randomUUID(),
    'log-file=stdout', 'userdb='+join(dir,'users.sqlite'), 'pidfile='+join(dir,'turn.pid')
  ].join('\n')+'\n',{mode:0o600});
  const proc = spawn(bin,['-c',path],{stdio:'ignore'});
  const exited = once(proc,'exit');
  const sockets = new Set(), links = [], bindings = [];
  let closed = false;
  function stop() {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
  }
  const interrupt = () => process.exit(130);
  function cleanup() {
    stop();
    rmSync(dir,{recursive:true,force:true});
  }
  process.once('exit',cleanup);
  process.once('SIGINT',interrupt);
  process.once('SIGTERM',interrupt);
  async function close() {
    closed = true;
    for (const socket of sockets) socket.close();
    stop();
    await exited;
    await rm(dir,{recursive:true,force:true});
    process.off('exit',cleanup);
    process.off('SIGINT',interrupt);
    process.off('SIGTERM',interrupt);
  }
  await sleep(600);
  if (proc.exitCode !== null) {
    await close();
    throw Error('Local TURN process unavailable');
  }
  async function client() {
    const front = await bind();
    sockets.add(front);
    const index = links.length;
    links.push(channel('clean',index+1));
    // Chromium can send to loopback from a socket bound to another local interface.
    const local = new Set(Object.values(networkInterfaces()).flat().map(net=>net.address));
    const clients = new Map();
    bindings.push(clients);
    function forward(up,bytes,deliver) {
      const delay = links[index].schedule(up,bytes,performance.now());
      if (delay === 0) deliver();
      else if (delay !== null) setTimeout(() => { if (!closed) deliver(); }, delay);
    }
    front.on('message',(data,from) => {
      if (closed || !local.has(from.address)) return;
      const key = from.address + '/' + from.port;
      let back = clients.get(key);
      if (!back) {
        back = createSocket('udp4');
        sockets.add(back);
        clients.set(key,back);
        back.on('message',(reply,source) => {
          if (source.address === host && source.port === port && !closed)
            forward(false,reply.length,() => {
              if (clients.get(key)===back) front.send(reply,from.port,from.address);
            });
        });
        back.bind(0,host);
      }
      forward(true,data.length,() => {
        if (clients.get(key)===back) back.send(data,port,host);
      });
    });
    return iceConfiguration(randomUUID(),{TURN_FORCE_RELAY:'1', TURN_SECRET:secret,
      TURN_URLS:'turn:'+host+':'+front.address().port+'?transport=udp'});
  }
  return {client, close, set(profile,index) {
    if (index != null && !links[index]) throw Error('Unknown relay client');
    links.forEach((_,i)=>{if (index == null || i===index) links[i]=channel(profile,i+1);});
  }, rebind(index) {
    // Reserve old ports until shutdown. The new TURN allocation must use a new source port.
    const clients = bindings[index];
    if (!clients?.size) throw Error('Missing active relay binding');
    for (const back of clients.values()) back.removeAllListeners('message');
    clients.clear();
  }, totals() {
    const totals = {};
    for (const link of links) for (const [name,value] of Object.entries(link.counts))
      totals[name] = (totals[name] ?? 0)+value;
    return totals;
  }};
}
