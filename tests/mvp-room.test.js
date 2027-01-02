import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomService } from '../server/api.js';

test('persistent independent guest identities, idempotent rooms, member projection and capacity', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ktv-rooms-'));
  const changes = [];
  const options = {
    databasePath: join(directory, 'rooms.sqlite'),
    secureCookies: false,
    onRoomChanged: (...args) => changes.push(args)
  };
  let service = createRoomService(options);
  const server = createServer((req, res) => service.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    service.close();
    await rm(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(path, method = 'GET', cookie = '', body, origin = base) {
    const response = await fetch(base + '/api/' + path, {
      method,
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    return {
      status: response.status,
      body: await response.json(),
      cookie: response.headers.get('set-cookie')
    };
  }
  assert.equal((await request('me')).status, 401);
  assert.equal((await request('sessions', 'POST', '', { email: 'bad' })).status, 400);
  const cookies = [];
  const ids = new Set();
  for (let i = 0; i < 11; i++) {
    const registered = await request('sessions', 'POST', '', { email: 'same@example.com' });
    assert.match(registered.cookie, /HttpOnly/i);
    const cookie = registered.cookie.split(';')[0];
    cookies.push(cookie);
    const me = await request('me/avatar', 'PUT', cookie, { avatarId: 'suit' });
    ids.add(me.body.guestId);
  }
  assert.equal(ids.size, 11);
  const original = (await request('me', 'GET', cookies[0])).body;
  const renewed = await request('sessions', 'POST', cookies[0], { email: 'same@example.com' });
  assert.deepEqual(renewed.body, original);
  assert.equal((await request('me/avatar', 'PUT', cookies[0], { avatarId: 'admin' })).status, 400);
  assert.equal(
    (await request('rooms', 'POST', cookies[0], { requestId: 'bad' }, 'https://other.test')).status,
    403
  );
  for (const displayTitle of ['林总总', '', '<b>', '123', 'name@example.org', null]) {
    const bad = await request('rooms', 'POST', cookies[0], { requestId: 'new', displayTitle });
    assert.equal(bad.body.code, 'INVALID_TITLE');
  }
  const create = () => request('rooms', 'POST', cookies[0], { requestId: 'new', displayTitle: '欧阳总' });
  const room = (await create()).body;
  assert.ok(room.roomId);
  assert.equal((await create()).body.roomId, room.roomId);
  for (const requestId of ['new', 'same-room']) {
    const retry = await request('rooms', 'POST', cookies[0], { requestId, displayTitle: '改名' });
    assert.equal(retry.body.members[0].name, '欧阳总');
    assert.equal(retry.body.revision, room.revision);
  }
  const path = 'rooms/' + room.roomId;
  const invite = (await request(path + '/invite', 'POST', cookies[0])).body.url;
  const token = new URL(invite, base).searchParams.get('invite');
  const joinPath = 'invites/' + token + '/join';
  for (const [index, cookie] of cookies.slice(1, 9).entries()) {
    const displayTitle = ['林', '欧阳', '周', '孙', '王', '李', '钱', '赵'][index];
    const joined = await request(joinPath, 'POST', cookie, { requestId: 'join', displayTitle });
    assert.equal(joined.body.members.at(-1).name, displayTitle + '总');
    assert.ok(joined.body.self.memberId);
  }
  const contenders = cookies.slice(9);
  const attempts = await Promise.all(contenders.map(cookie => request(joinPath, 'POST', cookie, { requestId: 'race' })));
  assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409]);
  const outsider = contenders[attempts.findIndex(response => response.body.code === 'ROOM_FULL')];
  assert.ok(outsider);
  assert.equal(
    (await request(joinPath, 'POST', outsider, { requestId: 'join', memberId: room.self.memberId })).body
      .code,
    'ROOM_FULL'
  );
  assert.equal((await request(path + '?memberId=' + room.self.memberId, 'GET', outsider)).status, 403);
  const nickname=(cookie,value)=>service.nickname({headers:{cookie}},room.roomId,value);
  const beforeMemory=changes.length;
  assert.equal(nickname(cookies[0],'小林'),true);
  assert.equal(nickname(cookies[0]),'小林');
  assert.equal(nickname(cookies[1]),undefined);
  assert.throws(()=>nickname(outsider,'小林'),{code:'NOT_MEMBER'});
  assert.equal(changes.length,beforeMemory);
  assert.doesNotMatch(JSON.stringify((await request(path,'GET',cookies[1])).body),/小林/);
  service.close();
  service = createRoomService(options);
  assert.equal(nickname(cookies[0]),undefined);
  const snapshot = (await request(path, 'GET', cookies[0])).body;
  assert.deepEqual(snapshot.members.map(member => member.slot), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(snapshot.self.memberId, room.self.memberId);
  assert.deepEqual(snapshot.members.slice(0,3).map(m => m.name), ['欧阳总','林总','欧阳总']);
  assert.equal(snapshot.members.at(-1).name, '来宾');
  assert.doesNotMatch(JSON.stringify(snapshot), /same@example|guestId|token/i);
  assert.equal(
    (await request(joinPath, 'POST', cookies[1], { requestId: 'join' })).body.revision,
    snapshot.revision
  );
  assert.equal(
    (await request('rooms', 'POST', cookies[1], { requestId: 'join' })).body.code,
    'REQUEST_CONFLICT'
  );
  const previous = (await request('rooms', 'POST', outsider, { requestId: 'old' })).body;
  const transfer = { requestId: 'transfer', replaceRoomId: previous.roomId, displayTitle: '秦总' };
  const previousGuest = (await request('me', 'GET', outsider)).body.guestId;
  const beforeTransfer = changes.length;
  assert.equal(
    (await request(joinPath, 'POST', outsider, { ...transfer, replaceRoomId: 'wrong' })).body.code,
    'ALREADY_IN_ROOM'
  );
  assert.equal((await request(joinPath, 'POST', outsider, transfer)).body.code, 'ROOM_FULL');
  assert.equal((await request('me', 'GET', outsider)).body.roomId, previous.roomId);
  assert.equal(changes.length, beforeTransfer);
  const { self } = (await request(path, 'GET', cookies[2])).body;
  const releasedSlot = snapshot.members.find(member => member.memberId === self.memberId).slot;
  nickname(cookies[2],'阿明');
  const left = await request(path + '/leave', 'POST', cookies[2]);
  assert.equal(left.body.roomId, null);
  assert.equal((await request(path, 'GET', cookies[2])).status, 403);
  const replacement = await request(joinPath, 'POST', outsider, transfer);
  assert.deepEqual((await request(joinPath, 'POST', outsider, transfer)).body, replacement.body);
  assert.equal((await request('rooms/' + previous.roomId, 'GET', outsider)).status, 403);
  assert.deepEqual(changes.slice(-2), [[previous.roomId, previousGuest], [room.roomId]]);
  assert.equal(nickname(outsider),undefined);
  assert.equal(replacement.body.members.length, 10);
  assert.equal(replacement.body.members.find(member => member.memberId === replacement.body.self.memberId).slot, releasedSlot);
  assert.equal(replacement.body.members.find(m => m.slot === releasedSlot).name, '秦总');
  assert.equal(new Set(replacement.body.members.map((member) => member.name)).size, 10);
  const inspector = new DatabaseSync(options.databasePath);
  try {
    assert.notEqual(inspector.prepare('SELECT token_hash FROM invites').get().token_hash, token);
    inspector.exec('UPDATE invites SET expires_at=0');
    assert.equal(
      (await request(joinPath, 'POST', cookies[2], { requestId: 'expired' })).body.code,
      'INVITE_EXPIRED'
    );
  } finally {
    inspector.close();
  }
});

test('presence retains active members, restores deadlines, releases expired seats', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ktv-presence-'));
  let time = 1000;
  const changes = [];
  const options = {
    databasePath: join(directory, 'rooms.sqlite'),
    secureCookies: false,
    graceMs: 100,
    now: () => time,
    onRoomChanged: (...args) => changes.push(args)
  };
  let service = createRoomService(options);
  const server = createServer((req, res) => service.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    service.close();
    await rm(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  let cookie = '';
  async function request(path, method, data) {
    const response = await fetch(base + '/api/' + path, {
      method,
      headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return response.json();
  }
  const { guestId } = await request('sessions', 'POST', { email: 'presence@example.com' });
  await request('me/avatar', 'PUT', { avatarId: 'street' });
  const { roomId } = await request('rooms', 'POST', { requestId: 'first', displayTitle: '林总' });
  time += 80;
  service.memberOnline(roomId, guestId);
  time += 200;
  assert.equal((await request('me', 'GET')).roomId, roomId);
  service.memberOffline(roomId, guestId);
  time += 90;
  service.memberOnline(roomId, guestId);
  time += 20;
  assert.equal((await request('me', 'GET')).roomId, roomId);
  service.close();
  service = createRoomService(options);
  time += 80;
  assert.equal((await request('me', 'GET')).roomId, roomId);
  service.close();
  service = createRoomService(options);
  time += 21;
  assert.equal((await request('me', 'GET')).roomId, null);
  assert.deepEqual(changes.at(-1), [roomId, guestId]);
  const second = await request('rooms', 'POST', { requestId: 'second' });
  assert.equal(second.members[0].name, '来宾');
  const link = await request('rooms/' + second.roomId + '/invite', 'POST');
  const joinPath = 'invites/' + new URL(link.url, base).searchParams.get('invite') + '/join';
  time += 101;
  assert.equal((await request('me', 'GET')).roomId, null);
  assert.deepEqual(changes.at(-1), [second.roomId, guestId]);
  time += 599_000;
  service.close();
  service = createRoomService(options);
  const rejoined = await request(joinPath, 'POST', { requestId: 'return' });
  assert.equal(rejoined.roomId, second.roomId);
  assert.equal(rejoined.members.length, 1);
  await request('rooms/' + second.roomId + '/leave', 'POST');
  time += 599_000;
  service.close();
  service = createRoomService(options);
  time += 1001;
  assert.equal((await request(joinPath, 'POST', { requestId: 'late' })).code, 'INVITE_EXPIRED');
});

test('管家记忆限本次成员，保席重连延续，忘记、离席重进及过期释放后清空',async t=>{
  let now=1000;
  const service=createRoomService({secureCookies:false,now:()=>now,graceMs:90000});
  const server=createServer((req,res)=>service.handle(req,res));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));service.close();});
  const base='http://127.0.0.1:'+server.address().port;
  async function send(path,cookie='',body={},method='POST') {
    const res=await fetch(base+'/api/'+path,{method,headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
    const json=await res.json();
    assert.ok(res.ok,path+' '+json.code);
    return {...json,cookie:res.headers.get('set-cookie')?.split(';')[0]};
  }
  async function guest() {
    const {cookie}=await send('sessions','',{email:'test@example.org'});
    const {guestId}=await send('me/avatar',cookie,{avatarId:'suit'},'PUT');
    return {cookie,guestId,req:{headers:{cookie}}};
  }
  const a=await guest(), b=await guest();
  const {roomId}=await send('rooms',a.cookie,{requestId:'create'});
  const path='rooms/'+roomId;
  const {url}=await send(path+'/invite',a.cookie);
  const join='invites/'+new URL(url,base).searchParams.get('invite')+'/join';
  await send(join,b.cookie,{requestId:'join1'});
  const notes=(user,value)=>service.hostessMemory(user.req,roomId,value);
  const detail={nickname:'小南',preference:'活泼'};
  service.memberOnline(roomId,b.guestId);
  notes(b,detail);
  assert.deepEqual(notes(a),{});
  assert.equal(service.nickname(b.req,roomId),undefined);
  for (const guest of [a,b])
    assert.doesNotMatch(JSON.stringify(service.snapshot(guest.guestId,roomId)),/小南|活泼/);
  service.memberOffline(roomId,b.guestId);
  now+=2000;
  service.memberOnline(roomId,b.guestId);
  assert.deepEqual(notes(b),detail);
  await send(path+'/command',b.cookie,{id:'car',type:'journey.advance'});
  now+=33000;
  service.refreshRoom(roomId);
  notes(b,null);
  assert.deepEqual(notes(b),{});
  notes(b,detail);
  await send(path+'/leave',b.cookie);
  assert.throws(()=>notes(b),{code:'NOT_MEMBER'});
  await send(join,b.cookie,{requestId:'join2'});
  assert.deepEqual(notes(b),{});
  notes(b,detail);
  service.memberOnline(roomId,a.guestId);
  now+=91000;
  service.refreshRoom(roomId);
  assert.throws(()=>notes(b),{code:'NOT_MEMBER'});
  await send(join,b.cookie,{requestId:'join3'});
  assert.deepEqual(notes(b),{});
});
