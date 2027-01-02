import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuestNames } from '../server/guest-names.js';
import { companionCommand,prepareAction } from '../server/companion-actions.js';

function setup() {
  const names=createGuestNames();
  const members=['luna','coco','iris'].map((companionId,i)=>({
    companionId,memberId:'m'+i,slot:i+1,journey:'seated',online:true
  }));
  const view={roomId:'room',members,self:members[0],sofa:{id:'round'}};
  const social={};
  const operations={
    setNickname:name=>names.set('room',view.self.memberId,'g0',name),
    reserveAction(round,speaker,name,args) {
      const guest=names.resolve(view,args.guest);
      if (!guest.id) return {result:{status:'clarify',reason:guest.reason}};
      return companionCommand(view,name,args,guest.id);
    }
  };
  const invoke=(name,args)=>prepareAction({name,arguments:JSON.stringify(args)},{social,operations});
  return {names,view,social,invoke};
}

test('本人可自报、更正或撤回称呼，不接受代填、邮件、座号和身份参数，隔房隔离',()=>{
  const {names,view,invoke}=setup();
  for(const nickname of ['张@x.co','王\n总','三号座','8号','他','']) {
    invoke('remember_me',{nickname});
    assert.equal(names.own('room','m0'),undefined);
  }
  assert.equal(invoke('remember_me',{nickname:'小林',memberId:'m1'}),undefined);
  assert.equal(invoke('remember_me',{nickname:'小林'}).result.status,'remembered');
  assert.equal(names.own('room','m0'),'小林');
  assert.equal(names.own('room','m1'),undefined);
  assert.equal(names.resolve({...view,roomId:'elsewhere'},'小林').reason,'unknown');
  invoke('remember_me',{nickname:'阿林'});
  assert.equal(names.resolve(view,'小林').reason,'unknown');
  assert.equal(names.resolve(view,'阿林').id,'m0');
  assert.equal(invoke('forget_me',{}).result.status,'forgotten');
  assert.equal(names.resolve(view,'阿林').reason,'unknown');
});

test('A 指定 B 席佳丽和 C 合舞或敬酒，操作参数只有内部身份，离席后换人不继承',()=>{
  const {names,view,invoke}=setup();
  names.set('room','m2','g2','小林');
  const args={target:'可可',guest:'小林'};
  assert.deepEqual(invoke('dance_with_guest',args),{type:'show.duet',payload:{round:'round',target:'coco',recipient:'m2'}});
  assert.deepEqual(invoke('visit',{...args,activity:'敬酒'}),{type:'companion.visit',
    payload:{round:'round',target:'coco',recipient:'m2',activity:'敬酒'}});
  assert.doesNotMatch(JSON.stringify(view),/小林/);
  view.members[2].online=false;
  assert.equal(invoke('dance_with_guest',args).result.reason,'away');
  view.members[2].online=true;
  assert.equal(invoke('dance_with_guest',args).payload.recipient,'m2');
  names.leave('room','g2');
  assert.equal(names.own('room','m2'),undefined);
  view.members[2].memberId='replacement';
  assert.equal(invoke('dance_with_guest',args).result.reason,'unknown');
  assert.equal(invoke('dance_with_guest',{target:'可可'}),undefined);
});

test('重名不猜，追问保留佳丽和动作，不保留名字，补充席号只用一次，不把提及当自报',()=>{
  const {names,invoke,social}=setup();
  names.set('room','m1','g1','小林');
  names.set('room','m2','g2','小林');
  const args={target:'可可',guest:'小林'};
  assert.deepEqual(invoke('dance_with_guest',args).result,{status:'clarify',reason:'duplicate'});
  assert.doesNotMatch(JSON.stringify(social),/小林/);
  assert.equal(invoke('identify_guest',{guest:'9号座'}).result.reason,'unknown');
  const response=invoke('identify_guest',{guest:'3号座'});
  assert.equal(response.payload.target,'coco');
  assert.equal(response.payload.recipient,'m2');
  assert.equal(invoke('identify_guest',{guest:'3号座'}).result.status,'expired');
  assert.equal(names.own('room','m0'),undefined);
  invoke('visit',{...args,activity:'敬酒'});
  social.question.until=0;
  assert.equal(invoke('identify_guest',{guest:'3号座'}).result.status,'expired');
});
