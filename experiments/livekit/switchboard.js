// Trusted in-process controller for the disposable lab. No HTTP or client operation
// can initiate a change. Each phase uses a new epoch, including retry after timeout.
export function switchboard(sfu, timeoutMs=10000) {
  const rooms = new Map();
  let stopped = false;

  function attach(client,send,valid,leaveMesh) {
    const id = client.roomId;
    if (!rooms.has(id)) rooms.set(id,{mode:'mesh',epoch:0,clients:new Map()});
    const room = rooms.get(id);
    const member = {send,valid,leaveMesh};
    room.clients.set(client,member);
    announce(room,member);
  }

  function announce(room,member) {
    if (member.valid()) member.send({type:'voice.topology',epoch:room.epoch,mode:room.mode});
  }

  function acknowledge(room,client) {
    const change = room.pending;
    if (change?.waiting.delete(client) && !change.waiting.size) change.finish();
  }

  function leave(client) {
    const room = rooms.get(client.roomId);
    if (!room?.clients.delete(client)) return;
    if (room.mode==='livekit' && !stopped) sfu.leave(client);
    acknowledge(room,client);
  }

  function signal(client,message,send,valid,mesh) {
    const room = rooms.get(client.roomId);
    if (!room?.clients.has(client) || !valid() || message.epoch!==room.epoch) return;
    if (room.mode==='paused') {
      if (message.type==='voice.stopped') acknowledge(room,client);
      return;
    }
    if (room.mode==='mesh') return mesh();
    const active = () => !stopped && room.epoch===message.epoch && room.clients.has(client) && valid();
    if (active()) sfu.signal(client,message,payload=>{ if (active()) send(payload); },active);
  }

  function status(id) {
    const {mode,epoch,clients} = rooms.get(id);
    return {mode,epoch,connections:clients.size};
  }

  function change(id,expected,target) {
    const room=rooms.get(id);
    if (!room || !['livekit','mesh'].includes(target)) return Promise.reject(Error('Invalid transition'));
    if (room.pending?.expected===expected && room.pending.target===target) return room.pending.done;
    if (room.pending || room.epoch!==expected) return Promise.reject(Error('Stale transition'));
    if (target==='livekit' && stopped) return Promise.reject(Error('SFU offline'));
    if (target===room.mode) return Promise.resolve(status(id));

    const previous = room.mode;
    room.mode='paused';
    room.epoch++;
    const waiting = new Set(room.clients.keys());
    let finish, timer;
    const stoppedClients = new Promise(resolve=>{ finish=resolve; });
    if (!waiting.size) finish();
    const expiry = new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Room remains paused')),timeoutMs);
    });
    const pending=room.pending={expected,target,waiting,finish};
    for (const [client,member] of room.clients) {
      member.leaveMesh();
      if (!stopped && previous==='livekit') sfu.leave(client);
      announce(room,member);
    }
    // A failed revoke is never permission to open Mesh. The actual process exit
    // is an independent proof of isolation and disables further SFU grants.
    const drained = stopped ? Promise.resolve() : sfu.drain(id);
    pending.done=Promise.race([Promise.all([stoppedClients,drained]),expiry]).then(()=>{
      room.mode=stopped ? 'mesh' : target;
      room.epoch++;
      for (const member of room.clients.values()) announce(room,member);
      return status(id);
    }).finally(()=>{
      clearTimeout(timer);
      room.pending=null;
    });
    return pending.done;
  }

  async function offline() {
    stopped=true;
    await Promise.all([...rooms].map(async ([id,room])=>{
      if (room.pending) {
        try { await room.pending.done; } catch { /* still paused */ }
      }
      if (room.mode!=='mesh') await change(id,room.epoch,'mesh');
    }));
  }
  const fallback=sfu.exited.then(offline);
  // Without acknowledgements the room stays paused. The driver checks fallback.
  fallback.catch(()=>{});

  return {switching:true,url:sfu.url,attach,leave,signal,status,change,fallback,
    roomIds:()=>[...rooms.keys()], drain:()=> stopped ? fallback : sfu.drain()};
}
