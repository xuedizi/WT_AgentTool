import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDatabase} from '../server/db.js';
import {createRoomService} from '../server/api.js';
import {digest} from '../server/session.js';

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
