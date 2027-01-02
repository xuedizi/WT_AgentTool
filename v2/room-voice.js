import {roomRoles,roleName} from '../src/room-roles.js';
import {createVoiceEntry} from './voice-entry.js';
import {roomInput,replyAudio,privateInputStatus} from './room-audio.js';
import {nameCommand,listenNames,supportsLocalNames} from './role-names.js';
import {voicePanel} from './voice-panel.js';

const errors={
  seat:'角色已离席或语音已换页', busy:'已有公开问答或另一页正在通话，请稍后再试',
  network:'语音连接中断', quota:'角色语音额度已用完', forbidden:'角色语音不可用',
  unclear:'没听清，请重试', paused:'已结束私聊', timeout:'通话超时'
};

export function mountRoomVoice(container,{voice,entry,volume,speech,now}) {
  let send, available=false, consent=false, disposed=false, seated=false, roles=[];
  let device, input, context, publishing=false, mediaSession, attending, timer;
  let call, shared, sequence=0, notice='', pending, wake;
  let lastAudio=0, namesRequested=false, returnTimer, namesTimer;
  let ownRole, tipKey, tipUntil, preparedModel=entry?.model;
  let connectionNote='', retryListen=false;
  function stageVolume() { return volume() * (voice.speaking ? .22 : 1); }
  const canName=supportsLocalNames();
  const active=()=>!!send && seated && !disposed && !document.hidden;
  const has=role=>roles.some(r=>r.id===role.id && r.binding===role.binding);
  const panel=voicePanel(container,{
    toggle, listen, choose, confirm, cancel:()=>{ pending=null; render(); },
    room:()=>switchTo(null), names:enableNames, install:()=>wake?.install(), disableNames,
    resume:()=>{ if (context) void context.resume().catch(()=>{}); }
  });
  voice.manage({toggle,listen,connected,lost,progress});
  function progress(text,stage) {
    connectionNote=text;
    retryListen=stage==='failed';
    render();
  }
  function render() {
    if (disposed) return;
    const mode=!seated ? '入座后开麦' : device || publishing || (input && !attending) ? '连接麦克风中' :
      call ? !call.listening ? '正在接通'+roleName(call.id)+' · 暂停发送' :
        call.public ? '公开问'+roleName(call.id)+' · 包间可听' :
        '私聊'+roleName(call.id)+' · 仅本人可听' :
      input?.open ? '包间开麦 · 同房可听' : attending ? '已关麦 · 只听' : '未开麦';
    const blocked=context && context.state!=='running';
    let feedback=notice;
    if (call?.listening && !call.public) {
      if (blocked) feedback='通话音频已暂停，请点下方恢复';
      else if (input.track.muted || !input.track.enabled) feedback='麦克风已静音，请检查输入设备';
      else if (!(performance.now()<call.reconnectedUntil)) feedback=call.monitor?.hint(performance.now()) || notice;
    }
    const quick=input?.open && available && !call && !shared && !blocked && active() ? ownRole : null;
    const key=input?.open && !call && !shared && wake?.mode==='local' ? quick?.binding || 'hostess' : '';
    if (tipKey!==key) {
      tipKey=key;
      tipUntil=performance.now()+10000;
    }
    if (wake?.mode==='checking' && !pending && !call && !feedback) feedback='正在加载本机点名，仍可点人私聊';
    if (key && !pending && !feedback && wake.waiting) {
      feedback=quick?'暂未识别到名字，可直接点下方私聊':'暂未识别到名字，可点「找人说话」';
    } else if (key && !pending && !feedback && performance.now()<tipUntil) {
      const name=roleName(quick?.id || 'hostess');
      feedback=echo() ? '台词结束后再喊「'+name+'」' : '可单独喊「'+name+'」，等私聊接通再说';
    }
    if (wake?.retry && !pending && !blocked && !echo())
      feedback='想找'+wake.retry+'？请在 4 秒内再喊一次名字';
    panel.update({mode,seated,roles,available,call,shared,pending,notice:connectionNote || feedback,quick,
      retryListen:retryListen && active() && !device && !input,
      connected:!!send, enabled:!!(input || device || entry?.mode==='room'),
      open:!!input?.open, names:wake?.mode,canName,
      blocked,muted:!volume()});
  }
  function contextForOutput() {
    if (!context || context.state==='closed') context=new AudioContext();
    if (context.state!=='running') void context.resume().catch(()=>{});
    return context;
  }
  function listen() {
    if (!active() || input || device) return;
    attending=null;
    contextForOutput();
    voice.listen();
    notice='正在加入包间语音';
    render();
  }
  function connected(session) {
    if (!send || disposed) return;
    if (session===attending) return;
    if (session!==mediaSession) { shared?.audio?.stop(); shared=null; }
    if (call && call.mediaSession && call.mediaSession!==session) mute('媒体连接已变更');
    mediaSession=session;
    attending=null;
    if (voice.sfu && input) {
      clearTimeout(timer);
      timer=setTimeout(()=>{
        if (session===mediaSession && !attending) mute('语音连接超时，请重试');
      },26000);
    }
    send({type:'chat.attend',route:1,mediaSession});
  }
  function lost() {
    connectionNote='';
    retryListen=false;
    attending=mediaSession=null;
    shared?.audio?.stop();
    shared=null;
    mute('语音中断，请主动重新加入');
  }
  function clearCall() {
    const old=call;
    call=null;
    if (!old) return;
    clearTimeout(old.timer);
    old.detach?.();
    old.audio?.stop();
    if (old.started) send?.({type:'chat.stop',session:old.session});
  }
  function discardModel() {
    preparedModel?.close();
    preparedModel=undefined;
  }
  function mute(reason='') {
    discardModel();
    clearTimeout(timer);
    clearTimeout(returnTimer);
    namesRequested=false;
    entry?.cancel?.();
    entry=null;
    device?.cancel();
    device=null;
    publishing=false;
    pending=null;
    clearCall();
    disableNames(false);
    const old=input;
    input=null;
    old?.dispose();
    voice.waiting(false);
    if (old) {
      if (voice.sfu) attending=mediaSession=null;
      voice.release();
    }
    voice.routing('',false);
    notice=reason;
    render();
  }
  function toggle() {
    if (input || device || entry?.mode==='room') return mute();
    if (active()) switchTo(null);
  }
  async function acquire(prepared) {
    if (!active() || input || device) return;
    const request=device=prepared || createVoiceEntry();
    let source;
    voice.waiting(true);
    render();
    try {
      if (!prepared) await request.prepare();
      if (device!==request || !active()) return;
      device=null;
      const result=request.take();
      if (!result) {
        mute('麦克风不可用，仅收听');
        if (!attending) voice.listen();
        return;
      }
      if (context && context!==result.context) {
        shared?.audio?.stop();
        if (shared) shared.audio=null;
        void context.close().catch(()=>{});
      }
      context=result.context;
      if (context.state==='suspended') void context.resume().catch(()=>{});
      try { input=roomInput(result,()=>mute('麦克风已断开')); }
      catch (err) { result.stream.getTracks().forEach(t=>t.stop()); throw err; }
      source=input;
      publishing=true;
      if (voice.sfu) attending=mediaSession=null;
      // LiveKit owns the SDK and grant timers. Start the chat acknowledgement
      // deadline in connected() only after the media session is established.
      if (!voice.sfu) timer=setTimeout(()=>{ if (publishing && source===input) mute('加入超时，请重试'); },26000);
      render();
      await voice.publish(input.stream,result.stream);
      if (input!==source) return;
      publishing=false;
      if (!voice.sfu) {
        clearTimeout(timer);
        timer=setTimeout(()=>{ if (!attending && source===input) mute('语音连接超时，请重试'); },26000);
      }
      route();
    } catch {
      if (device===request || input===source) mute('无法接入麦克风');
    }
  }
  function route() {
    if (!input || publishing || !active() || !attending) return;
    clearTimeout(timer);
    if (namesRequested && available) {
      namesRequested=false;
      consent=true;
      startNames();
    }
    if (!call) {
      input.gate(true);
      voice.routing('',false);
      render();
      return;
    }
    if (call.started) return;
    call.started=true;
    call.mediaSession=attending;
    const c=call;
    c.timer=setTimeout(()=>{ if (c===call) mute('接通超时'); },18000);
    if (!send({type:'chat.start',route:1,mediaSession:attending,session:c.session,target:c.id,
      binding:c.binding,scope:c.public?'public':'private',confirmed:c.public,consent:true})) mute('连接中断');
    render();
  }
  function choose(id,isPublic=false) {
    const role=roles.find(r=>r.id===id);
    if (!active() || !role || !available) return;
    if (isPublic && shared) { notice='已有公开问答，您可先私聊'; return render(); }
    if (!consent || isPublic) {
      pending={...role,public:isPublic};
      return render();
    }
    switchTo(role);
  }
  function confirm() {
    if (!pending || !has(pending) || !active() || !available) return;
    const request=pending;
    pending=null;
    consent=true;
    if (request.room) return switchTo(null);
    if (request.names) return startNames();
    if (request.public && shared) { notice='正在公开问答，请稍后再试'; return render(); }
    switchTo(request);
  }
  function switchTo(role) {
    if (!active() || (role && !has(role))) return;
    pending=null;
    if (role && call?.id===role.id && !role.public && !call.public) {
      if (input) contextForOutput();
      return render();
    }
    wake?.reset?.();
    if (role && wake?.mode==='downloadable') disableNames(false);
    notice='';
    // Only an already-open room microphone can survive a rejected public bid.
    // Never infer permission to go public from a private or listen-only origin.
    const priorRoom=role?.public && !call && input?.open ? attending : null;
    input?.gate(false);
    speech.stop();
    clearCall();
    if (role) {
      shared?.audio?.stop();
      if (shared) shared.audio=null;
      call={...role,session:++sequence,public:!!role.public,priorRoom,text:''};
    }
    voice.routing(call?'切换中，暂不发送':'',!!call);
    render();
    if (!input) void acquire();
    else { contextForOutput(); route(); }
  }
  async function beginInput(c) {
    try {
      const detach=await input.packets(false,data=>{
        if (!active() || call!==c || !c.listening || c.finished || c.reconnecting) return;
        const audio=btoa(String.fromCharCode(...new Uint8Array(data)));
        if (!send({type:'chat.audio',session:c.session,audio})) mute('语音发送中断');
        else c.monitor?.packet(new Int16Array(data),performance.now());
      });
      if (call!==c || !active()) { detach?.(); return; }
      c.detach=detach;
      if (!send({type:'chat.listen',session:c.session})) mute('语音连接中断');
    } catch { if (call===c) mute('无法启动角色语音'); }
  }
  function stage(m) {
    if (!attending || !active()) return;
    const {event,id,seq,data}=m;
    if (event==='start') {
      if (seq!==1 || shared?.id===id) return;
      shared?.audio?.stop();
      shared={id,seq,...data,text:''};
      speech.stop();
    } else {
      const s=shared;
      if (!s || s.id!==id || seq<=s.seq) return;
      s.seq=seq;
      if (event==='reply') {
        if (!call || call.public) s.audio=replyAudio(contextForOutput(),stageVolume(),()=>{});
      } else if (event==='text') s.text=(s.text+data).slice(-110);
      else if (event==='audio') {
        if (s.audio && (!call || call.public)) {
          lastAudio=Date.now();
          try { s.audio.push(data); } catch { s.audio.stop(); s.audio=null; }
        }
        return;
      } else if (event==='end' || event==='cancel') {
        s.audio?.stop();
        shared=null;
      }
    }
    render();
  }
  function receive(m) {
    if (disposed) return;
    if (m.type==='chat.available') {
      available=!m.blocked && !!window.AudioWorkletNode;
      if (!available) {
        pending=null;
        namesRequested=false;
        discardModel();
        if (call) mute(errors[m.blocked]);
        else if (wake) disableNames();
      } else if (namesRequested) route();
      return render();
    }
    if (m.type==='chat.attending' && m.mediaSession && m.mediaSession===mediaSession && m.route===1) {
      if (attending===mediaSession) return;
      attending=mediaSession;
      connectionNote='';
      retryListen=false;
      if (notice==='正在加入包间语音') notice='';
      route();
      return render();
    }
    if (m.type==='chat.stage') return stage(m);
    const c=call;
    if (!c || m.session!==c.session) return;
    const {type,data}=m;
    if (type==='chat.end') {
      if (m.reason==='busy' && !c.ready && c.priorRoom && active() && input &&
          c.priorRoom===attending && attending===c.mediaSession) {
        clearTimeout(c.timer);
        call=null;
        notice='已有公开问答，包间开麦保持开启';
        return route();
      }
      if (c.public && c.listening && m.reason==='complete') return switchTo(null);
      return mute(errors[m.reason] || '通话已结束');
    }
    if (!active()) return mute();
    if (type==='chat.ready' && !c.ready) {
      if (data?.route!==1 || data.target!==c.id || data.scope!==(c.public?'public':'private')) return mute();
      c.ready=true;
      c.stage=data.id;
      return void beginInput(c);
    }
    if (type==='chat.listening' && c.ready && !c.listening && data?.id===c.stage) {
      clearTimeout(c.timer);
      // The capture context can suspend between selecting a role and receiving
      // permission. Resume the same context, without opening the room branch.
      if (context.state==='suspended') void context.resume().catch(()=>{});
      c.detach.start();
      c.listening=true;
      if (c.public) input.gate(true);
      else c.monitor=privateInputStatus(performance.now());
      voice.routing(c.public?'公开问答':'包间静音 · 私聊'+roleName(c.id),!c.public);
      notice=c.public || c.id==='hostess' ? '已接通，请说话' : '已接通，随时可以说话';
    } else if (type==='chat.reconnecting' && c.listening && !c.public) {
      c.reconnecting=true;
      c.monitor=null;
      c.audio?.stop();
      c.audio=null;
      c.text='';
      notice='正在重新接通，暂不发送语音';
    } else if (type==='chat.reconnected' && c.reconnecting) {
      c.reconnecting=false;
      c.reconnectedUntil=performance.now()+2000;
      c.monitor=privateInputStatus(performance.now());
      notice='已重新接通，请再说一遍';
    } else if (type==='chat.speaking') {
      c.monitor=null;
      c.audio?.stop();
      c.audio=null;
      c.text='';
      notice='正在听…';
    } else if (type==='chat.thinking') {
      if (c.public) { c.finished=true; c.detach?.(); c.detach=null; }
      notice='正在回答…';
    } else if (type==='chat.reply' && !c.public) {
      c.monitor=null;
      notice=roleName(c.id)+'正在说话';
      c.audio?.stop();
      c.text='';
      const audio=c.audio=replyAudio(contextForOutput(),volume(),()=>{
        if (c!==call || c.audio!==audio) return;
        send?.({type:'chat.played',session:c.session,turn:data});
        c.monitor=privateInputStatus(performance.now(),false);
        notice='可以继续说话';
        render();
      });
    } else if (type==='chat.text') c.text=(c.text+data).slice(-110);
    else if (type==='chat.audio') {
      lastAudio=Date.now();
      try { c.audio?.push(data); } catch { mute('播放中断'); }
      return;
    } else if (type==='chat.done') c.audio?.finish();
    render();
  }
  function disableNames(refresh=true) {
    const old=wake;
    wake=null;
    clearTimeout(namesTimer);
    old?.close();
    if (refresh) { notice='本机点名已关闭'; render(); }
  }
  function enableNames() {
    if (!canName || !active() || !available || !input || wake) return;
    pending={...roles[0],names:true};
    render();
  }
  function command(intent) {
    if (!intent || !active() || wake?.mode!=='local' || publishing || (call && !call.listening)) return;
    if (pending) {
      if (intent.cancel) { pending=null; return render(); }
      if (pending.room && intent.confirmRoom) return confirm();
      return;
    }
    if (intent.room && call && !call.public) {
      const request=pending={id:call.id,binding:call.binding,room:true};
      clearTimeout(returnTimer);
      returnTimer=setTimeout(()=>{ if (pending===request) { pending=null; render(); } },8000);
      return render();
    }
    if (intent.ambiguous) {
      notice='听到多个名字，请选一位私聊';
      render();
      return panel.showRoles();
    }
    if (intent.id) choose(intent.id,intent.public);
  }
  function echo() {
    return call?.audio?.playing || shared?.audio?.playing || Date.now()-lastAudio<500 || speech.echo;
  }
  function startNames() {
    if (!input || wake || !canName) return;
    notice='';
    const listener=wake=listenNames(input,text=>{
      if (wake===listener && !echo()) command(nameCommand(text,roles));
    },()=>{
      if (wake!==listener) return;
      if (listener.mode==='unavailable') {
        disableNames(false);
        notice='本机点名暂不可用，可在「找人说话」里点选私聊';
      } else if (listener.mode==='local' && call?.listening) {
        notice='本机点名已开启，可单独喊名字切换';
      }
      render();
    },()=>!active() || !attending || publishing || echo() || input.track.muted ||
      !input.track.enabled || !!(call && !call.listening),
    ()=>voice.speaking,
    text=>!pending && roles.some(r=>roleName(r.id)===text && (call?.public || call?.id!==r.id)),
    preparedModel);
    preparedModel=undefined;
    namesTimer=setTimeout(()=>{ if (wake===listener) disableNames(); },600000);
    void listener.start();
  }
  function update(view) {
    if (disposed) return;
    seated=view.self.journey==='seated';
    const next=roomRoles(view,now());
    if (wake && (next.length!==roles.length || next.some(r=>!has(r)))) wake.reset?.();
    roles=next;
    ownRole=roles.find(r=>r.id===view.self.companionId);
    if (pending && !has(pending)) pending=null;
    if (call && !has(call)) mute('角色已离席');
    if ((input || device) && !seated) mute();
    if (active() && entry) {
      const first=entry;
      entry=null;
      if (first.mode==='room' && first.device.ready) {
        namesRequested=first.names;
        void acquire(first.device);
      }
      else if (first.mode==='listen') {
        listen();
        if (first.denied) notice='麦克风不可用，仅收听';
      }
    }
    if (shared?.audio) {
      if (voice.speaking) {
        shared.overlap ??= Date.now();
        if (Date.now()-shared.overlap>1800) { shared.audio.stop(); shared.audio=null; }
      } else shared.overlap=null;
      shared.audio?.volume(stageVolume());
    }
    if (context && input && context.state==='closed') mute('麦克风已停止');
    render();
  }
  function suspend() {
    voice.cancelPending?.();
    shared?.audio?.stop();
    shared=null;
    mute();
    consent=false;
  }
  return {
    receive, update, choose, suspend,
    get available(){return available;},
    get busy(){return !!(call || shared);},
    get naming(){return !!(wake?.speaking || wake?.retry);},
    setVolume(value) { call?.audio?.volume(value); shared?.audio?.volume(stageVolume()); },
    connection(fn) {
      send=fn;
      if (!fn) { available=false; attending=mediaSession=null; suspend(); }
    },
    dispose() {
      disposed=true;
      suspend();
      if (context) void context.close().catch(()=>{});
      panel.remove();
    }
  };
}
