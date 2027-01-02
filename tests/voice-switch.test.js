import {test} from 'node:test';
import assert from 'node:assert/strict';
import {switchboard} from '../experiments/livekit/switchboard.js';
import {sessions} from '../server/voice-sessions.js';

function fixture(overrides={},ms=2000) {
  const exit=Promise.withResolvers();
  const removed=[],mesh=[],sfu=[];
  const board=switchboard({
    exited:exit.promise,leave:c=>removed.push(c),drain:async()=>{},
    signal:(client,msg)=>sfu.push(msg),...overrides
  },ms);
  function attach(roomId='main') {
    const client={roomId,memberId:Math.random().toString(36)};
    const messages=[];
    const reply=message=>messages.push(message);
    const valid=()=>!client.invalid;
    board.attach(client,reply,valid,()=>{client.cleared=true;});
    const send=msg=>board.signal(client,msg,reply,valid,()=>mesh.push(msg));
    return {client,messages,send,ack:epoch=>send({type:'voice.stopped',epoch})};
  }
  return {board,attach,mesh,sfu,removed,exit};
}

test('整房停旧后启新，重复切换去重，旧代消息、重复确认及跨房确认无效',async()=>{
  const {board,attach,mesh,sfu}=fixture();
  const a=attach(), b=attach(), c=attach('other');
  const change=board.change('main',0,'livekit');
  assert.equal(board.change('main',0,'livekit'),change);
  await assert.rejects(board.change('main',1,'mesh'),/Stale/);
  assert.ok(a.client.cleared && b.client.cleared && !c.client.cleared);
  a.ack(1);
  a.ack(1);
  b.ack(0);
  c.ack(1);
  b.send({type:'voice.join',epoch:1});
  a.send({type:'voice.sfu.join',epoch:1});
  assert.equal(mesh.length+sfu.length,0);
  assert.equal(board.status('main').mode,'paused');
  assert.equal(board.status('other').mode,'mesh');
  const late=attach();
  assert.equal(late.messages[0].mode,'paused');
  b.ack(1);
  assert.deepEqual(await change,{mode:'livekit',epoch:2,connections:3});
  await assert.rejects(board.change('main',0,'mesh'),/Stale/);
  a.send({type:'voice.join',epoch:0});
  a.send({type:'voice.sfu.join',epoch:2});
  assert.equal(mesh.length,0);
  assert.equal(sfu.length,1);
  assert.equal(late.messages.at(-1).mode,'livekit');
});

test('撤销在途时不提交，断连移除旧连接，重连看到当前代次',async()=>{
  const wait=Promise.withResolvers();
  const {board,attach,removed}=fixture({drain:()=>wait.promise});
  const a=attach();
  const start=board.change('main',0,'livekit');
  a.ack(1);
  wait.resolve();
  await start;
  const back=board.change('main',2,'mesh');
  assert.deepEqual(removed,[a.client]);
  board.leave(a.client);
  await back;
  assert.equal(attach().messages[0].epoch,4);
});

test('等不到停止确认则保持暂停，重新发起需新一轮确认', async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {board,attach}=fixture();
  const a=attach();
  const start=board.change('main',0,'livekit');
  t.mock.timers.tick(2001);
  await assert.rejects(start,/paused/);
  assert.equal(board.status('main').mode,'paused');
  const retry=board.change('main',1,'mesh');
  a.ack(1);
  assert.equal(board.status('main').mode,'paused');
  a.ack(2);
  assert.equal((await retry).mode,'mesh');
});

test('SFU 进程退出触发整房回退，未确认停旧前不能入 Mesh',async()=>{
  const {board,attach,mesh,exit}=fixture();
  const a=attach();
  const outgoing=board.change('main',0,'livekit');
  a.ack(1);
  await outgoing;
  exit.resolve();
  await Promise.resolve();
  assert.equal(board.status('main').mode,'paused');
  a.send({type:'voice.join',epoch:3});
  assert.equal(mesh.length,0);
  a.ack(3);
  await board.fallback;
  assert.equal(board.status('main').mode,'mesh');
  a.send({type:'voice.join',epoch:4});
  assert.equal(mesh.length,1);
  await assert.rejects(board.change('main',4,'livekit'),/offline/);
});

test('切换时迟到的 SFU 授权被撤销，旧凭据不能送达或延续',async()=>{
  const issue=Promise.withResolvers(), revoke=Promise.withResolvers();
  const entered=Promise.withResolvers(), revoked=Promise.withResolvers();
  const media=sessions({
    issue:()=>{entered.resolve();return issue.promise;},
    revoke:()=>{revoked.resolve();return revoke.promise;},stop:()=>assert.fail('unexpected stop')
  });
  const {board,attach}=fixture(media);
  const a=attach();
  const start=board.change('main',0,'livekit');
  a.ack(1);
  await start;
  a.send({type:'voice.sfu.join',epoch:2,session:'a'.repeat(32),mode:'mic'});
  await entered.promise;
  const change=board.change('main',2,'mesh');
  a.ack(3);
  issue.resolve('synthetic');
  await revoked.promise;
  assert.equal(board.status('main').mode,'paused');
  revoke.resolve();
  await change;
  assert.ok(a.messages.every(msg=>msg.type==='voice.topology'));
});

test('清退失败不能当作授权失效，等待进程退出和第二次确认后才允许回退', async()=>{
  let failed=false;
  const {board,attach,exit,mesh}=fixture({drain:async()=>{if(failed) throw Error('remove failed');}});
  const a=attach();
  const start=board.change('main',0,'livekit');
  a.ack(1);
  await start;
  failed=true;
  const back=board.change('main',2,'mesh');
  a.ack(3);
  await assert.rejects(back,/remove failed/);
  assert.equal(board.status('main').mode,'paused');
  a.send({type:'voice.join',epoch:3});
  assert.equal(mesh.length,0);
  exit.resolve();
  await Promise.resolve();
  a.ack(3);
  assert.equal(board.status('main').mode,'paused');
  a.ack(4);
  await board.fallback;
  assert.equal(board.status('main').mode,'mesh');
});

test('切换等待期间 SFU 已退出时只提交 Mesh，其他房间不被重启',async()=>{
  const {board,attach,exit}=fixture();
  const a=attach(), b=attach('other');
  const change=board.change('main',0,'livekit');
  exit.resolve();
  await Promise.resolve();
  a.ack(1);
  await change;
  await board.fallback;
  assert.equal(board.status('main').mode,'mesh');
  assert.ok(!a.messages.some(m=>m.mode==='livekit'));
  assert.equal(b.messages.length,1);
});
