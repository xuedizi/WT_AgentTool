// Render repeatable camera views with the same frame, meshes and renderer as the room.
import { createRequire } from 'node:module';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const url = new URL('/camera-fixture', process.env.KTV_SMOKE_URL || 'http://127.0.0.1:4173/');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw Error('Use a local server.');
const destination = process.argv[2];
if (!destination) throw Error('Pass an output directory for the six contact sheets.');
await mkdir(destination, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  await page.route(url.href, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><canvas></canvas>' })
  );
  await page.goto(url.href);
  await page.evaluate(async () => {
    const { loadBabylon, loadGLTFLoader } = await import('/src/engine-loader.js');
    const { BabylonRenderer } = await import('/src/babylon-renderer.js');
    const { createProps } = await import('/v2/scene-props.js');
    const { sceneFrame: frameForLayout } = await import('/v2/scene-frame.js');
    const { resolveLayout } = await import('/src/scene-layout.js');
    const { readAssetManifest } = await import('/src/scene-assets.js');
    const manifest = await readAssetManifest();
    const layout = resolveLayout(manifest);
    const sceneFrame = (snapshot, t, view = '我的座位') => frameForLayout(snapshot, t, null, undefined, layout, view);
    const B = await loadBabylon();
    await loadGLTFLoader();
    const canvas = document.querySelector('canvas');
    const renderer = new BabylonRenderer(canvas, { B, manifest, layout, quality: { mobile: true } });
    const props = createProps(renderer, layout);
    let frame;
    renderer.scene.onBeforeRenderObservable.add(() => props(frame));
    await renderer.manifestReady;

    const members = ['luna', 'iris', 'coco'].map((companionId, i) => ({
      memberId: 'guest-' + i, journey: 'seated', slot: i + 1, companionId, chosenAt: 0,
      avatarId: ['suit', 'street', 'casual'][i]
    }));
    const room = { roomId: 'camera-review', members, self: members[0] };
    const ride = (journey, time) =>
      sceneFrame({ ...room, self: { ...room.self, journey, journeyAt: 0 } }, time);
    const presentation = {
      id: 'welcome', startsAt: 0, candidates: ['luna', 'iris', 'coco', 'beibei'],
      lines: [{ companionId: 'beibei', startsAt: 4000, endsAt: 8000 }]
    };
    const show = { id: 'evening', segments: [{
      companionId: 'iris', startsAt: 0, danceAt: 2400, endsAt: 28000, bpm: 120, title: '今夜有约'
    }] };
    const {welcomeTable} = await import('/src/lounge-program.js');
    const service = {...room, table:welcomeTable(0),
      beerCases:[{slot:1,startsAt:16150,placedAt:24150,openedAt:27200,servedAt:31400,endsAt:39650}]};
    const serve = ms => sceneFrame(service,ms,'全厅');
    const frames = {
      street: [
        ['候车', ride('taxi', 0)], ['行车中点', ride('driving', 3700)], ['到店门口', ride('driving', 6000)]
      ],
      route: [
        ['下楼迎接', ride('arrival', 400)], ['大厅', ride('arrival', 3400)], ['楼梯', ride('arrival', 4650)],
        ['走廊转角', ride('arrival', 6070)], ['包厢门口', ride('arrival', 6970)],
        ['室内行进', ride('arrival', 7700)], ['入座末段', ride('arrival', 8800)]
      ],
      lounge: [
        ...(layout.hall ? [['全厅', sceneFrame(room, 6000, '全厅')], ['月洞', sceneFrame(room, 6000, '月洞')]] : []),
        ...members.map((self) => ['座位 ' + self.slot, sceneFrame({ ...room, self }, 6000)]),
        ['轻放果盘', serve(7000)], ['收手问好', serve(8600)], ['搬箱', serve(22500)],
        ['开外盖', serve(25200)], ['开内盖', serve(26600)], ['取瓶', serve(28400)],
        ['开瓶', serve(29800)], ['移走瓶盖', serve(30300)], ['摆上桌', serve(31900)],
        ['佳丽介绍', sceneFrame({ ...room, members: members.map(m => ({ ...m, companionId: null })), presentation }, 6400)],
        ['轮舞', sceneFrame({ ...room, show }, 7400)]
      ]
    };
    window.captureSceneViews = async ({ group, portrait }) => {
      const w = portrait ? 180 : 240, h = portrait ? 320 : 150;
      renderer.resize(w, h);
      const entries = frames[group], head = 32, label = 145, row = h + 4;
      const sheet = document.createElement('canvas');
      sheet.width = label + w * 6;
      sheet.height = head + entries.length * row;
      const ctx = sheet.getContext('2d');
      ctx.fillStyle = '#20242a';
      ctx.fillRect(0, 0, sheet.width, sheet.height);
      ctx.fillStyle = '#fbfaf8';
      ctx.font = '15px sans-serif';
      ['剧情朝向', '向右 90°', '向后 180°', '向左 90°', '抬头 60°', '低头 60°'].forEach((s, i) =>
        ctx.fillText(s, label + i * w + 8, 22));
      for (const [j, [name, base]] of entries.entries()) {
        frame = base;
        renderer.render(frame);
        await Promise.all([...renderer.people.values()].map(p => p.loading));
        // Animated scenes normally draw again while Babylon compiles new material variants.
        for (let i = 0; i < 6; i++) {
          renderer.render(frame);
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        const y = head + j * row;
        ctx.font = 'bold 15px sans-serif';
        ctx.fillText(name, 9, y + h / 2 - 10);
        ctx.font = '12px sans-serif';
        ctx.fillText(base.time.toFixed(2) + ' s', 9, y + h / 2 + 10);
        ctx.fillText(base.eye.map(n => n.toFixed(2)).join(', '), 9, y + h / 2 + 30);
        const [dx, dy, dz] = base.target.map((n, i) => n - base.eye[i]);
        const yaw = Math.atan2(dx, -dz), pitch = Math.atan2(dy, Math.hypot(dx, dz));
        const views = [[0, pitch], [Math.PI / 2, 0], [Math.PI, 0], [-Math.PI / 2, 0],
          [0, Math.PI / 3], [0, -Math.PI / 3]];
        for (const [i, [turn, tilt]] of views.entries()) {
          const direction = [Math.sin(yaw + turn) * Math.cos(tilt), Math.sin(tilt), -Math.cos(yaw + turn) * Math.cos(tilt)];
          frame = i === 0 ? base : { ...base, target: base.eye.map((p, axis) => p + direction[axis]) };
          renderer.render(frame);
          ctx.drawImage(canvas, label + i * w, y, w, h);
        }
      }
      return sheet.toDataURL('image/jpeg', 0.86).split(',')[1];
    };
  });
  for (const portrait of [false, true]) {
    for (const group of ['street', 'route', 'lounge']) {
      const bytes = await page.evaluate(options => window.captureSceneViews(options), { group, portrait });
      const file = join(destination, group + (portrait ? '-portrait' : '-landscape') + '.jpg');
      await writeFile(file, Buffer.from(bytes, 'base64'));
      console.log(file);
    }
  }
} finally {
  await browser.close();
}
