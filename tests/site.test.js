import test from 'node:test';
import assert from 'node:assert/strict';
import {handleRequest} from '../scripts/server-handler.mjs';
async function request(url,method='GET'){const result={};await handleRequest({url,method},{writeHead(status,headers){Object.assign(result,{status,headers});},end(body){result.body=body?.toString();}});return result;}
test('首页和既有邀请地址提供同一个精简版',async()=>{
 const home=await request('/?invite=example');
 assert.equal(home.status,200);
 assert.match(home.body,/src="\/v2\/app.js"/);
 for(const path of ['/index.html','/v2','/v2/?invite=example','/v2/index.html'])
  assert.equal((await request(path)).body,home.body);
 for(const path of ['/preview.html','/styles.css','/diagnostics.html','/src/main.js','/data/catalog.json','/src/games/registry.js'])
  assert.equal((await request(path)).status,404,path);
});
test('静态发布层不暴露房间数据、凭据或工程文件',async()=>{for(const path of ['/.git/config','/data/rooms/private.json','/package.json','/docs/verification.md','/.env','/src/../data/rooms/test.json'])assert.equal((await request(path)).status,404);});
test('拒绝非 GET 请求与畸形 URL，HEAD 不返回正文',async()=>{assert.equal((await request('/','PUT')).status,405);assert.equal((await request('/%ZZ')).status,404);const head=await request('/','HEAD');assert.equal(head.status,200);assert.equal(head.body,undefined);});
test('发布层可读取资产清单，但不暴露 vendor 说明或资产工程文件',async()=>{
 const manifest=await request('/assets/scene.json');assert.equal(manifest.status,200);assert.equal(JSON.parse(manifest.body).version,1);
 for(const url of ['/vendor/README.md','/assets/private.blend','/assets/.env','/vendor/babylon.js.tmp'])assert.equal((await request(url)).status,404);
});
test('木饰面贴图以 PNG 类型提供，源美术不公开',async()=>{
 const image=await request('/assets/textures/walnut.png');assert.equal(image.status,200);assert.equal(image.headers['Content-Type'],'image/png');
 assert.equal((await request('/art-sources/rocketbox/provenance.json')).status,404);
});

test('精简版入口的模块依赖均可加载', async () => {
 const visited = new Set();
 async function visit(path) {
  if (visited.has(path)) return;
  visited.add(path);
  const response = await request(path);
  assert.equal(response.status,200,path);
  assert.match(response.headers['Content-Type'],/javascript/);
  for (const [,dependency] of response.body.matchAll(/^import\s*\{[^}]+\}\s*from\s*['"](\.[^'"]+\.js)['"]/gm)) {
   await visit(new URL(dependency,'http://localhost'+path).pathname);
  }
 }
 await visit('/v2/app.js');
 assert.ok(visited.has('/src/games/packages/dice067/rules.js'));
});

test('精简入口在独立路径加载，服务端文件保持私有', async () => {
 for (const url of ['/v2', '/v2/', '/v2/?invite=example', '/v2/index.html', '/v2/style.css', '/v2/app.js', '/v2/portraits.js', '/src/room-client.js']) {
  assert.equal((await request(url)).status, 200, url);
 }
 for (const url of ['/server/api.js', '/data/v2/rooms.sqlite', '/v2/private.txt']) {
  assert.equal((await request(url)).status, 404, url);
 }
});

test('validated runtime media cache reuses unchanged models; all dance tracks have the mobile audio MIME', async()=>{
  for (const track of ['afterglow','lowlight','sidewalk','moonrise']) {
    const item=await request('/assets/music/'+track+'.mp3','HEAD');
    assert.equal(item.headers['Content-Type'],'audio/mpeg');
    assert.ok(item.headers.ETag);
  }
  const manifest=JSON.parse((await request('/assets/scene.json')).body);
  const url=new URL(manifest.characters.hostess.url,'http://localhost/').pathname;
  const first=await request(url,'HEAD');
  let status,body;
  await handleRequest({url,method:'GET',headers:{'if-none-match':first.headers.ETag}},{
    writeHead(code){status=code;},end(data){body=data;}
  });
  assert.equal(status,304);assert.equal(body,undefined);
});

test('mobile media players can seek to MP3 byte ranges and reject unsatisfiable ranges',async()=>{
 async function range(value){
  const result={};
  await handleRequest({url:'/assets/music/lowlight.mp3',method:'GET',headers:{range:value}},
    {writeHead(status,headers){Object.assign(result,{status,headers});},end(body){result.body=body;}});
  return result;
 }
 const slice=await range('bytes=80-95');
 assert.equal(slice.status,206);assert.equal(slice.body.length,16);assert.match(slice.headers['Content-Range'],/^bytes 80-95\/\d+$/);
 assert.equal((await range('bytes=-32')).body.length,32);
 assert.equal((await range('bytes=999999999-')).status,416);
});

test('贝贝的模型、邀请图和语音可以从正式资源路径加载',async()=>{
  for(const path of ['characters/beibei.glb','portraits/beibei.png','voices/iris/intro-beibei.mp3',
    'voices/iris/hostess-beibei-moonrise.mp3','voices/iris/bid-98-6.mp3']){
    const response=await request('/assets/'+path,'HEAD');
    assert.equal(response.status,200,path);
    assert.ok(Number(response.headers['Content-Length'])>200,path);
  }
});
