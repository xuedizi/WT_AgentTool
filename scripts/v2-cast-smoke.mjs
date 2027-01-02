// Only for a local, isolated room service. Delay one GLB and then fail it on a fresh attempt.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { castGroups } from '../src/lounge-program.js';
const [candidates] = castGroups;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const url = new URL(process.env.KTV_SMOKE_URL || 'http://127.0.0.1:4173/');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
const browser = await chromium.launch({channel:'chrome', args:['--enable-unsafe-swiftshader']});
async function run() {
  const page = await browser.newPage({viewport:{width:1280,height:820},hasTouch:true});
  const errors = [];
  const choices = [];
  async function trackGreeting(client) {
    function record(command) {
      if (command?.type === 'companion.choose') choices.push(command.payload);
    }
    client.on('request', req => {
      if (req.method() === 'POST' && req.url().endsWith('/command')) record(req.postDataJSON());
    });
    client.on('websocket', ws => ws.on('framesent', ({payload}) => record(JSON.parse(payload).command)));
    await client.addInitScript(candidates => {
      window.chorus = [];
      const start = AudioBufferSourceNode.prototype.start;
      const stop = AudioBufferSourceNode.prototype.stop;
      AudioBufferSourceNode.prototype.stop = function (...args) {
        if (this === window.introduction) window.interrupted = true;
        return stop.apply(this, args);
      };
      AudioBufferSourceNode.prototype.start = function (...args) {
        const result = start.apply(this, args);
        if (this.buffer?.duration > 8) window.introduction = this;
        if (Math.abs(this.buffer?.duration - 1.45) < .02) {
          const scene = BABYLON.Engine.LastCreatedScene;
          const row = candidates.map(id =>
            scene.getTransformNodeByName(id + ':anchor').position.asArray());
          window.chorus.push({row, state:this.context.state, duration:args[2]});
        }
        return result;
      };
    }, candidates);
  }
  await trackGreeting(page);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', {name,exact:true});
  const view = (client = page) => client.evaluate(async () => {
    const {roomId} = await (await fetch('/api/me')).json();
    return (await fetch('/api/rooms/' + roomId)).json();
  });
  const screenshot = name => process.env.KTV_SCREENSHOTS &&
    page.screenshot({path: process.env.KTV_SCREENSHOTS + '/' + name + '.png'});
  const waitForIris = () => page.waitForFunction(n => {
    const progress = document.querySelector('.cast-progress');
    return progress.max === n && progress.value === n - 1;
  }, candidates.length);
  let mode = 'delay', release;
  const gate = new Promise(resolve => { release = resolve; });
  const manifest = await (await page.request.get(new URL('assets/scene.json',url).href)).json();
  const ids = ['hostess',...candidates].filter(id => !manifest.standins?.includes(id));
  const paths = new Set(['url','delivery'].map(prop => manifest.characters.iris[prop]).filter(Boolean)
    .map(path => new URL(path,url).pathname));
  let irisRequests = 0;
  await page.route(u => paths.has(u.pathname), async route => {
    irisRequests++;
    const attempt = mode;
    if (attempt === 'delay') await gate;
    if (attempt === 'fail') return route.abort();
    return route.continue();
  });
  let releaseGuide;
  const guideGate = new Promise(resolve => { releaseGuide = resolve; });
  const guidePaths = ['delivery','url'].map(k => manifest.characters.hostess[k]).filter(Boolean)
    .map(path => new URL(path,url).pathname);
  let guideRequests = 0;
  await page.route(u => guidePaths.includes(u.pathname), async route => {
    guideRequests++;
    await guideGate;
    return route.continue();
  });
  await page.goto(url.href);
  await page.getByLabel('邮箱地址').fill('cast-' + Date.now() + '@example.org');
  await page.getByLabel('贵姓').fill('欧阳');
  for (const label of ['仅文字进入','开始体验','房间操作','跳过行车']) await button(label).click();
  await button('直接入座').waitFor();
  await page.waitForFunction(() => window.BABYLON?.Engine.LastCreatedScene?.getMeshByName('hostess-face'));
  await page.waitForTimeout(900);
  assert.equal((await view()).self.journey,'driving');
  assert.equal(await page.locator('.scene-subtitle').isVisible(),false);
  assert.equal(await page.evaluate(() => BABYLON.Engine.LastCreatedScene.getMeshByName('hostess-face').isEnabled()),false);
  assert.equal(irisRequests,0);
  releaseGuide();
  await page.getByRole('heading',{name:'安姐带你入座'}).waitFor();
  await page.locator('.scene-subtitle').filter({hasText:'安姐 · 欧阳总，这边请'}).waitFor();
  await page.waitForFunction(() => BABYLON.Engine.LastCreatedScene.getTransformNodeByName('hostess:model')?.isEnabled());
  await page.evaluate(() => { window.guide = BABYLON.Engine.LastCreatedScene.getTransformNodeByName('hostess:model'); });
  await button('直接入座').click();
  await button('现在带进来').click();
  await waitForIris();
  const first = (await view()).preparation;
  await page.waitForTimeout(1600);
  const waiting = await view();
  assert.equal(waiting.presentation, null);
  assert.equal(waiting.preparation.id,first.id);
  assert.equal(await page.locator('.scene-subtitle').isVisible(),false);
  assert.ok(await page.evaluate(ids => {
    const scene = BABYLON.Engine.LastCreatedScene;
    return ids.every(id => !scene.getTransformNodeByName(id+':anchor').isEnabled() &&
      !scene.getMeshByName(id+'-face').isEnabled());
  }, ids));
  await screenshot('preparing');
  await button('取消邀请').click();
  await button('邀请佳丽').waitFor();
  await button('房间操作').click();
  await page.waitForFunction(() => !BABYLON.Engine.LastCreatedScene.getTransformNodeByName('iris:anchor'));
  release();
  await page.waitForTimeout(600);
  assert.equal((await view()).presentation,null);
  const invitation = await (await page.request.post(new URL('api/rooms/' + waiting.roomId + '/invite',url).href)).json();
  const other = await browser.newPage({viewport:{width:1024,height:720}});
  await trackGreeting(other);
  other.on('pageerror',error => errors.push(error.message));
  await other.goto(new URL(invitation.url,url).href);
  await other.getByLabel('邮箱地址').fill('observer-' + Date.now() + '@example.org');
  await other.getByLabel('贵姓').fill('林');
  for (const label of ['仅文字进入','开始体验','房间操作','跳过行车','直接入座'])
    await other.getByRole('button',{name:label,exact:true}).click();
  await other.getByRole('button',{name:'现在带进来'}).waitFor();
  mode = 'fail';
  await page.setViewportSize({width:390,height:844});
  await button('房间操作').click();
  await button('邀请佳丽').click();
  await button('使用替身继续').waitFor();
  await waitForIris();
  await other.getByText('正在等发起人准备好…').waitFor();
  const second = (await view()).preparation;
  assert.equal(second.needsReady,true);
  assert.equal((await view(other)).preparation.needsReady,false);
  assert.equal(await other.getByRole('button',{name:'取消邀请'}).count(),0);
  assert.notEqual(first.id,second.id);
  assert.equal(await page.locator('.character-retries button').count(),0);
  await screenshot('failed');
  mode = 'load';
  const before = irisRequests;
  await button('重新加载').click();
  await page.waitForFunction(ids => {
    const scene = BABYLON.Engine.LastCreatedScene;
    return ids.every(id => scene.getTransformNodeByName(id+':model')?.isEnabled() &&
      !scene.getMeshByName(id+'-face').isEnabled());
  }, ids);
  if (manifest.standins?.length) {
    const expected = candidates.filter(id => manifest.standins.includes(id));
    await page.waitForFunction(ids => ids.every(id =>
      BABYLON.Engine.LastCreatedScene.getMeshByName(id+'-face')?.isEnabled()), expected);
  }
  const live = await view();
  assert.equal(live.presentation.id,second.id);
  assert.deepEqual((await view(other)).presentation,live.presentation);
  assert.deepEqual(live.presentation.candidates,candidates);
  assert.equal(live.presentation.readyAt-live.presentation.startsAt,100300);
  assert.equal(live.presentation.greeting.startsAt-live.presentation.startsAt,7000);
  await screenshot('procession');
  assert.deepEqual(live.members.map(m=>m.name), ['欧阳总','林总']);
  assert.doesNotMatch(JSON.stringify(live.presentation), /欧阳|林总/);
  await Promise.all([
    page.getByText('安姐 · 欧阳总，我来给您介绍一下。',{exact:true}).waitFor(),
    other.getByText('安姐 · 欧阳总，我来给您介绍一下。',{exact:true}).waitFor()
  ]);
  await Promise.all([
    page.getByText('佳丽齐声 · 老板好！',{exact:true}).waitFor(),
    other.getByText('佳丽齐声 · 老板好！',{exact:true}).waitFor(),
    page.getByRole('heading',{name:'欧阳总好！',includeHidden:true}).waitFor({state:'attached'}),
    other.getByRole('heading',{name:'欧阳总好！',includeHidden:true}).waitFor({state:'attached'})
  ]);
  assert.equal(await page.locator('.room-left').isVisible(), false);
  await page.locator('.scene-subtitle').waitFor();
  assert.equal(await page.locator('.companion-invite').count(),0);
  await page.waitForTimeout(420);
  await screenshot('greeting');
  await page.locator('.scene-subtitle').filter({hasText:'露娜 · 欧阳总，'}).waitFor();
  await other.locator('.scene-subtitle').filter({hasText:'露娜 · 欧阳总，'}).waitFor();
  await screenshot('entered');
  const checkRow = async (withGuide = false) => {
    const {left,right,spacing,angles} = await page.evaluate(({ids,withGuide}) => {
      const B = BABYLON, scene = B.Engine.LastCreatedScene;
      const rect = scene.getEngine().getRenderingCanvas().getBoundingClientRect();
      const nodes = ids.map(id => scene.getTransformNodeByName(id + ':anchor'));
      const viewport = new B.Viewport(rect.left,rect.top,rect.width,rect.height);
      const project = node => B.Vector3.Project(node.position.add(new B.Vector3(0,1.45,0)),
        B.Matrix.Identity(),scene.getTransformMatrix(),viewport).x;
      const xs = nodes.map(project);
      if (withGuide) xs.push(project(scene.getTransformNodeByName('hostess:anchor')));
      xs.sort((a,b)=>a-b);
      const spacing = (xs.at(-1)-xs[0])/(xs.length-1);
      if (xs.slice(1).some((x,i)=>Math.abs(x-xs[i]-spacing)>1)) throw Error('Uneven row spacing');
      return {left:xs[0], right:innerWidth-xs.at(-1), spacing,
        angles:nodes.map(node=>node.rotation.y)};
    }, {ids:candidates,withGuide});
    assert.ok(angles.every(a=>Math.cos(a-angles[0])>.9999));
    assert.ok(Math.min(left,right) >= spacing * 3.5, JSON.stringify({left,right,spacing}));
    console.log('Row margins in places', (left/spacing-.5).toFixed(2), (right/spacing-.5).toFixed(2));
  };
  await checkRow(true);
  if (process.env.KTV_SCREENSHOTS) {
    await page.setViewportSize({width:1440,height:820});
    await page.waitForTimeout(350);
    await checkRow(true);
    await screenshot('entered-desktop');
    await page.setViewportSize({width:390,height:844});
    await page.waitForTimeout(350);
  }
  if (process.env.KTV_SCREENSHOTS) await other.screenshot({path:process.env.KTV_SCREENSHOTS + '/observer-intro.png'});
  for (const client of [page,other]) {
    const plays = await client.evaluate(() => window.chorus);
    assert.equal(plays.length,1,JSON.stringify(plays));
    const [{row,state,duration}] = plays;
    assert.equal(state,'running');
    assert.ok(duration >= 1.15);
    assert.equal(new Set(row.map(p=>p[0])).size,1);
    for (let i=1;i<row.length;i++) assert.ok(row[i][2] - row[i-1][2] >= .7);
  }
  const shot = client => client.evaluate(candidates => {
    const scene = BABYLON.Engine.LastCreatedScene;
    const row = candidates.map(id =>
      scene.getTransformNodeByName(id + ':anchor').position.asArray());
    return {row, eye:scene.activeCamera.position.asArray()};
  }, candidates);
  const clients = [page,other];
  const visibleTops = client => client.evaluate(() => {
    const hall = BABYLON.Engine.LastCreatedScene.getTransformNodeByName('changle-weiyang');
    return hall.getChildMeshes().filter(mesh => {
      const {centerWorld: center, extendSizeWorld: size} = mesh.getBoundingInfo().boundingBox;
      return mesh.isVisible && Math.abs(center.y - .714) < .01 && Math.abs(size.z - 1.33) < .01;
    }).length;
  });
  const intros = await Promise.all(clients.map(shot));
  // The second guest faces the first across the aisle from the right sofa.
  function assertSeated({eye:[x,y,z]}) {
    // Babylon nudges the camera by 1 mm when target and eye have identical Z.
    assert.ok(Math.hypot(x-4.76,y-1.56,z-10.68) < .0011, JSON.stringify([x,y,z]));
  }
  assertSeated(intros[1]);
  for (const client of clients) assert.equal(await visibleTops(client),10);
  const torso = (client, id) => client.evaluate(id => {
    const B = BABYLON, scene = B.Engine.LastCreatedScene;
    const canvas = scene.getEngine().getRenderingCanvas(), rect = canvas.getBoundingClientRect();
    const position = scene.getTransformNodeByName(id + ':anchor').position.add(new B.Vector3(0,1.12,0));
    const {x,y} = B.Vector3.Project(position, B.Matrix.Identity(), scene.getTransformMatrix(),
      new B.Viewport(rect.left, rect.top, rect.width, rect.height));
    if (document.elementFromPoint(x,y) !== canvas) throw Error('Canvas obstructed at ' + id);
    return [x,y];
  }, id);
  assert.equal(await page.locator('.companion-invite').count(),10);
  assert.equal(await other.locator('.companion-invite').count(),0);
  for (const id of candidates) await torso(page,id);
  if (process.argv.includes('--interrupt')) {
    await Promise.all(clients.map(client => client.waitForFunction(() => !!window.introduction, null, {timeout:5000})));
    await other.mouse.click(...await torso(other,'iris'));
    const last = candidates.at(-1);
    const point = await torso(page,last);
    await page.touchscreen.tap(...point);
    await page.touchscreen.tap(...point);
    await page.locator('.scene-subtitle').filter({hasText:'已邀请夜舞入座'}).waitFor({timeout:5000});
    await other.locator('.scene-subtitle').filter({hasText:'露娜 ·'}).waitFor({state:'hidden'});
    const selected = await view(other);
    assert.equal(selected.presentation,null);
    const owner = selected.members.find(m=>m.memberId===second.ownerId);
    assert.equal(owner.companionId,last);
    assert.ok(owner.chosenAt < live.presentation.lines[0].endsAt);
    for (const client of clients) assert.equal(await client.evaluate(() => window.interrupted), true);
    assert.deepEqual(choices,[{presentationId:second.id,companionId:last}]);
    assert.deepEqual(errors,[]);
    await screenshot('interrupt');
    console.log('PASS ten-person entrance and synchronized interruption by direct touch');
    return;
  }
  await other.getByRole('heading',{name:'1 号座正在选择佳丽',includeHidden:true}).waitFor({state:'attached',timeout:105000});
  await page.getByText('轻点佳丽，邀请她入座',{exact:true}).filter({visible:true}).waitFor();
  // Both render loops must finish the backward step before comparing exact marks.
  await Promise.all(clients.map(client => client.waitForFunction(() =>
    Math.abs(BABYLON.Engine.LastCreatedScene.getTransformNodeByName('luna:anchor').position.x) < .400000001)));
  for (const [i,client] of clients.entries()) {
    const choice = await shot(client);
    assert.equal(await visibleTops(client),10);
    assert.ok(Math.abs(choice.eye[1] - 1.56) < .01);
    for (const [j,[x,y,z]] of choice.row.entries()) {
      const [startX,startY,startZ] = intros[i].row[j];
      assert.ok(Math.abs(Math.abs(startX)-Math.abs(x)-.96) < .01);
      assert.equal(y,startY);
      assert.ok(Math.abs(z-startZ+(j-(choice.row.length-1)/2)*.12)<.01);
    }
    if (client === other) assert.deepEqual(choice.row,(await shot(page)).row);
  }
  // Check both perspectives concurrently before the host turns to the guide.
  const spectatorView = async () => {
    for (const [width,height] of [[390,844],[1440,820]]) {
      await other.setViewportSize({width,height});
      await other.waitForTimeout(300);
      assertSeated(await shot(other));
      for (const id of ['member-'+second.ownerId,...second.candidates]) await torso(other,id);
      if (process.env.KTV_SCREENSHOTS) await other.screenshot({
        path:process.env.KTV_SCREENSHOTS + '/observer-' + width + '.png'
      });
    }
  };
  const seatedView = async (client,width,height) => {
    await client.setViewportSize({width,height});
    await client.waitForTimeout(300);
    const choice = await shot(client);
    await checkRow();
    const framing = await client.evaluate(row => {
      const B = BABYLON, scene = B.Engine.LastCreatedScene;
      const canvas = scene.getEngine().getRenderingCanvas(), rect = canvas.getBoundingClientRect();
      const project = (x,y,z) => B.Vector3.Project(new B.Vector3(x,y,z), B.Matrix.Identity(),
        scene.getTransformMatrix(), new B.Viewport(rect.left,rect.top,rect.width,rect.height));
      const edge = project(Math.sign(row[0][0]) * 2.465, .794, row[0][2]);
      return row.map(([x,,z]) => {
        const head = project(x,1.7,z), toe = project(x + Math.sign(x)*.22,0,z);
        const clear = [head,toe,project(x,1.3,z-.32),project(x,1.3,z+.32)]
          .every(p=>document.elementFromPoint(p.x,p.y) === canvas);
        return {clear, height:(toe.y-head.y)/rect.height, gap:edge.y-toe.y, table:1-edge.y/rect.height};
      });
    }, choice.row);
    for (const actor of framing) {
      assert.ok(actor.clear && actor.gap > 0 && actor.table > 0 && actor.table < (width > 760 ? .27 : .40), JSON.stringify(actor));
      assert.ok(actor.height > (width > 760 ? .25 : .065), JSON.stringify(actor));
    }
    if (process.env.KTV_SCREENSHOTS) await client.screenshot({
      path:process.env.KTV_SCREENSHOTS + (width > 760 ? '/choice-desktop.png' : '/choice-mobile.png')
    });
  };
  await Promise.all([
    spectatorView(),
    seatedView(page,390,844).then(() => seatedView(page,1440,820))
  ]);
  await page.setViewportSize({width:390,height:844});
  assert.equal(irisRequests,before+1);
  assert.equal(guideRequests,1);
  assert.ok(await page.evaluate(() => window.guide === BABYLON.Engine.LastCreatedScene.getTransformNodeByName('hostess:model')));
  await other.mouse.click(...await torso(other, 'coco'));
  await button('摇骰子').waitFor();
  assert.equal(await other.locator('.cast-advice').isVisible(),false);
  const facingGuide = () => page.waitForFunction(owner => {
    const scene = BABYLON.Engine.LastCreatedScene, camera = scene.activeCamera;
    const guest = scene.getTransformNodeByName('member-' + owner + ':anchor');
    const guide = scene.getTransformNodeByName('hostess:anchor');
    const delta = guide.position.subtract(camera.position);
    return guest && !guest.isEnabled() && guide.isEnabled() && Math.abs(guide.position.y - .23) < .01 &&
      Math.abs(camera.position.y - 1.56) < .01 && Math.abs(delta.z - .53) < .01 &&
      Math.abs(Math.abs(delta.x) - .305) < .01 && camera.getForwardRay().direction.z > .75;
  },live.presentation.ownerId,{timeout:4500});
  const seatedPair = await other.evaluate(owner => {
    const scene = BABYLON.Engine.LastCreatedScene;
    const guest = scene.getTransformNodeByName('member-' + owner + ':anchor');
    const guide = scene.getTransformNodeByName('hostess:anchor');
    return guest.isEnabled() && guide.isEnabled() && Math.abs(guide.position.z-guest.position.z-.62)<.01;
  },live.presentation.ownerId);
  assert.ok(seatedPair);
  const stepped = async id => {
    await page.waitForFunction(id => {
      const scene = BABYLON.Engine.LastCreatedScene, camera = scene.activeCamera;
      return camera.getForwardRay().direction.x * Math.sign(camera.position.x) < -.95 &&
        Math.abs(scene.getTransformNodeByName(id+':anchor').position.x) > .7599;
    },id,{timeout:11000});
    for (const client of clients) {
      const {row} = await shot(client);
      for (const [i,[x]] of row.entries()) {
        const selected = client === page && ids[i+1] === id;
        assert.ok(Math.abs(Math.abs(x)-(selected ? .76 : .40)) < .001);
      }
    }
  };
  await facingGuide();
  assertSeated(await shot(other));
  await page.waitForTimeout(230);
  await screenshot('guide-mobile');
  for (const [width,height] of [[844,390],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(350);
    await facingGuide();
    assert.ok(await page.evaluate(() => [0.25,0.4,0.5].every(y =>
      document.elementFromPoint(innerWidth/2,innerHeight*y) === BABYLON.Engine.LastCreatedScene.getEngine().getRenderingCanvas())));
    if (width > height) await screenshot('guide-landscape');
  }
  await button('摇骰子').click();
  await button('请艾莉入座').waitFor();
  await screenshot('recommend-mobile');
  await stepped('iris');
  await screenshot('advice-mobile');
  for (const [width,height] of [[320,568],[320,800],[375,667],[430,932],[844,390],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(350);
    await screenshot('advice-' + width + '-' + height);
    const bottom = await page.evaluate(() => {
      const B = BABYLON, scene = B.Engine.LastCreatedScene;
      const point = scene.getTransformNodeByName('iris:anchor').position.clone();
      point.x += Math.sign(point.x)*.22;
      const toe = B.Vector3.Project(point,B.Matrix.Identity(),scene.getTransformMatrix(),
        new B.Viewport(0,0,innerWidth,innerHeight));
      const panel = document.querySelector('.cast-advice').getBoundingClientRect();
      return {width:innerWidth, shoes:toe.y, top:panel.top};
    });
    assert.ok(bottom.top > bottom.shoes,JSON.stringify(bottom));
  }
  await button('换个偏好').click();
  await facingGuide();
  await button('唱老歌').click();
  await button('请露娜入座').waitFor();
  await stepped('luna');
  await screenshot('outer-mobile');
  assert.equal(await other.locator('.cast-advice').isVisible(),false);
  const coco = await torso(page, 'coco'), beibei = await torso(page, 'beibei');
  await page.touchscreen.tap((coco[0]+beibei[0])/2, (coco[1]+beibei[1])/2);
  await page.touchscreen.tap(195, 255);
  assert.equal((await view()).presentation.id, second.id);
  assert.deepEqual(choices, []);
  assert.equal(await page.locator('.room-left').isVisible(), false);
  const iris = await torso(page, 'iris');
  await page.touchscreen.tap(...iris);
  await page.touchscreen.tap(...iris);
  await page.waitForFunction(async () => {
    const {roomId} = await (await fetch('/api/me')).json();
    return (await (await fetch('/api/rooms/' + roomId)).json()).self.companionId === 'iris';
  }, null, {timeout:5000, polling:200});
  await page.locator('.cast-advice').waitFor({state:'hidden'});
  assert.deepEqual(choices,[{presentationId:second.id,companionId:'iris'}]);
  assert.equal((await view(other)).members.find(m=>m.memberId===second.ownerId).companionId,'iris');
  assert.equal(await page.locator('.room-left').isVisible(), false);
  await page.locator('.scene-subtitle').filter({hasText:'已邀请艾莉入座'}).waitFor({timeout:3000});
  await screenshot('invited-mobile');
  await page.locator('.scene-subtitle').filter({hasText:'已邀请艾莉入座'}).waitFor({state:'hidden',timeout:5000});
  for (const client of clients) assert.equal(await visibleTops(client),10);
  assert.deepEqual(errors,[]);
  console.log('PASS cast loading, synchronized entrance, chorus, first-person advice, full-body view and direct touch invitation');
}
try {
  await run();
} finally {
  await browser.close();
}
