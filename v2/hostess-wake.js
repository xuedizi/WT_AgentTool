import { createWakeWord } from './wake-word.js';
import { createVoiceEntry } from './voice-entry.js';

// A separate worklet owns the local-only input. Never reuse its port or
// partially filled packets for chat. The room keeps its normal voice gates.
export function createHostessWake({entry,voice,eligible,change,call}) {
  let current;
  function release(s) {
    if (s.track) s.track.enabled=false;
    s.input?.disconnect();
    s.mic?.disconnect();
    s.mic?.port.close();
    if (s.watch) s.borrowed?.context.removeEventListener?.('statechange',s.watch);
    s.borrowed?.release();
    if (s.reserved) voice.reserveForChat(false);
    s.input=s.mic=s.borrowed=s.track=null;
    s.reserved=false;
    clearTimeout(s.opening);
    clearTimeout(s.training);
  }
  function stop(reason='') {
    const s=current;
    if (!s) return;
    current=null;
    release(s);
    s.detector.clear();
    if (s.device!==entry) s.device.cancel();
    change(reason);
  }
  async function listen(s) {
    try {
      if (document.hidden || !eligible()) return stop();
      if (!voice.reserveForChat(true,'安姐本机待命',true)) return stop('busy');
      s.reserved=true;
      s.opening=setTimeout(()=>{ if (current===s) stop('mic'); },20000);
      change('opening');
      if (!s.device.ready && !await s.device.prepare()) {
        if (current===s) stop('mic');
        return;
      }
      if (current!==s) return;
      s.borrowed=s.device.borrow(()=>stop());
      if (!s.borrowed) return stop('busy');
      const {context,stream}=s.borrowed;
      const track=s.track=stream.getAudioTracks()[0];
      await context.resume();
      if (current!==s) return;
      await context.audioWorklet.addModule(new URL('./sofa-mic.js',import.meta.url));
      if (current!==s) return;
      if (document.hidden || !eligible()) return stop();
      if (track.readyState!=='live' || context.state!=='running') return stop('mic');
      clearTimeout(s.opening);
      s.watch=()=>{ if (current===s && !s.calling && context.state!=='running') stop('mic'); };
      context.addEventListener?.('statechange',s.watch);
      const mic=s.mic=new AudioWorkletNode(context,'sofa-mic',{numberOfOutputs:0,channelCount:1,
        processorOptions:{localOnly:true}});
      mic.onprocessorerror=()=>{ if (s.mic===mic) stop('mic'); };
      mic.port.onmessage=({data})=>{
        if (current!==s || s.mic!==mic) return;
        if (document.hidden || !eligible() || !track.enabled || track.readyState!=='live' ||
            context.state!=='running') return stop();
        const event=s.detector.push(data);
        if (!event) return;
        if (event==='armed') {
          s.armed=true;
          clearTimeout(s.training);
        }
        if (event!=='wake') return change(event);
        release(s);
        s.calling=true;
        change('calling');
        call(s.device);
      };
      s.input=context.createMediaStreamSource(stream);
      s.input.connect(mic);
      track.enabled=true;
      if (!s.armed) s.training=setTimeout(()=>{ if (current===s) stop('timeout'); },20000);
      change(s.armed?'armed':'first');
    } catch {
      if (current===s) stop('mic');
    }
  }
  return {
    start(consent) {
      if (current || consent!==true || document.hidden || !eligible()) return;
      current={detector:createWakeWord(),device:entry?.ready ? entry : createVoiceEntry()};
      return listen(current);
    },
    stop,
    get active() { return Boolean(current); },
    get calling() { return Boolean(current?.calling); },
    ended(reason) {
      const s=current;
      if (!s?.calling) return;
      if (reason!=='timeout' || !s.device.ready || !eligible()) {
        stop();
        if (!reason || reason==='paused') entry?.cancel?.();
        return;
      }
      s.calling=false;
      return listen(s);
    }
  };
}

const labels={
  opening:'正在准备麦克风', first:'请喊一声「安姐」', again:'请再喊一声「安姐」',
  retry:'两次声音不同，请重新喊「安姐」', armed:'本机待命，喊「安姐」',
  mic:'麦克风不可用，重试', busy:'麦克风占用中，重试', timeout:'未听清，重新设置'
};

export function mountHostessWake(parent,{entry,voice,eligible,call,notice}) {
  const button=document.createElement('button');
  button.type='button';
  button.hidden=true;
  button.setAttribute('aria-live','polite');
  button.textContent='设置「安姐」语音唤醒';
  const dialog=document.createElement('dialog');
  dialog.className='wake-terms';
  dialog.setAttribute('aria-label','语音唤醒设置');
  const title=document.createElement('h3');
  title.textContent='喊一声「安姐」';
  const terms=document.createElement('p');
  terms.textContent='请在安静处喊两次「安姐」，每次说完停一秒。前台待命会持续使用麦克风，最长 10 分钟。只在本机内存比对声音，不上传待命音频。近似声音可能误唤醒。';
  const info=document.createElement('p');
  info.textContent='匹配后安姐过来问候，说完才接收您的语音。'+notice+'静默结束后恢复待命。手动关麦、切后台、离房或开始其他活动即停止并清除样本。';
  const label=document.createElement('label');
  label.className='hostess-opt';
  const consent=document.createElement('input');
  Object.assign(consent,{type:'checkbox',autocomplete:'off'});
  label.append(consent,'同意本机待命和唤醒后接通安姐');
  const cancel=document.createElement('button'), enable=document.createElement('button');
  cancel.type=enable.type='button';
  cancel.textContent='取消';
  enable.className='primary';
  enable.textContent='开始设置';
  dialog.append(title,terms,info,label,cancel,enable);
  parent.append(button,dialog);
  const wake=createHostessWake({entry,voice,eligible,call,change(state) {
    button.textContent=state ? labels[state] || '安姐正在过来' : '设置「安姐」语音唤醒';
    if (wake.active && !wake.calling) button.textContent+=' · 关麦';
    button.classList.toggle('listening',wake.active);
    button.hidden=wake.calling || !eligible();
  }});
  consent.onchange=()=>{enable.disabled=!consent.checked;};
  cancel.onclick=()=>dialog.close();
  enable.onclick=()=>{
    if (!dialog.open || !consent.checked) return;
    dialog.close();
    void wake.start(true);
  };
  button.onclick=()=>{
    if (wake.active) {
      wake.stop();
      entry?.cancel?.();
      return;
    }
    if (!eligible()) return;
    consent.checked=false;
    enable.disabled=true;
    dialog.showModal();
  };
  function stop() {
    if (dialog.open) dialog.close();
    wake.stop();
  }
  return {
    stop, ended:wake.ended,
    update() {
      const idle=eligible();
      if (!idle && !wake.calling) stop();
      button.hidden=!idle || wake.calling;
    }
  };
}
