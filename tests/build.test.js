import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {v2Files,sourceFiles} from '../scripts/public-assets.mjs';
import {buildSite} from '../scripts/build.mjs';
test('构建包含运行时资产并排除凭据、模型源文件及房间数据',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ktv-build-'));t.after(()=>rm(root,{recursive:true,force:true}));
 for(const folder of ['src','v2','assets/music','assets/characters','assets/textures','vendor','data/rooms'])await mkdir(join(root,folder),{recursive:true});
 for(const name of sourceFiles){
  const file=join(root,'src',name); await mkdir(dirname(file),{recursive:true}); await writeFile(file,'module');
 }
 for(const file of v2Files) await writeFile(join(root,'v2',file),'module');
 for(const [name,content]of Object.entries({'assets/music/afterglow.mp3':'MP3','v2/app.js':'app','v2/portraits.js':'portraits','v2/style.css':'v2 styles','diagnostics.html':'diagnostics','index.html':'v2 entry','styles.css':'css','favicon.svg':'svg','src/main.js':'main','assets/scene.json':'{"version":1,"venue":{"url":"./assets/lounge.glb"},"characters":{"luna":{"url":"./assets/characters/luna-next.glb"}}}','assets/textures/walnut.png':'PNG','assets/LICENSES.txt':'MIT notice','assets/characters/luna-next.glb':'GLB','assets/lounge.glb':'VENUE','assets/characters/draft.glb':'DRAFT','assets/characters/test.blend':'SOURCE','assets/.env':'SECRET','data/catalog.json':'{}','data/rooms/private.json':'PRIVATE','vendor/babylon-8.0.0.js':'ENGINE','vendor/README.md':'DOC'}))await writeFile(join(root,name),content);
 await buildSite({root});assert.equal(await readFile(join(root,'dist/assets/music/afterglow.mp3'),'utf8'),'MP3');assert.equal(await readFile(join(root,'dist/v2/index.html'),'utf8'),'v2 entry');assert.equal(await readFile(join(root,'dist/v2/style.css'),'utf8'),'v2 styles');assert.equal(await readFile(join(root,'dist/assets/textures/walnut.png'),'utf8'),'PNG');assert.equal(await readFile(join(root,'dist/assets/LICENSES.txt'),'utf8'),'MIT notice');assert.equal(await readFile(join(root,'dist/index.html'),'utf8'),'v2 entry');assert.equal(await readFile(join(root,'dist/assets/characters/luna-next.glb'),'utf8'),'GLB');assert.equal(await readFile(join(root,'dist/vendor/babylon-8.0.0.js'),'utf8'),'ENGINE');
 assert.equal(await readFile(join(root,'dist/assets/lounge.glb'),'utf8'),'VENUE');
 for(const name of ['assets/characters/draft.glb','src/main.js','diagnostics.html','styles.css','data/catalog.json','assets/.env','assets/characters/test.blend','data/rooms/private.json','vendor/README.md'])await assert.rejects(access(join(root,'dist',name)));
 await rm(join(root,'assets/lounge.glb'));
 await assert.rejects(buildSite({root}),/lounge.glb/);
});
