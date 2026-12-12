import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { BabylonRenderer } from '../src/babylon-renderer.js';
import { SceneAssets } from '../src/scene-assets.js';
import { applyChoreography } from '../v2/scene-props.js';
import { sceneFrame } from '../v2/scene-frame.js';
import { roomSurfaceOffset } from '../src/world.js';

test('all three imported rigs and their stand-ins articulate arms and legs while maintaining floor contact', async () => {
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    URL,
    TextEncoder,
    TextDecoder,
    AbortController,
    fetch,
    atob,
    btoa
  });
  for (const file of ['vendor/babylon-8.0.0.js', 'vendor/babylon-loaders-8.0.0.js'])
    vm.runInContext(await readFile(file, 'utf8'), context, { filename: file });
  const B = context.BABYLON,
    engine = new B.NullEngine(),
    scene = new B.Scene(engine);
  scene.useRightHandedSystem = true;
  scene.activeCamera = new B.FreeCamera('test', new B.Vector3(0, 1.7, 0.5), scene);
  scene.activeCamera.setTarget(new B.Vector3(0, 1, -1.8));
  B.SceneLoader.OnPluginActivatedObservable.add((loader) => {
    loader.skipMaterials = true;
  });
  const manifest = {characters: Object.fromEntries(['luna','iris','coco'].map(id =>
    [id, {url: './assets/characters/' + id + '.glb', rig: 'rocketbox'}]))};
  const assets = new SceneAssets({
    load: async (definition) =>
      B.SceneLoader.LoadAssetContainerAsync(
        '',
        new Uint8Array(await readFile(definition.url)),
        scene,
        undefined,
        '.glb'
      )
  });
  const material = new B.StandardMaterial('stand-in', scene);
  const renderer = Object.assign(Object.create(BabylonRenderer.prototype), {
    B,
    engine,
    scene,
    manifest,
    assets,
    people: new Map(),
    material: () => material
  });
  try {
    for (const id of ['luna', 'iris', 'coco']) {
      const show = {
        segments: [
          { companionId: id, bpm: 120, startsAt: 1000, danceAt: 3500, endsAt: 28700, durationMs: 24000 }
        ]
      };
      const room = { self: { memberId: 'audience', journey: 'taxi' }, members: [{ memberId: 'host', slot: 1, journey: 'seated', companionId: id }], show };
      const first = sceneFrame(room, 3500);
      renderer.syncPeople(first);
      const item = renderer.people.get(id);
      const standArms = new Set(),
        standLegs = new Set();
      for (const t of [3500, 3640, 3750, 3980, 4250]) {
        const p = sceneFrame(room, t).people.find(p => p.id === id);
        item.standin.pose(p, t / 1000);
        applyChoreography(item, p);
        standArms.add(item.standin.parts.arm1.rotation.z);
        standLegs.add(item.standin.parts.leg1.rotation.x);
        const minY = Math.min(
          ...item.shoes.map((m) => {
            m.computeWorldMatrix(true);
            return m.getBoundingInfo().boundingBox.minimumWorld.y;
          })
        );
        assert.ok(Math.abs(minY - roomSurfaceOffset(p.position)) < 0.002);
      }
      assert.ok(standArms.size > 2 && standLegs.size > 2);
      await item.loading;
      const modelArms = new Set(),
        modelLegs = new Set();
      for (const t of [3500, 3640, 3750, 3980, 4250]) {
        const frame = sceneFrame(room, t),
          person = frame.people.find(p => p.id === id);
        renderer.syncPeople(frame);
        applyChoreography(item, person);
        scene.render();
        assert.equal(item.standin.root.isEnabled(), false);
        const rotation = (name) => item.rig.nodes.get(name).node.rotationQuaternion.asArray().join(',');
        modelArms.add(rotation('Bip01 R UpperArm'));
        modelLegs.add(rotation('Bip01 L Thigh'));
        const shoe = item.model.getChildMeshes().find((m) => m.name.endsWith('-shoes'));
        const vertices = shoe.getPositionData(true, true),
          world = shoe.getWorldMatrix();
        let minY = Infinity;
        for (let i = 0; i < vertices.length; i += 3)
          minY = Math.min(minY, B.Vector3.TransformCoordinates(B.Vector3.FromArray(vertices, i), world).y);
        assert.ok(Math.abs(minY - roomSurfaceOffset(person.position)) < 0.002, id + ' shoe height ' + minY);
      }
      assert.ok(modelArms.size > 2 && modelLegs.size > 2);
    }
  } finally {
    renderer.destroy();
  }
});
