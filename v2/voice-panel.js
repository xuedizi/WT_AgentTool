import {roleName} from '../src/room-roles.js';
import {icon} from './lounge-icons.js';

const terms='角色语音经阿里云百炼处理。安姐可记本人称呼和偏好，本席佳丽可记本房昵称，离房清除。服务动作全房可见。建议戴耳机。';

export function voicePanel(parent,actions) {
  function node(parent,tag,cls,text) {
    const el=document.createElement(tag);
    el.className=cls;
    el.textContent=text || '';
    parent.append(el);
    return el;
  }
  function button(parent,text,run) {
    const el=node(parent,'button','',text);
    el.type='button';
    el.onclick=run;
    return el;
  }
  const root=node(parent,'section','room-voice');
  root.setAttribute('aria-label','包间通话');
  const bar=node(root,'div','rv-bar');
  const mic=button(bar,'',()=>{panel.hidden=true;actions.toggle();draw();});
  mic.className='rv-mic';
  const on=icon('mic'),off=icon('micOff');
  mic.append(off);
  const badge=node(mic,'span','rv-state');
  badge.setAttribute('role','status');
  const expand=button(bar,'',()=>{panel.hidden=!panel.hidden;draw();});
  expand.append(icon('talk'));
  const detail=node(root,'div','rv-detail');
  const captions=node(detail,'div','rv-lines');
  const mine=node(captions,'div','');
  const stage=node(captions,'div','');
  const note=node(detail,'div','rv-info');
  const retry=button(detail,'重新收听',actions.listen);
  const quickCall=button(detail,'',()=>{ if (model.quick) actions.choose(model.quick.id); });
  quickCall.className='rv-quick';
  const pack=node(detail,'div','rv-options');
  const progress=node(pack,'div','rv-info');
  const install=button(pack,'安装中文语音包并开启点名',actions.install);
  const skip=button(pack,'暂不开启点名',()=>actions.disableNames());
  const panel=node(detail,'div','rv-options');
  panel.id='rv-choices';
  expand.setAttribute('aria-controls',panel.id);
  panel.hidden=true;
  const list=node(panel,'div','rv-list');
  const room=button(panel,'回包间开麦',()=>{panel.hidden=true;actions.room();draw();});
  const enable=button(panel,'开启本机点名',actions.names);
  const stop=button(panel,'关闭本机点名',actions.disableNames);
  const hint=node(panel,'div','rv-info');
  const prompt=node(detail,'div','rv-options rv-confirm');
  const desc=node(prompt,'div','');
  const accept=button(prompt,'确认',actions.confirm);
  button(prompt,'取消',actions.cancel);
  const resume=button(detail,'恢复通话声音',actions.resume);
  function dismiss(event) {
    if (panel.hidden) return;
    if (event.type==='keydown') {
      if (event.key!=='Escape') return;
      event.preventDefault();
      expand.focus({preventScroll:true});
    } else if (root.contains(event.target)) return;
    panel.hidden=true;
    draw();
  }
  document.addEventListener('pointerdown',dismiss,true);
  document.addEventListener('keydown',dismiss,true);
  let model,key;
  function draw() {
    const {mode,seated,connected,available,enabled,open,roles,call,shared,pending,notice,names,
      canName,blocked,muted,quick}=model;
    root.hidden=!seated && !enabled;
    const action=enabled ? seated?'关麦':'取消开麦' : '包间开麦';
    // Keep the recipient or a pending transition visible. The icon covers steady mic states.
    const status=enabled && (!open || call) ? mode.split(' · ')[0] : '';
    badge.hidden=!status;
    if (badge.textContent!==status) badge.textContent=status;
    const symbol=enabled?on:off;
    if (mic.firstChild!==symbol) mic.firstChild.replaceWith(symbol);
    mic.title=mode+'，点击'+action;
    mic.setAttribute('aria-label',action);
    mic.setAttribute('aria-description',mode);
    mic.setAttribute('aria-pressed',String(enabled));
    root.dataset.scope=call?.public?'public':open?'room':call?'private':'off';
    mic.disabled=!enabled && !connected;
    expand.hidden=!seated || !!pending;
    expand.title=panel.hidden?'找人说话':'收起';
    expand.setAttribute('aria-label',expand.title);
    expand.setAttribute('aria-expanded',String(!panel.hidden));
    room.hidden=!enabled || open;
    room.disabled=!connected;
    mine.textContent=call?.text || '';
    stage.textContent=shared ? shared.slot+' 号座 · 公开问'+roleName(shared.target)+(shared.text?' · '+shared.text:'') : '';
    captions.hidden=!mine.textContent && !stage.textContent;
    note.textContent=(muted && (call || shared) ? '角色已静音 · ' : '') + notice;
    note.hidden=!note.textContent;
    retry.hidden=!model.retryListen;
    quickCall.hidden=!quick || !panel.hidden || !!pending;
    quickCall.textContent=quick?'和'+roleName(quick.id)+'私聊':'';
    pack.hidden=!!pending || !['downloadable','installing'].includes(names);
    install.hidden=names==='installing';
    skip.textContent=install.hidden?'安装后也不开启点名':'暂不开启点名';
    progress.textContent=install.hidden?'正在安装中文语音包，仍可点人私聊。':'点名模型不可用，可选装浏览器中文语音包或直接点人私聊。';
    resume.hidden=!blocked;
    const active=!!(enabled && available && connected);
    enable.hidden=!active || !canName || !!names;
    stop.hidden=!names || !pack.hidden;
    hint.textContent=!available?'角色语音暂不可用':
      !canName?'此浏览器不支持本机点名，请直接点选私聊。':
      names==='checking'?'正在检查本机中文识别…':
      names==='local'?'单独喊名字，接通后再说。公麦下朋友可能听见名字。':'';
    hint.hidden=!hint.textContent;
    list.hidden=!available;
    const signature=JSON.stringify([roles,connected,available,!!shared,call?.id,call?.public]);
    if (key!==signature) {
      key=signature;
      list.replaceChildren();
      for (const {id} of roles) {
        const name=roleName(id);
        const row=node(list,'div','rv-row');
        const direct=button(row,'私聊'+name,()=>actions.choose(id));
        direct.setAttribute('aria-label','私聊'+name);
        direct.setAttribute('aria-pressed',String(call?.id===id && !call.public));
        const ask=button(row,'公开问',()=>actions.choose(id,true));
        ask.setAttribute('aria-label','公开问'+name);
        direct.disabled=!connected || !available;
        ask.disabled=direct.disabled || !!shared;
      }
    }
    prompt.hidden=!pending;
    detail.classList.toggle('rv-feedback',panel.hidden && prompt.hidden);
    detail.hidden=panel.hidden && prompt.hidden && captions.hidden && note.hidden && quickCall.hidden && pack.hidden && resume.hidden;
    if (pending) {
      const name=roleName(pending.id);
      desc.textContent=pending.room ? '将对包间开麦。请在 8 秒内说「确认开麦」或点下方按钮。' : pending.names ?
        '首次加载约 17 MB，点名只在本机识别。最长 10 分钟，可随时关闭。近音可能误触。喊名字会接通私聊，包间开麦时大家可能听见呼叫词，接通后再说。'+terms :
        (pending.public?'公开问'+name+'，下一问一答包间可听，答完保持包间开麦。之前的私聊不公开。':
        '接通后只和'+name+'私聊，包间听不到你的新发言。')+terms;
      accept.textContent=pending.room?'确认开麦':pending.names?'同意并开启点名':pending.public?'确认公开':'同意并私聊';
    }
  }
  let previous;
  return {
    showRoles() { panel.hidden=false; draw(); },
    update(next) {
      const signature=JSON.stringify([next.mode,next.seated,next.roles,next.available,next.call?.text,next.call?.id,
        next.call?.public,next.shared?.id,next.shared?.text,next.pending,next.notice,next.connected,next.enabled,
        next.open,next.names,next.canName,next.blocked,next.muted,next.quick,next.retryListen]);
      if (signature===previous) return;
      previous=signature;
      if (next.pending || next.call && next.call!==model?.call) panel.hidden=true;
      model=next;
      draw();
    },
    remove(){
      document.removeEventListener('pointerdown',dismiss,true);
      document.removeEventListener('keydown',dismiss,true);
      root.remove();
    }
  };
}
