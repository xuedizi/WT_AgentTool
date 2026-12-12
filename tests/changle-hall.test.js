import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolveLayout, defaultLayout } from '../src/scene-layout.js';
import { validateAssets } from '../src/scene-assets.js';
import { hallTour, sceneFrame } from '../v2/scene-frame.js';
import { handleRequest } from '../scripts/server-handler.mjs';

const manifest = validateAssets(JSON.parse(await readFile('assets/scene.json', 'utf8')));
const layout = resolveLayout(manifest);
const members = Array.from({length: 10}, (_, i) => ({
  memberId: 'guest-' + i, avatarId: 'suit', slot: i + 1, journey: 'seated',
  companionId: i === 0 ? 'iris' : undefined, chosenAt: 0
}));
const room = {roomId: 'hall', self: members[0], members};
const frame = (props, time, view) => sceneFrame({...room, ...props}, time, null, undefined, layout, view);

test('published hall serves its model, cover and sunset texture but excludes original source files', async () => {
  assert.ok(layout.hall);
  assert.deepEqual(resolveLayout({}), defaultLayout);
  for (const [url, type] of [[manifest.venue.url.slice(1), 'model/gltf-binary'],
    ['/assets/venues/changle-weiyang.jpg', 'image/jpeg'], ['/assets/textures/changle-sunset.png', 'image/png'],
    ['/changle-weiyang/index.html', null]]) {
    let status;
    await handleRequest({method: 'HEAD', url, headers: {}}, {
      writeHead(code, headers) {
        status = code;
        if (type) assert.equal(headers['Content-Type'], type);
      }, end() {}
    });
    assert.equal(status, type ? 200 : 404);
  }
});

test('hall keeps the street, uses all ten seat pairs and restores personal views after service', () => {
  assert.equal(frame({self: {...room.self, journey: 'taxi'}}, 0).hall, false);
  const seats = new Set();
  for (const self of members) {
    const arrival = {...self, journey: 'arrival', journeyAt: 0};
    assert.equal(frame({self:arrival}, 4400).hall, false);
    const last = frame({self:arrival}, 9000);
    const seated = frame({self}, 10000, '我的座位');
    assert.equal(last.hall, true);
    assert.deepEqual(last.eye, seated.eye);
    assert.equal(seated.people.some(p => p.id === 'member-' + self.memberId), false);
    const pair = layout.seats[self.slot - 1];
    for (const point of [pair.guest, pair.companion]) seats.add(point.join());
  }
  assert.equal(seats.size, 20);
  const table = {startsAt: 0, placedAt: 3400, endsAt: 5500};
  assert.deepEqual(frame({table}, 4000).tray, layout.tray);
  assert.ok(!frame({table}, 4000).viewable);
  assert.deepEqual(frame({table}, 6000).eye, [0, 2.26, 10.83]);
  assert.deepEqual(frame({table}, 6000, '月洞').eye, [0, 2.05, 23]);
  for (let i = 0; i <= 320; i++) {
    const {eye, target} = hallTour(i / 10);
    assert.ok([...eye, ...target].every(Number.isFinite));
    assert.ok(Math.hypot(...target.map((v,j) => v-eye[j])) >= .99);
  }
});

test('performer uses aisle, kiosk and steps before dancing on the raised stage', () => {
  const show = {id: 'show', segments: [{companionId:'iris', bpm:120, startsAt:10000,
    kioskAt:14500, walkAt:16000, danceAt:18000, returnAt:33000, endsAt:36000}]};
  const pose = t => frame({show}, t).people.find(p => p.id === 'iris');
  assert.deepEqual(pose(15000).position, layout.consolePerformer);
  assert.equal(pose(18200).action, 'dance');
  assert.equal(pose(18200).position[1], .93);
  for (let t = 10000; t <= 36000; t += 30) {
    const [x, y, z] = pose(t).position;
    if (z < -11.24) assert.ok(y >= .92);
    for (const {guest} of layout.seats) {
      assert.ok(Math.abs(x - Math.sign(guest[0])*3.22) > .76 || Math.abs(z - (guest[1]-.46)) > 1.33);
    }
  }
  assert.equal(pose(36000).seated, true);
});

test('introductions face the requesting sofa from both sides of the hall, including the choice and exit', () => {
  const guests = members.map(m => ({...m, companionId: null}));
  for (const self of guests) {
    const [x, z] = layout.seats[self.slot - 1].guest;
    const presentation = {
      id: 'invite', ownerId: self.memberId, startsAt: 1000, expiresAt: 80000,
      candidates: ['luna', 'iris', 'coco', 'beibei'],
      lines: [{companionId: 'iris', startsAt: 2000, endsAt: 5000}]
    };
    const at = time => frame({self, members: guests, presentation}, time, '俯瞰');
    const eye = frame({self, members: guests}, 0, '我的座位').eye;
    const choice = at(6400), speaking = at(3200);
    for (const shot of [at(1450), speaking, choice]) {
      assert.deepEqual(shot.eye, eye);
      assert.deepEqual(shot.presentationSeat, [x, z]);
      assert.ok(!shot.people.some(p => p.id === 'member-' + self.memberId));
    }
    const distance = p => Math.hypot(p.position[0] - x, p.position[2] - z);
    for (const id of ['hostess', ...presentation.candidates]) {
      const person = choice.people.find(p => p.id === id);
      const [px, , pz] = person.position;
      const towardGuest = -(x - px) * Math.sin(person.angle) + (z - pz) * Math.cos(person.angle);
      assert.ok(Math.abs(towardGuest - distance(person)) < 1e-6);
      assert.ok(Math.abs(px) < 2 && Math.abs(pz - z) < 2);
    }
    const selected = choice.people.find(p => p.id === 'iris');
    assert.ok(distance(speaking.people.find(p => p.id === 'iris')) < distance(selected));
    const observer = guests.find(m => m.memberId !== self.memberId);
    const watching = frame({self: observer, members: guests, presentation}, 6400);
    assert.deepEqual(watching.eye, eye);
    assert.deepEqual(watching.people, choice.people);
    const chosen = {...self, companionId:'iris', chosenAt: 7000};
    const after = {...room, self:chosen, members:[chosen]};
    const exit = t => sceneFrame(after, t, presentation, undefined, layout);
    const start = exit(7000).people.find(p => p.id === 'iris').position;
    assert.ok(start.every((v, i) => Math.abs(v - selected.position[i]) < 1e-6));
    assert.deepEqual(exit(8100).eye, eye);
    assert.equal(exit(10100).presentationSeat, undefined);
    assert.ok(exit(10100).viewable);
  }
});
