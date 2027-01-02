import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { attachRealtime } from '../server/realtime.js';

async function startRealtime(t, options, beforeOnline = () => {}) {
  const server = createServer();
  const members = new Set(['first', 'second']);
  let revision = 1;
  const presence = [];
  const service = {
    memberOnline(roomId, guestId) {
      beforeOnline(roomId, guestId);
      presence.push(['online', roomId, guestId]);
    },
    memberOffline(roomId, guestId) {
      presence.push(['offline', roomId, guestId]);
    },
    command(req, roomId, command) {
      if (command.type === 'fail') throw Object.assign(new Error(), {status: 409, code: 'STALE_ROUND'});
      return this.snapshot(this.resolveMember(req, roomId), roomId);
    },
    resolveMember(req, roomId) {
      const guestId = req.headers.cookie;
      if (roomId !== 'room' || !members.has(guestId)) throw new Error('Unknown member');
      return guestId;
    },
    snapshot(guestId, roomId) {
      return {
        roomId,
        revision,
        self: { memberId: guestId, journey: 'entered' },
        members: [...members].map((memberId) => ({ memberId, avatarId: 'guest', name: memberId }))
      };
    }
  };
  const realtime = attachRealtime(server, service, options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    realtime.close();
    return new Promise((resolve) => server.close(resolve));
  });
  const host = `127.0.0.1:${server.address().port}`;
  const origin = `http://${host}`;

  function connect(cookie, headers = { Origin: origin }, path = '/ws/rooms/room') {
    const socket = new WebSocket(`ws://${host}${path}`, { headers: { ...headers, Cookie: cookie } });
    t.after(() => socket.terminate());
    return socket;
  }

  return {
    connect,
    origin,
    realtime,
    members,
    presence,
    setRevision(value) {
      revision = value;
    }
  };
}

async function receive(socket) {
  const [data] = await once(socket, 'message');
  return JSON.parse(data.toString());
}

test('WebSocket sends private snapshots on connect, publish and sync', { timeout: 3000 }, async (t) => {
  const { connect, realtime, setRevision } = await startRealtime(t);
  const first = connect('first');
  const second = connect('second');
  const initial = await Promise.all([receive(first), receive(second)]);
  assert.equal(initial[0].type, 'room.changed');
  assert.equal(initial[0].snapshot.revision, 1);
  assert.equal(initial[0].snapshot.self.memberId, 'first');
  assert.equal(initial[1].snapshot.self.memberId, 'second');
  assert.deepEqual(initial[0].snapshot.members, initial[1].snapshot.members);

  const changed = Promise.all([receive(first), receive(second)]);
  setRevision(2);
  realtime.publish('room');
  assert.deepEqual(
    (await changed).map((message) => message.snapshot.revision),
    [2, 2]
  );

  const synced = receive(first);
  setRevision(3);
  first.send(JSON.stringify({ type: 'room.sync' }));
  assert.deepEqual(await synced, {
    type: 'room.changed',
    snapshot: { ...initial[0].snapshot, revision: 3 }
  });
});

test(
  'WebSocket authenticates membership and accepts upgrades only from the expected origin and path',
  { timeout: 3000 },
  async (t) => {
    const expectedOrigin = 'https://ktv.example';
    const { connect, origin } = await startRealtime(t, { origin: expectedOrigin });
    await assert.rejects(once(connect('first'), 'open'), /403/);
    await assert.rejects(once(connect('first', {}), 'open'), /403/);
    await assert.rejects(once(connect('first', { Origin: `${origin}.example` }), 'open'), /403/);
    await assert.rejects(once(connect('outsider', { Origin: expectedOrigin }), 'open'), /403/);
    await assert.rejects(once(connect('first', { Origin: expectedOrigin }, '/elsewhere'), 'open'), /404/);
    const message = await receive(connect('first', { Origin: expectedOrigin }));
    assert.equal(message.snapshot.roomId, 'room');
  }
);

test(
  'WebSocket revalidates members on sync and publication and can invalidate all departing guest connections',
  { timeout: 3000 },
  async (t) => {
    const { connect, members, realtime } = await startRealtime(t);
    const first = connect('first');
    const firstOther = connect('first');
    const second = connect('second');
    const secondOther = connect('second');
    await Promise.all([first, firstOther, second, secondOther].map(receive));

    members.delete('first');
    const syncedClose = once(first, 'close');
    first.send(JSON.stringify({ type: 'room.sync' }));
    assert.equal((await syncedClose)[0], 1008);

    const publishedClose = once(firstOther, 'close');
    const changed = Promise.all([receive(second), receive(secondOther)]);
    realtime.publish('room');
    assert.equal((await publishedClose)[0], 1008);
    assert.equal((await changed)[0].snapshot.members.length, 1);

    const invalidated = Promise.all([once(second, 'close'), once(secondOther, 'close')]);
    realtime.invalidate('room', 'second');
    assert.deepEqual(
      (await invalidated).map(([code]) => code),
      [1008, 1008]
    );
  }
);

test(
  'WebSocket reports first and last connections and reports reconnection during grace',
  { timeout: 3000 },
  async (t) => {
    const { connect, presence } = await startRealtime(t);
    const first = connect('first');
    const otherTab = connect('first');
    await Promise.all([receive(first), receive(otherTab)]);
    assert.deepEqual(presence, [['online', 'room', 'first']]);

    first.close();
    await once(first, 'close');
    assert.deepEqual(presence, [['online', 'room', 'first']]);

    otherTab.close();
    await once(otherTab, 'close');
    const resumed = connect('first');
    await receive(resumed);
    assert.deepEqual(presence, [
      ['online', 'room', 'first'],
      ['offline', 'room', 'first'],
      ['online', 'room', 'first']
    ]);
  }
);

test('WebSocket invalidation and shutdown emit offline once before closing', { timeout: 3000 }, async (t) => {
  const { connect, presence, realtime } = await startRealtime(t);
  const first = connect('first');
  const otherTab = connect('first');
  const second = connect('second');
  await Promise.all([receive(first), receive(otherTab), receive(second)]);

  const invalidated = Promise.all([once(first, 'close'), once(otherTab, 'close')]);
  realtime.invalidate('room', 'first');
  await invalidated;
  assert.deepEqual(
    presence.filter(([state]) => state === 'offline'),
    [['offline', 'room', 'first']]
  );

  const stopped = once(second, 'close');
  realtime.close();
  assert.deepEqual(
    presence.filter(([state]) => state === 'offline'),
    [
      ['offline', 'room', 'first'],
      ['offline', 'room', 'second']
    ]
  );
  await stopped;
  assert.equal(presence.length, 4);
});

test(
  'WebSocket closes a connection when membership expires during the upgrade',
  { timeout: 3000 },
  async (t) => {
    let expireDuringUpgrade = true;
    const { connect, presence } = await startRealtime(t, undefined, () => {
      if (expireDuringUpgrade) throw new Error('Membership expired during upgrade');
    });
    const expired = connect('first');
    const messages = [];
    expired.on('message', (data) => messages.push(data));
    assert.equal((await once(expired, 'close'))[0], 1008);
    assert.deepEqual(messages, []);
    assert.deepEqual(presence, []);

    expireDuringUpgrade = false;
    const resumed = await receive(connect('first'));
    assert.equal(resumed.snapshot.self.memberId, 'first');
    assert.deepEqual(presence, [['online', 'room', 'first']]);
  }
);

test('voice routes only between the current sockets and session IDs', {timeout: 3000}, async t => {
  const {connect} = await startRealtime(t);
  const a = connect('first'), b = connect('second'), sibling = connect('first');
  await Promise.all([a,b,sibling].map(receive));
  const sessionA = 'a'.repeat(32), sessionB = 'b'.repeat(32);
  const send = (ws, data) => ws.send(JSON.stringify(data));
  send(a, {type:'voice.join',session:sessionA});
  await receive(a);
  const bPeer = new Promise(resolve => {
    function listen(data) {
      if (JSON.parse(data).type !== 'voice.peer') return;
      b.off('message', listen);
      resolve();
    }
    b.on('message', listen);
  });
  const aPeer = receive(a);
  send(b, {type:'voice.join',session:sessionB});
  const [peer] = await Promise.all([aPeer,bPeer]);
  assert.equal(peer.from, 'second');
  const signal = {type:'voice.signal',to:'second',fromSession:sessionA,toSession:sessionB,sdp:{type:'offer',sdp:'valid'}};
  send(sibling,{...signal,sdp:{...signal.sdp,sdp:'wrong socket'}});
  send(a,{...signal,toSession:'old'});
  send(a,{...signal,from:'forged'});
  const delivered = await receive(b);
  assert.equal(delivered.from,'first');
  assert.deepEqual(delivered.sdp,signal.sdp);
});

test('room commands return private acknowledgements and typed errors to the sender', {timeout: 3000}, async t => {
  const {connect} = await startRealtime(t);
  const a = connect('first');
  await receive(a);
  a.send(JSON.stringify({type:'room.command',command:{id:'123',type:'journey.skip'}}));
  const reply = await receive(a);
  assert.equal(reply.type,'command.ack');
  assert.equal(reply.id,'123');
  assert.equal(reply.snapshot.self.memberId,'first');
  a.send(JSON.stringify({type:'room.command',command:{id:'456',type:'fail'}}));
  assert.deepEqual(await receive(a), {type:'command.error',id:'456',status:409,code:'STALE_ROUND'});
});

test('增量 ICE 仅双方声明能力时按当前会话转发，剔除伪造及无效字段', {timeout:4000}, async t => {
  const {connect}=await startRealtime(t);
  const a=connect('first'), b=connect('second');
  await Promise.all([receive(a),receive(b)]);
  const sid='a'.repeat(32), other='b'.repeat(32);
  const send=(ws,msg)=>ws.send(JSON.stringify(msg));
  send(a,{type:'voice.join',session:sid,ice:1});
  await receive(a);
  const peer=receive(a);
  const joined=new Promise(resolve=>b.on('message',data=>{
    const msg=JSON.parse(data);
    if(msg.type==='voice.peer') resolve(msg);
  }));
  send(b,{type:'voice.join',session:other,ice:1});
  for (const msg of await Promise.all([peer,joined])) assert.equal(msg.ice,1);
  const changes=[];
  b.on('message',data=>changes.push(JSON.parse(data).type));
  send(a,{type:'voice.join',session:sid});
  assert.equal((await receive(a)).type,'voice.joined');
  const target={to:'second',fromSession:sid,toSession:other,round:0};
  const candidate={candidate:'candidate:1 1 UDP 123 127.0.0.1 5000 typ host',sdpMid:'0',sdpMLineIndex:0,usernameFragment:'test'};
  const trickle={...target,type:'voice.ice',candidate};
  for(const change of [{toSession:'expired'},{fromSession:'expired'},{round:-1},{round:1.5},
      {candidate:{...candidate,candidate:'candidate:x\r\nextra'}},{candidate:{...candidate,sdpMLineIndex:-1}},
      {candidate:{...candidate,candidate:'candidate:'+'x'.repeat(2049)}}]) send(a,{...trickle,...change});
  send(a,{...trickle,from:'second',candidate:{...candidate,extra:true}});
  assert.deepEqual(await receive(b),{type:'voice.ice',from:'first',fromSession:sid,toSession:other,round:0,candidate});
  assert.deepEqual(changes,['voice.ice']);
  send(b,{type:'voice.restart',fromSession:other,toSession:sid,to:'first',round:0});
  assert.deepEqual(await receive(a),{type:'voice.restart',from:'second',fromSession:other,toSession:sid,round:0});
  send(a,{...target,type:'voice.signal',round:1,sdp:{type:'offer',sdp:'restart'}});
  assert.equal((await receive(b)).round,1);
});

test('旧成员加入不启用增量 ICE，仍传递完整 SDP', {timeout:3000}, async t=>{
  const {connect}=await startRealtime(t);
  const a=connect('first'), b=connect('second');
  await Promise.all([receive(a),receive(b)]);
  const sid='a'.repeat(32), other='b'.repeat(32);
  a.send(JSON.stringify({type:'voice.join',session:sid,ice:1}));
  await receive(a);
  b.send(JSON.stringify({type:'voice.join',session:other}));
  assert.equal((await receive(a)).ice,undefined);
  const target={fromSession:other,toSession:sid,to:'first'};
  b.send(JSON.stringify({...target,type:'voice.restart',round:0}));
  b.send(JSON.stringify({...target,type:'voice.signal',sdp:{type:'offer',sdp:'full'}}));
  assert.equal((await receive(a)).sdp.sdp,'full');
});
