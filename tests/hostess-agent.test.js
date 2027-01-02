import test from 'node:test';
import assert from 'node:assert/strict';
import { hostessCommand, createHostessAgent } from '../server/hostess-agent.js';
import { hostessWindow } from '../src/sofa.js';
import { backgroundTracks } from '../src/background-catalog.js';

const self={journey:'seated',memberId:'owner',slot:1,castOffer:{startsAt:7500}};
const view={self,members:[self,{memberId:'other',slot:2,journey:'seated',companionId:'coco'}],
  serverTime:8000,table:{endsAt:7000},background:{trackId:backgroundTracks[0].id,startedAt:5}};
test('管家仅推荐当前可选佳丽，按本人询问安排带人、加酒、轮舞和切歌',()=>{
  const run=(name,args={})=>hostessCommand(view,7500,name,args);
  const picks=run('recommend').result.choices;
  assert.equal(picks.length,10);
  assert.ok(picks.some(p=>p.includes('夜舞')));
  assert.doesNotMatch(JSON.stringify(picks),/可可|other|owner/);
  assert.equal(run('arrange_show').type,'show.request');
  assert.equal(run('change_music',{song:'下一首'}).payload.trackId,backgroundTracks[1].id);
  assert.equal(run('change_music',{song:'未知'}),undefined);
  assert.deepEqual(run('introduce',{when:'现在'}),{type:'presentation.start',payload:{waitForModels:true,offerAt:7500}});
  assert.equal(run('introduce',{when:'等朋友'}).type,'hostess.wait');
  assert.equal(run('introduce',{when:'稍后'}).type,'presentation.defer');
  assert.equal(run('introduce',{when:'不用'}).type,'hostess.dismiss');
  assert.equal(run('send_beer',{count:3}),undefined);
  assert.equal(run('send_beer',{count:1}).type,'hostess.beer');
  assert.equal(hostessCommand({...view,beerCases:[{slot:1,extra:1}]},7500,'send_beer',{count:2}),undefined);
  assert.equal(hostessCommand({...view,members:[self]},7500,'arrange_show',{}),undefined);
  assert.equal(hostessCommand(view,6000,'arrange_show',{}),undefined);
  assert.equal(hostessCommand({...view,self:view.members[1]},undefined,'introduce',{when:'现在'}),undefined);
});

test('管家仅在本人入座且公共活动空闲时可用，先前问候不能跨席或跨阶段',()=>{
  assert.ok(hostessWindow(view,8000));
  assert.ok(!hostessWindow(view,7300,7500));
  assert.ok(!hostessWindow(view,6500));
  for(const change of [{toast:{}},{show:{}},{presentation:{}},{preparation:{}},{party:{round:{deadline:9100}}},
    {dice:{phase:'bidding'}},{self:{journey:'driving'}},{sofa:{startsAt:7000,slot:1}}])
    assert.ok(!hostessWindow({...view,...change},8000));
});

test('管家拒绝额外参数、任意指令和其他席身份，关闭时丢弃本次上下文',()=>{
  const invoke=(agent,name,args)=>{
    agent.speaking();
    agent.reply();
    return agent.prepare({name,arguments:JSON.stringify(args)});
  };
  const create=()=>createHostessAgent({view,operations:{
    hostessMemory:()=>({}),reserveAction:()=>assert.fail('不应提交')
  }});
  const a=create(),b=create();
  for(const [name,args] of [['remember_name',{nickname:'小段',memberId:'other'}],['send_beer',{count:3}],
    ['send_beer',{count:'2'}],['send_beer',{count:1,target:'other'}],['remember_preference',{preference:'转账'}],
    ['companion.choose',{}],['introduce',{when:'确定'}],['remember_me',{nickname:'李哥'}]])
    assert.equal(invoke(a,name,args),undefined);
  assert.equal(invoke(a,'remember_name',{nickname:'客人@x'}).status,'invalid_name');
  assert.equal(invoke(a,'remember_name',{nickname:'小段'}).status,'remembered');
  assert.match(a.dialogue.instructions(),/小段/);
  assert.doesNotMatch(b.dialogue.instructions(),/小段/);
  a.close();
  assert.doesNotMatch(a.dialogue.instructions(),/小段/);
  b.close();
});
