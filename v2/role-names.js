import {nameSegments} from './name-spotter.js';
import {roleName} from '../src/room-roles.js';

// An exact utterance, never a substring of a request or an overheard story.
const normalize=text=>text.replace(/[\s，。？！、,.?!]/gu,'');
export function nameCommand(text,roles) {
  const phrase=normalize(text);
  if (phrase==='回包间开麦') return {room:true};
  if (phrase==='确认开麦') return {confirmRoom:true};
  if (phrase==='取消') return {cancel:true};
  const matches=roles.filter(({id})=>phrase.includes(roleName(id)));
  if (matches.length>1) return {ambiguous:true};
  if (matches.length!==1) return;
  const id=matches[0].id, name=roleName(id);
  if ([name,'切到'+name,'呼叫'+name,'帮我叫一下'+name].includes(phrase)) return {id};
  if (['请'+name+'公开回答','公开问'+name].includes(phrase)) return {id,public:true};
}

function localEngine() {
  const Engine=window.SpeechRecognition || window.webkitSpeechRecognition;
  if (Engine?.available && 'processLocally' in Engine.prototype) return Engine;
}

function canRunModel() { return !!(window.Worker && window.WebAssembly && window.AudioWorkletNode); }
export function supportsLocalNames() { return canRunModel() || !!localEngine(); }

// Only an explicit button press may install a browser language pack. Closing
// can't cancel a browser download, but must invalidate every pending callback.
export function localNames(track,onText,changed) {
  const Engine=localEngine();
  const options={langs:['zh-CN'],processLocally:true};
  let mode,rec,firstResultTimer,waiting=false;
  function set(next) {
    if (mode==='closed') return;
    mode=next;
    changed();
  }
  function stop() {
    clearTimeout(firstResultTimer);
    if (!rec) return;
    rec.onspeechstart=rec.onend=rec.onerror=rec.onresult=null;
    try { rec.abort(); } catch {}
    rec=null;
  }
  function unavailable() {
    stop();
    set('unavailable');
  }
  async function check(install) {
    set(install?'installing':'checking');
    try {
      if (install && !await Engine.install(options)) return unavailable();
      if (mode==='closed') return;
      const status=await Engine?.available(options);
      if (mode==='closed') return;
      if (!install && ['downloadable','downloading'].includes(status) && Engine.install)
        return set('downloadable');
      if (status!=='available') return unavailable();
      rec=new Engine();
      rec.processLocally=true;
      if (!rec.processLocally) return unavailable();
      rec.lang='zh-CN';
      rec.continuous=true;
      rec.interimResults=false;
      // Some engines report speech activity without ever returning a transcript.
      // Offer the manual route without interrupting a long first utterance.
      rec.onspeechstart=()=>{
        if (mode!=='local' || firstResultTimer) return;
        firstResultTimer=setTimeout(()=>{
          if (mode!=='local') return;
          waiting=true;
          changed();
        },6000);
      };
      rec.onresult=e=>{
        if (mode!=='local') return;
        const words=[];
        for (let i=e.resultIndex;i<e.results.length;i++) if (e.results[i].isFinal) words.push(e.results[i][0].transcript);
        if (!words.length) return;
        clearTimeout(firstResultTimer);
        rec.onspeechstart=null;
        if (waiting) { waiting=false; changed(); }
        onText(words.join(''));
      };
      rec.onend=rec.onerror=unavailable;
      rec.start(track);
      if (rec) set('local');
    } catch { unavailable(); }
  }
  return {
    get mode(){return mode;},
    get waiting(){return waiting;},
    start(){ if (!mode) return check(false); },
    install(){ if (mode==='downloadable') return check(true); },
    close(){ mode='closed'; stop(); }
  };
}

const createWorker=()=>new Worker(new URL('./name-worker.js',import.meta.url),{type:'module'});

// The opt-in form owns a single idle worker until the seated listener takes
// it. No audio input, recognition callbacks or ten-minute listening clock yet.
export function prepareNameModel() {
  if (!canRunModel() || document.hidden) return;
  let worker,ready=false,timer;
  function hidden() { if (document.hidden) close(); }
  function take() {
    if (!worker) return;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange',hidden);
    window.removeEventListener('pagehide',close);
    worker.onmessage=worker.onerror=worker.onmessageerror=null;
    const result={worker,ready};
    worker=null;
    return result;
  }
  function close() { take()?.worker.terminate(); }
  try { worker=createWorker(); } catch { return; }
  document.addEventListener('visibilitychange',hidden);
  window.addEventListener('pagehide',close);
  worker.onerror=worker.onmessageerror=close;
  worker.onmessage=({data})=>{
    if (!worker) return;
    if (!data.ready) return close();
    ready=true;
    clearTimeout(timer);
    timer=setTimeout(close,600000);
  };
  timer=setTimeout(close,90000);
  return {take,close,get active(){return !!worker;}};
}

// One detector per authorised microphone. Never run two recognizers in parallel.
export function listenNames(input,onText,changed,blocked,overlap=()=>false,eligible=()=>true,prepared) {
  let retry,expiry,until=0;
  function clearRetry() {
    if (!retry) return;
    clearTimeout(expiry);
    retry=undefined;
    changed();
  }
  function deliver(text,uncertain=false) {
    const repeat=retry===text && performance.now()<until;
    clearRetry();
    if (!text || blocked()) return;
    if (!repeat && uncertain && eligible(text)) {
      retry=text;
      until=performance.now()+4000;
      expiry=setTimeout(clearRetry,4000);
      changed();
      return;
    }
    onText(text);
  }
  const native=()=>localNames(input.track,text=>deliver(normalize(text),overlap()),changed);
  const segment=nameSegments();
  let worker,detach,timer,fallback,mode,job,serial=0,overlapUntil=0;
  function reset() {
    segment.reset();
    overlapUntil=0;
    clearRetry();
    serial++;
  }
  function stop() {
    clearTimeout(timer);
    detach?.();
    detach=null;
    worker?.terminate();
    worker=null;
    reset();
  }
  function failed() {
    if (fallback || mode==='closed') return;
    stop();
    fallback=native();
    return fallback.start();
  }
  function audio(buffer) {
    if (mode!=='local' || !worker) return;
    if (blocked()) { reset(); return; }
    // Keep the peer activity flag through the end-of-speech pause. No
    // remote audio enters this detector.
    if (overlap()) overlapUntil=performance.now()+900;
    const samples=segment.push(buffer);
    if (!samples || job) return;
    job={id:++serial,at:performance.now(),overlap:performance.now()<overlapUntil};
    timer=setTimeout(failed,3000);
    worker.postMessage({id:job.id,samples,noisy:segment.noisy},[samples.buffer]);
  }
  async function receive({data}) {
    if (!worker) return;
    if (data.error) return failed();
    if (data.ready && mode==='checking') {
      try {
        const release=await input.packets(true,audio);
        if (!worker) { release?.(); return; }
        if (!release) return failed();
        detach=release;
        clearTimeout(timer);
        mode='local';
        changed();
      } catch { failed(); }
    } else if (job && job.id===data.id) {
      clearTimeout(timer);
      const current=job;
      job=null;
      if (serial===data.id && performance.now()-current.at<1000)
        deliver(data.command,!data.explicit && (data.uncertain || current.overlap || overlap()));
    }
  }
  return {
    get retry(){return retry;},
    get speaking(){return segment.speaking;},
    get mode(){return fallback?.mode ?? mode;},
    get waiting(){return fallback?.waiting;},
    start() {
      if (mode || fallback) return;
      if (!canRunModel()) return failed();
      mode='checking';
      changed();
      try {
        const warm=prepared?.take();
        worker=warm?.worker || createWorker();
        worker.onmessage=receive;
        worker.onerror=worker.onmessageerror=failed;
        timer=setTimeout(failed,30000);
        if (warm?.ready) void receive({data:{ready:true}});
      } catch { failed(); }
    },
    install(){return fallback?.install();},
    reset,
    close(){mode='closed';stop();fallback?.close();}
  };
}
