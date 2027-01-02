import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createRoomClient, watchRoom, submitEntry } from '../src/room-client.js';

function roomTransport(t) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', (url, init) => new Promise(resolve => {
    requests.push({
      url, body: init.body && JSON.parse(init.body),
      finish: snapshot => resolve({ok: true, status: 200, json: async () => snapshot})
    });
  }));
  let socket;
  class Socket {
    static OPEN = 1;
    readyState = 1;
    constructor() { socket = this; }
    send(data) { this.sent = JSON.parse(data); }
    close() {}
  }
  for (const [name, value] of Object.entries({WebSocket: Socket, location: {protocol: 'https:', host: 'localhost'}})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {configurable: true, value});
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  return {
    requests,
    get socket() { return socket; },
    receive(message) { socket.onmessage({data: JSON.stringify(message)}); }
  };
}

const snapshot = (revision, serverTime, roomId = 'r') => ({roomId, revision, serverTime});

function startClient(t) {
  const network = roomTransport(t);
  const seen = [];
  const client = createRoomClient('r', s => seen.push(s.revision), () => {}, () => assert.fail());
  t.after(() => client.disconnect());
  client.start(snapshot(1, 1000));
  return {client, seen, ...network};
}

test('broadcasts, command receipts and HTTP fallback commit each room revision once', async t => {
  const {client, seen, socket, requests, receive} = startClient(t);
  const httpCommand = client.send('journey.advance');
  assert.equal(requests[0].url, '/api/rooms/r/command');
  const connected = socket.onopen();
  receive({type: 'room.changed', snapshot: snapshot(8, 8000, 'other')});
  assert.equal(requests.length, 2, 'foreign revisions cannot trigger a gap refresh');
  receive({type: 'room.changed', snapshot: snapshot(2, 1100)});
  requests[0].finish(snapshot(1, 1000));
  requests[1].finish(snapshot(1, 1050));
  await Promise.all([httpCommand, connected]);
  assert.deepEqual(seen, [1, 2]);

  const command = client.send('journey.skip');
  const id = socket.sent.command.id;
  receive({type: 'command.ack', id, snapshot: snapshot(3, 4000, 'other')});
  // Only the matching room may settle this command. A later error must still reach its caller.
  receive({type: 'command.error', id, code: 'ROOM_BUSY', status: 409});
  await assert.rejects(command, {code: 'ROOM_BUSY', status: 409});
  const nextCommand = client.send('journey.skip');
  const nextId = socket.sent.command.id;
  receive({type: 'command.ack', id: nextId, snapshot: snapshot(3, 1200)});
  await nextCommand;
  receive({type: 'room.changed', snapshot: snapshot(3, 1200)});
  receive({type: 'command.ack', id: nextId, snapshot: snapshot(3, 1200)});
  assert.deepEqual(seen, [1, 2, 3]);
  const pendingCommand = client.send('show.request');
  receive({type: 'command.ack', id: socket.sent.command.id, snapshot: snapshot(2, 1100)});
  await pendingCommand;
  assert.equal(requests.length, 2, 'a stale acknowledgement still completes its command');
});

test('a lost receipt reuses its command id over HTTP and a late receipt cannot roll the state back', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {client, seen, socket, requests, receive} = startClient(t);
  const connected = socket.onopen();
  requests[0].finish(snapshot(1, 1050));
  await connected;
  const command = client.send('journey.advance', {from: 'taxi'});
  const original = socket.sent.command;
  t.mock.timers.tick(2200);
  await setImmediate();
  assert.deepEqual(requests[1].body, original);
  requests[1].finish(snapshot(3, 1500));
  await command;
  receive({type: 'command.ack', id: original.id, snapshot: snapshot(2, 1300)});
  receive({type: 'room.changed', snapshot: snapshot(4, 1600)});
  assert.deepEqual(seen, [1, 3, 4]);
  assert.equal(requests.length, 2, 'the watcher sees the revision installed by the HTTP fallback');
});

test('same-revision refresh corrects the clock once without redelivering state', async t => {
  let time = 100;
  t.mock.method(Date, 'now', () => time);
  const {client, seen, requests, receive} = startClient(t);
  assert.equal(client.now(), 1000);
  const oldRefresh = client.refresh();
  time = 300;
  const newRefresh = client.refresh();
  time = 340;
  requests[1].finish(snapshot(1, 1500));
  await newRefresh;
  assert.equal(client.now(), 1520);
  time = 360;
  requests[0].finish(snapshot(1, 1350));
  await oldRefresh;
  receive({type: 'command.ack', id: 'old', snapshot: snapshot(1, 1200)});
  receive({type: 'room.changed', snapshot: snapshot(1, 1200)});
  assert.equal(client.now(), 1540, 'older and duplicate samples leave the clock alone');
  assert.deepEqual(seen, [1]);
});

test('room updates reject stale and foreign snapshots, including delayed reconnect reads', async t => {
  const network = roomTransport(t);
  const seen = [];
  const base = snapshot(2, 1000);
  const stop = watchRoom(base, s => seen.push(s.revision), () => {}, () => assert.fail());
  const pending = network.socket.onopen();
  const receive = s => network.receive({type: 'room.changed', snapshot: s});
  receive(snapshot(3, 1100));
  receive(snapshot(2, 1110));
  receive(snapshot(3, 1120, 'other'));
  network.requests[0].finish(base);
  await pending;
  receive(snapshot(4, 1300));
  stop();
  receive(snapshot(5, 1400));
  assert.deepEqual(seen, [3, 4]);
});

for (const [path, replaceRoomId] of [
  ['/rooms', undefined],
  ['/invites/token/join', undefined],
  ['/invites/token/join', 'old-room']
]) {
  test('expired receipt recovery for ' + path + ' replacing ' + replaceRoomId, async () => {
    const saved = new Map([['key', 'old-id']]);
    const storage = {
      getItem: (k) => saved.get(k),
      setItem: (k, v) => saved.set(k, v),
      removeItem: (k) => saved.delete(k)
    };
    const calls = [];
    let reconciled = false;
    const result = await submitEntry({
      path,
      replaceRoomId,
      displayTitle: '林总',
      storage,
      key: 'key',
      reconcile: async () => {
        reconciled = true;
      },
      request: async (p, m, body) => {
        assert.equal(p, path);
        assert.equal(m, 'POST');
        assert.equal(body.replaceRoomId, replaceRoomId);
        assert.equal(body.displayTitle, '林总');
        calls.push(body.requestId);
        if (calls.length === 1) throw Object.assign(new Error(), { code: 'NOT_MEMBER', status: 403 });
        assert.ok(reconciled);
        return { roomId: 'new' };
      }
    });
    assert.equal(result.roomId, 'new');
    assert.equal(calls[0], 'old-id');
    assert.equal(calls.length, 2);
    assert.notEqual(calls[1], calls[0]);
    assert.equal(saved.size, 0);
  });
}
