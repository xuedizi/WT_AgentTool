import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { startPilot } from './server.mjs';

// Run the shipping server with a private SFU. Never propagate real room or TURN settings.
export async function application(pilot,port=0) {
  const child=spawn(process.execPath,['scripts/serve.mjs'],{
    env:{PATH:process.env.PATH,HOST:'127.0.0.1',PORT:String(port),KTV_DATABASE:':memory:',...pilot.appEnvironment()},
    stdio:['ignore','pipe','inherit']
  });
  const done=once(child,'exit');
  const close=async()=>{ if(child.exitCode==null && child.signalCode==null) child.kill('SIGTERM'); await done; };
  const timer=setTimeout(()=>void close(),25000);
  try {
    for await (const line of createInterface({input:child.stdout})) {
      const match=/^KTV ready: http:\/\/localhost:(\d+)\/$/.exec(line);
      if(match) return {origin:'http://127.0.0.1:'+match[1],close,done};
    }
    throw Error('Application failed to start');
  } finally { clearTimeout(timer); }
}

export async function preview() {
  const pilot=await startPilot();
  let app;
  try {
    app=await application(pilot,Number(process.env.PORT||4173));
    console.log('LiveKit · '+app.origin);
    await Promise.race([app.done,pilot.exited]);
  } finally {
    try { await app?.close(); } finally { await pilot.close(); }
  }
}
