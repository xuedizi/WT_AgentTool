import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAssets } from '../src/scene-assets.js';
import { defaultLayout } from '../src/scene-layout.js';
import { sceneFrame } from '../v2/scene-frame.js';
import { BabylonRenderer } from '../src/babylon-renderer.js';

const performer = { memberId: 'A', slot: 1, companionId: 'luna', journey: 'seated', chosenAt: 0 };
const show = { id: 'show', segments: [{ companionId: 'luna', bpm: 120, startsAt: 10000,
  kioskAt: 14500, walkAt: 16000, danceAt: 18000, returnAt: 33000, endsAt: 36000 }] };
const room = { self: performer, members: [performer], show };

test('custom venue uses its console, elevated stage and partner seat on the room timeline', () => {
  const layout = { ...defaultLayout, stage: [10, 2, 5], consolePerformer: [7, 0, 5],
    seats: Array.from({ length: 10 }, (_, i) => ({guest: [i, 4], companion: [i, 5], angle: 0})) };
  const at = ms => sceneFrame(room, ms, null, undefined, layout).people.find(p => p.id === 'luna');
  assert.deepEqual(at(15000).position, [7, 0, 5]);
  assert.equal(at(15000).action, 'selectSong');
  assert.deepEqual(at(18000).position, [10, 2, 5.09]);
  assert.equal(at(26200).action, 'dance');
  assert.equal(at(26200).actionTime, 8.2);
  assert.deepEqual(at(36000).position, [0, 0.3, 5]);
});

test('manifest accepts authored clips and rejects malformed venue paths and anchors', () => {
  const model = {url: './assets/cast/luna-next.glb', animations: {dance: 'Dance_A', selectSong: 'Tap'}};
  assert.doesNotThrow(() => validateAssets({version: 1, characters: {luna: model}}));
  for (const layout of [{seats: []}, {stage: [0, 'up', 0]}, {arrivalRoute: [[1, 2, 3]]}])
    assert.throws(() => validateAssets({version: 1, layout}));
});

test('an authored looping dance samples room time even when the model appears late', () => {
  const frames = [];
  const group = {name: 'luna:Dance_A', from: 5, to: 55,
    targetedAnimations: [{animation: {framePerSecond: 25}}],
    start() {}, stop() {}, pause() {}, goToFrame(value) { frames.push(value); }};
  const item = {id:'luna', asset:'luna', requested:true, definition:{animations:{dance:'Dance_A'}},
    model:{position:{}}, entries:{animationGroups:[group]}, standin:{pose(){}}, anchor:{position:{set(){}},rotation:{}}};
  const renderer = Object.assign(Object.create(BabylonRenderer.prototype), {
    manifest:{characters:{}}, people:new Map([['luna',item]]), assets:{retain(){}}});
  for (const ms of [26200, 26600]) {
    const frame = sceneFrame(room, ms);
    renderer.syncPeople({...frame, people:frame.people.filter(p => p.id === 'luna')});
  }
  assert.deepEqual(frames.map(Math.round), [10,20]);
});

test('the custom arrival path visits its penultimate waypoint before reaching the assigned seat', () => {
  const layout = {...defaultLayout, arrivalRoute:[[0,0,0],[1,0,0],[2,0,0],[25,0,0],[3,0,0]]};
  const arriving = {...room, show:undefined, self:{...performer,journey:'arrival',journeyAt:0}};
  let farthest = -Infinity;
  for (let ms=2600; ms<8500; ms+=40) {
    const guide = sceneFrame(arriving, ms, null, undefined, layout).people.find(p=>p.id==='hostess');
    farthest = Math.max(farthest,guide.position[0]);
  }
  assert.ok(farthest > 24);
});
