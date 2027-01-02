import { handshake } from '../../server/livekit-handshake.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checks(pages, pilot) {
  const [a,b,c] = pages;
  const button = (page,name) => page.getByRole('button',{name,exact:true});
  const speaker = a.locator('.members li').filter({hasText:'商务西装 2'});
  await speaker.getByText('正在发言').waitFor();
  await speaker.getByRole('slider').fill('25');
  const audio = a.locator('audio[playsinline]');
  assert.equal(await audio.count(),1);
  assert.equal(await audio.evaluate(el => el.volume),.2);
  await speaker.getByRole('button').click();
  assert.ok(await audio.evaluate(el => el.muted));
  await speaker.getByRole('button').click();
  await speaker.getByText('正在发言').waitFor();
  const [room] = await pilot.admin.listRooms();
  const list = await pilot.admin.listParticipants(room.name);
  assert.equal(list.length,10);
  assert.equal(list.filter(p => p.permission.canPublish).length,2);
  assert.equal(list.filter(p => p.tracks.length).length,2);
  assert.ok(list.every(p => p.permission.canSubscribe && !p.permission.canPublishData));
  console.log('PASS isolated mix and 2 publishers, 8 listeners');

  await b.evaluate(() => window.roomSocket.close());
  await audio.waitFor({state:'detached'});
  await b.getByText('已连接',{exact:true}).waitFor();
  await button(b,'开麦').click();
  await speaker.getByText('正在发言').waitFor();
  assert.equal(await audio.evaluate(el => el.volume),.2);
  const other = await b.context().newPage();
  other.setDefaultTimeout(15000);
  await other.goto(new URL(b.url()).origin);
  await other.getByText('已连接',{exact:true}).waitFor();
  await other.getByText('声音设置',{exact:true}).click();
  await other.evaluate(() => {
    const devices = navigator.mediaDevices;
    const capture = devices.getUserMedia.bind(devices);
    devices.getUserMedia = () => {
      devices.getUserMedia = capture;
      return Promise.reject(new DOMException('Denied','NotAllowedError'));
    };
  });
  await button(other,'开麦').click();
  await b.getByText('语音已切换到另一个页面').waitFor();
  await b.waitForFunction(() => window.connections.every(pc => pc.connectionState === 'closed'));
  await other.waitForFunction(() => document.querySelector('audio[playsinline]')?.paused === false);
  assert.ok(await other.evaluate(() => window.connections.every(pc =>
    pc.getSenders().every(s => !s.track || s.track.readyState === 'ended'))));
  await audio.waitFor({state:'detached'});
  await button(other,'开麦').click();
  await speaker.getByText('正在发言').waitFor();
  assert.equal(await audio.evaluate(el => el.volume),.2);
  console.log('PASS page replacement, denied microphone, listen-only and upgrade');
  c.once('dialog', dialog => dialog.accept());
  await button(c,'离开包厢').click();
  await button(c,'开始体验').waitFor();
  await c.waitForFunction(() => window.connections.every(pc => pc.connectionState === 'closed'));
  assert.equal(await c.locator('audio[playsinline]').count(),0);
  console.log('PASS WS cleanup, manual rejoin with retained volume and room exit');

  await revocation(a,pilot);
}

// Disposable probe, unrelated to room users. Credentials live only in the test process and page.
export async function revocation(page,pilot) {
  const name = randomUUID(), id = randomUUID();
  const token = await pilot.issue(name,id,'listen');
  await page.evaluate(async ({url,token}) => {
    const room = new LivekitClient.Room();
    window.probe = {room,token,url};
    await room.connect(url,token,{autoSubscribe:false,rtcConfig:{iceServers:[]}});
  }, {token,url:pilot.url});
  await page.waitForFunction(() => !!window.probe.room.engine.token &&
    window.probe.room.engine.token !== window.probe.token);
  const refresh = await page.evaluate(() => window.probe.room.engine.token);
  await pilot.revoke(name,id);
  await page.waitForFunction(() => window.probe.room.state === 'disconnected');
  await page.evaluate(() => { delete window.probe; });

  const unused = randomUUID();
  const pending = await pilot.issue(name,unused,'mic');
  await pilot.revoke(name,unused);
  for (const credential of [token,refresh,pending]) assert.equal(await handshake(pilot.url, credential),401);
  assert.equal(await handshake(pilot.url, await pilot.issue(name,randomUUID(),'listen')),101);
  console.log('PASS participant removed, original, refreshed and unused grants rejected, new identity accepted');
}
