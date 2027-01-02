import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseGLB} from '../scripts/glb-tools.mjs';
import {readRuntimeManifest,readPublishedModels,publicAsset} from '../scripts/public-assets.mjs';
import {COMPANION_PROFILES} from '../src/companion-profiles.js';
import {aiEntries} from '../src/aigirl.js';
import {castGroups,introductions,announcementClip} from '../src/lounge-program.js';
import {startShow} from '../server/show.js';
import {reply,tasks} from '../server/party-tasks.js';
import {companionDialogue} from '../server/companion-dialogue.js';
import {guideAdvice} from '../v2/guest-address.js';
import {matchPhones} from '../v2/name-spotter.js';

const invitedOnly = {skip:(await readRuntimeManifest('.')).standins?.length ? '公开副本不含受邀模型与头像' : false};

test('七位成年佳丽的模型、头像与清单一致，原件、参考视频与未录制的语音不分发',invitedOnly,async()=>{
  const sources=JSON.parse(await readFile('art-sources/aigirl.json'));
  const manifest=JSON.parse(await readFile('assets/scene.json'));
  const models=await readPublishedModels('.');
  assert.equal(sources.length,7);
  assert.deepEqual(sources.map(s=>s.id),aiEntries.map(([id])=>id));
  for(const {id,outputSHA256,source} of sources){
    const {url,animations}=manifest.characters[id];
    const bytes=await readFile(url);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),outputSHA256);
    assert.ok(publicAsset(url.slice(1),models));
    assert.ok(publicAsset('/assets/portraits/'+id+'.png',models));
    assert.ok((await readFile('assets/portraits/'+id+'.png')).length>10000);
    assert.ok(!publicAsset('/assets/characters/'+source,models));
    assert.ok(!publicAsset('/assets/voices/iris/intro-'+id+'.mp3',models));
    const {json,binary}=parseGLB(bytes);
    assert.equal(json.asset.extras.character,id);
    assert.equal(json.skins[0].joints.length,16);
    assert.deepEqual(Object.keys(animations),['idle','walk','sit','talk','selectSong','dance']);
    for(const p of json.meshes[0].primitives){
      const read=key=>{
        const a=json.accessors[p.attributes[key]],v=json.bufferViews[a.bufferView];
        return binary.subarray(v.byteOffset,v.byteOffset+v.byteLength);
      };
      const w=read('WEIGHTS_0'),j=read('JOINTS_0');
      for(let i=0;i<j.length;i+=4){
        let sum=0;
        for(let k=i;k<i+4;k++){
          const influence=w.readFloatLE(k*4);
          assert.ok(j[k]<16 && influence>=0);
          sum+=influence;
        }
        assert.ok(Math.abs(sum-1)<1e-5,id);
      }
    }
    const dance=json.animations.find(a=>a.name===animations.dance);
    const root=dance.channels.find(c=>c.target.path==='translation');
    const sampler=dance.samplers[root.sampler];
    if (source.startsWith('woman')) {
      assert.equal(dance.name,'performance');
      const t=json.accessors[sampler.input];
      assert.ok(Math.abs(t.max[0]-(id==='yewu'?25.4:148/30))<.001);
      const v=json.bufferViews[json.accessors[sampler.output].bufferView];
      for(const offset of [0,4,8]) assert.ok(Math.abs(binary.readFloatLE(v.byteOffset+offset)-
        binary.readFloatLE(v.byteOffset+v.byteLength-12+offset))<.001);
    }
  }
  assert.ok(!publicAsset('/assets/Ainmation/woman_Ani001.mp4',models));
});

test('档案、选人推荐、语音点名、游戏和节目单覆盖同一份名单',async()=>{
  assert.deepEqual(castGroups.map(ids=>ids.length),[10,1]);
  assert.deepEqual(castGroups.flat(),COMPANION_PROFILES.map(p=>p.id));
  const tokens=new Set((await readFile('vendor/kws-tokens.txt','utf8')).split('\n').map(s=>s.split(' ')[0]));
  for(const [id,role] of aiEntries) {
    assert.ok(COMPANION_PROFILES.find(p=>p.id===id && p.adult && p.name===role.name));
    assert.ok(introductions[id].text.includes(role.name));
    assert.ok(role.phones.split(' ').every(p=>tokens.has(p)),role.phones);
    assert.equal(matchPhones(role.phones.split(' ')),role.name);
    assert.equal(guideAdvice([id],role.interest,'').id,id);
    assert.equal(companionDialogue({speaker:id,tools:[]}).voice,role.voice);
    for (const index of tasks.keys()) assert.ok(reply(id,index));
    const [seg]=startShow(0,new Set([id])).segments;
    assert.ok(seg.announcement.includes(role.name) && seg.announcement.includes(seg.title));
    assert.ok(!publicAsset('/assets/voices/iris/'+announcementClip(id,seg.trackId)+'.mp3'));
  }
});

test('五人补面沿用原片的反光参数，米拉和晴天的旧衣片不再覆盖腰腹',invitedOnly,async()=>{
  for(const [id] of aiEntries.slice(0,5)){
    const {json,binary}=parseGLB(await readFile('assets/characters/'+id+'.glb'));
    const parts=Object.fromEntries(json.meshes[0].primitives.map(p=>[json.materials[p.material].name,p]));
    const vectors=(part,key)=>{
      const attr=json.accessors[parts[part].attributes[key]], view=json.bufferViews[attr.bufferView];
      assert.equal(attr.type,'VEC3');
      assert.equal(attr.componentType,5126);
      return new Float32Array(binary.buffer,binary.byteOffset+view.byteOffset,3*attr.count);
    };
    const response=part=>{
      const {extensions,normalTexture,pbrMetallicRoughness}=json.materials[parts[part].material];
      const {baseColorTexture,...factors}=pbrMetallicRoughness;
      assert.equal(Boolean(baseColorTexture),part==='Scan');
      return {extensions,normalTexture,...factors};
    };
    assert.deepEqual(response('Seam'),response('Scan'),id);
    assert.deepEqual(response('Shoulders'),response('Scan'),id);
    const body=vectors('Shoulders','POSITION'), colors=vectors('Shoulders','COLOR_0');
    // Sample the upper arm away from the garment and the elbow.
    const arm=body.findIndex((x,i)=>i%3===0 && x>.158 && body[i+1]>1.17 && body[i+1]<1.20);
    assert.ok(arm>=0,id);
    const edge=vectors('Seam','POSITION'), rgb=vectors('Seam','COLOR_0');
    let matched=0;
    for(let i=0;i<edge.length;i+=3){
      if(edge[i+1]>1.26 && edge[i+1]<1.377 &&
        Math.hypot(rgb[i]-colors[arm],rgb[i+1]-colors[arm+1],rgb[i+2]-colors[arm+2])<.001) matched++;
    }
    assert.ok(matched>=5,id+' 肩缝没有过渡到上臂底色');
    if(id!=='mila' && id!=='qingtian')continue;
    let tucked=0;
    for(const p of [edge,vectors('Scan','POSITION')]){
      for(let i=0;i<p.length;i+=3){
        const x=p[i],y=p[i+1],z=p[i+2];
        assert.ok(y<=(id==='mila'?1.055:.915) || y>=1.174,id+' 腰腹残留旧片');
        if(y>=1.174 && y<1.185 && Math.abs(x)<.042 && z>0){
          assert.ok(z<.081,id+' 上衣下沿露出原网格');
          tucked++;
        }
      }
    }
    assert.ok(tucked>10,id);
  }
});
