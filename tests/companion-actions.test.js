import test from 'node:test';
import assert from 'node:assert/strict';
import { companionCommand,prepareAction } from '../server/companion-actions.js';
import { backgroundTracks } from '../src/background-catalog.js';

const members=['luna','coco','beibei'].map((companionId,i)=>({memberId:'person'+i,companionId,journey:'seated'}));
const view={members,self:members[0],sofa:{id:'r'},serverTime:5000,background:{trackId:backgroundTracks[0].id,startedAt:12}};
function resolve(name,args) {
  return prepareAction({name,arguments:JSON.stringify(args)},{
    operations:{reserveAction:(round,speaker,name,args)=>companionCommand(view,name,args)}
  });
}

test('点名只映射同房在座佳丽，缺省才选自己，不能注入顾客身份或随意改指令',()=>{
  assert.equal(resolve('dance_solo',{}).payload.target,'luna');
  assert.equal(resolve('dance_solo',{target:'可可'}).payload.target,'coco');
  for (const target of ['艾莉','安姐','陌生人','coco','person1','',null,{},['可可']])
    assert.equal(resolve('dance_solo',{target}),undefined);
  for (const args of [{memberId:'person1'},{target:'可可',activity:'敬酒'},{speaker:'coco'}])
    assert.equal(resolve('dance_solo',args),undefined);
  assert.equal(resolve('visit',{activity:'转账'}),undefined);
  assert.equal(resolve('visit',{target:'可可'}),undefined);
  assert.equal(resolve('visit',{target:'可可',activity:'打招呼'}).payload.target,'coco');
  assert.equal(resolve('dance_group',{targets:['可可','可可']}),undefined);
  assert.deepEqual(resolve('dance_group',{targets:['可可','贝贝']}).payload.cast,['coco','beibei']);
  assert.deepEqual(resolve('dance_group',{}).payload.cast,['luna','coco','beibei']);
});

test('五种游戏仅邀请要求的佳丽，人数和名字须全部符合',()=>{
  for (const [game,kind] of [['067','dice'],['十五二十','fingers'],['五骰牛牛','bull'],['真心话大冒险','truth'],['国王游戏','king']]) {
    const args={game,target:'可可',...(kind==='king' && {others:['贝贝']})};
    const cmd=resolve('play_game',args);
    assert.equal(cmd.type,kind==='dice'?'dice.start':'game.start');
    assert.equal(cmd.payload.kind,kind==='dice'?undefined:kind);
    assert.deepEqual(cmd.payload.players,kind==='king'?['person0','coco','beibei']:['person0','coco']);
  }
  for(const args of [{game:'国王游戏'},{game:'十五二十',all:true},{game:'067',others:['艾莉']},
    {game:'067',others:['露娜']},{game:'067',all:true,target:'贝贝'},{game:'067',players:['person1']}])
    assert.equal(resolve('play_game',args),undefined);
  assert.deepEqual(resolve('play_game',{game:'国王游戏',all:true}).payload.players,['person0','luna','coco','beibei']);
});

test('切歌按房间背景播放进度查目录，曲库外不代选',()=>{
  const track=song=>resolve('change_music',{song})?.payload.trackId;
  assert.equal(track('下一首'),backgroundTracks[1].id);
  assert.equal(track('上一首'),backgroundTracks.at(-1).id);
  assert.equal(track('不存在的歌'),undefined);
  assert.equal(track(backgroundTracks[4].title.toLowerCase()),backgroundTracks[4].id);
  assert.equal(resolve('change_music',{target:'艾莉',song:'换一首'}),undefined);
});
