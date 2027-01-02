import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDatabase} from '../server/db.js';
import {createRoomService} from '../server/api.js';
import {digest} from '../server/session.js';

test('本席点舞按最新阶段解释冲突，预留后换轮不补跳，下一次新请求可以独舞', t=>{
  const dir=mkdtempSync(join(tmpdir(),'lounge-dance-'));
  const path=join(dir,'test.sqlite');
  const db=openDatabase(path);
  const service=createRoomService({databasePath:path,now:()=>20000});
  t.after(()=>{service.close();db.close();rmSync(dir,{recursive:true,force:true});});
  db.prepare('INSERT INTO rooms(id) VALUES(?)').run('r');
  db.prepare('INSERT INTO guests VALUES(?,?,?)').run('a','a@example.test','suit');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest('test'),'a',Date.now()+60000);
  db.prepare('INSERT INTO members(id,room_id,guest_id,slot) VALUES(?,?,?,1)').run('m','r','a');
  const req={headers:{cookie:'ktv_v2_session=test'}};
  const people={m:{journey:'seated',companionId:'beibei',chosenAt:100}};
  const setRoom=state=>db.prepare('INSERT OR REPLACE INTO lounge_state VALUES(?,?,?)')
    .run('r',JSON.stringify({people,show:null,table:{endsAt:50},...state}),60000);
  const request=(round='one',speaker='beibei')=>service.reserveAction(req,'r',round,speaker,'dance_solo',{});
  setRoom({toast:{turns:[{speaker:'hostess'}],endsAt:21000}});
  assert.equal(request().result.status,'toast_busy');
  assert.equal(request('one','coco'),undefined);
  setRoom({sofa:{id:'one',slot:1,startsAt:19000}});
  assert.equal(request().result.status,'leaving');
  const ready=id=>setRoom({sofa:{id,slot:1,startsAt:10000}});
  ready('one');
  const stale=request();
  assert.equal(request().result.status,'room_busy');
  ready('two');
  assert.throws(()=>stale.execute(),{code:'ROOM_BUSY'});
  assert.equal(service.snapshot('a','r').show,null);
  assert.equal(request(),undefined);
  request('two').execute();
  assert.equal(service.snapshot('a','r').show.solo,true);
  assert.equal(request('two').result.status,'stage_busy');
});

test('a command advances its own room; authorization leaves other rooms to the periodic sweep', t => {
  t.mock.timers.enable({apis:['setInterval']});
  const dir = mkdtempSync(join(tmpdir(),'lounge-scoped-'));
  const path = join(dir,'test.sqlite');
  const db = openDatabase(path);
  let now = 1000;
  for (const id of ['a','b','c']) {
    db.prepare('INSERT INTO rooms(id) VALUES(?)').run(id);
    db.prepare('INSERT INTO guests VALUES(?,?,?)').run(id,id+'@example.test','suit');
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(id),id,Date.now()+60000);
    db.prepare('INSERT INTO members(id,room_id,guest_id,slot,offline_deadline) VALUES(?,?,?,1,?)')
      .run(id,id,id,id === 'b' ? 6500 : 60000);
    db.prepare('INSERT INTO lounge_state VALUES(?,?,?)').run(id,
      JSON.stringify({people:{[id]:{journey:'driving',journeyAt:1000}}}),7000);
  }
  const service = createRoomService({databasePath:path, now:()=>now});
  t.after(()=>{service.close();db.close();rmSync(dir,{recursive:true,force:true});});
  const req = id => ({headers:{cookie:'ktv_v2_session='+id}});
  const memberCount = id => db.prepare('SELECT count(*) n FROM members WHERE room_id=?').get(id).n;
  const wake = id => db.prepare('SELECT wake_at FROM lounge_state WHERE room_id=?').get(id).wake_at;
  now=7001;
  assert.equal(service.resolveMember(req('a'),'a'),'a');
  assert.throws(()=>service.resolveMember(req('b'),'b'), {code:'NOT_MEMBER'});
  const result=service.command(req('a'),'a',{type:'journey.skip',id:'skip',payload:{from:'arrival'}});
  assert.equal(result.self.journey,'seated');
  assert.equal(memberCount('b'),1,'other room cleanup must wait for scheduler');
  assert.equal(wake('c'),7000,'another room must not be advanced by traffic in room a');
  t.mock.timers.tick(250);
  assert.equal(memberCount('b'),0);
  assert.ok(wake('c')>now);
});

test('joining a full room reclaims its expired seat before the next tick and leaves unrelated rooms alone', async t => {
  t.mock.timers.enable({apis:['setInterval']});
  const dir = mkdtempSync(join(tmpdir(), 'lounge-transfer-'));
  const path = join(dir, 'test.sqlite');
  const db = openDatabase(path);
  let now = 1000;
  for (const id of ['previous','target','other']) db.prepare('INSERT INTO rooms(id) VALUES(?)').run(id);
  function addMember(guest, room, slot, deadline) {
    db.prepare('INSERT INTO guests VALUES(?,?,?)').run(guest,guest+'@example.test','suit');
    db.prepare('INSERT INTO members(id,guest_id,room_id,slot,offline_deadline) VALUES(?,?,?,?,?)')
      .run('m-'+guest,guest,room,slot,deadline);
  }
  addMember('mover','previous',1,1500);
  addMember('unrelated','other',1,1500);
  for (let slot=1; slot<=10; slot++) addMember('target-'+slot,'target',slot,slot===8 ? 1500 : 30000);
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest('mover-token'),'mover',Date.now()+60000);
  db.prepare('INSERT INTO invites VALUES(?,?,?)').run(digest('valid'),'target',30000);
  const service = createRoomService({databasePath:path, now:()=>now});
  t.after(()=>{service.close();db.close();rmSync(dir,{recursive:true,force:true});});
  now = 1500;
  const req = {
    method:'POST', url:'/api/invites/valid/join', socket:{},
    headers:{host:'localhost', 'content-type':'application/json', cookie:'ktv_v2_session=mover-token'},
    async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({requestId:'join'})); }
  };
  let response;
  const res = {statusCode:200, setHeader(){}, end(body){response=JSON.parse(body);}};
  await service.handle(req, res);
  assert.equal(res.statusCode,200,JSON.stringify(response));
  assert.equal(response.members.length,10);
  assert.equal(response.members.find(m=>m.memberId===response.self.memberId).slot,8);
  assert.equal(db.prepare('SELECT count(*) n FROM members WHERE room_id=?').get('previous').n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM members WHERE room_id=?').get('other').n,1);
});

test('选人交接期间最后一个待答席离线立即续播，保席重连不重复敬酒',t=>{
  const dir=mkdtempSync(join(tmpdir(),'welcome-presence-'));
  const path=join(dir,'test.sqlite');
  const db=openDatabase(path);
  const service=createRoomService({databasePath:path,now:()=>20000});
  t.after(()=>{service.close();db.close();rmSync(dir,{recursive:true,force:true});});
  db.prepare("INSERT INTO rooms(id) VALUES('r')").run();
  for(const [slot,id] of [[1,'a'],[2,'b']]){
    db.prepare('INSERT INTO guests VALUES(?,?,?)').run(id,id+'@example.test','suit');
    db.prepare("INSERT INTO members(id,guest_id,room_id,slot) VALUES(?,?,'r',?)").run(id,id,slot);
  }
  const people={a:{journey:'seated',companionId:'iris',chosenAt:9000,needsToast:true},
    b:{journey:'seated',castOffer:{startsAt:12000,expiresAt:31200}}};
  const state={people,table:{startsAt:0,endsAt:1000},castDeadline:31200,
    background:{trackId:'crazy-glue',startedAt:1000,pausedAt:3000}};
  db.prepare("INSERT INTO lounge_state VALUES('r',?,31200)").run(JSON.stringify(state));
  service.memberOffline('r','b');
  const before=service.snapshot('a','r');
  assert.equal(before.background.pausedAt,undefined);
  assert.equal(before.toast.turns.length,2);
  service.memberOnline('r','b');
  const after=service.snapshot('b','r');
  assert.deepEqual(after.toast,before.toast);
  assert.equal(after.self.castOffer,undefined);
  assert.equal(after.members.length,2);
});
