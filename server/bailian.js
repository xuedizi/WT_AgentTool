import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';

export const model = 'qwen3.8-omni-flash-realtime';

// A RateQuota (TPM/RPM) or an unqualified 403/429 is not a depleted balance.
function depleted(code, message) {
  return /^(?:AllocationQuota\.FreeTierOnly|FreeTierOnly|quota)$/i.test(code) ||
    /\bAllocationQuota\.FreeTierOnly\b|free tier of the model has been exhausted|free allocated quota exceeded/i.test(message);
}

// ws leaves rejected HTTP upgrades to the caller. Only inspect a bounded error
// body, never forward the upstream message, headers or credentials.
function handshakeError(res, finish) {
  const fallback = res.statusCode === 403 ? 'forbidden' : 'network';
  if (![403,429].includes(res.statusCode) || !res.on) {
    res.destroy();
    return finish(fallback);
  }
  let done=false, size=0;
  const chunks=[];
  function end(reason) {
    if (done) return;
    done=true;
    res.destroy();
    finish(reason);
  }
  res.on('error',()=>end(fallback));
  res.on('close',()=>end(fallback));
  res.on('data',chunk=>{
    if (done) return;
    if ((size+=chunk.length)>8192) return end(fallback);
    chunks.push(Buffer.from(chunk));
  });
  res.on('end',()=>{
    if (done) return;
    let body;
    try { body=JSON.parse(Buffer.concat(chunks).toString()); } catch { return end(fallback); }
    const detail=body?.error ?? body;
    end(depleted(detail?.code,detail?.message) ? 'quota' : fallback);
  });
}

function validKey(key) {
  return typeof key==='string' && /^[!-~]+$/.test(key) && !/[,:]/.test(key);
}

// Keep each credential bound to its approved Beijing workspace. Never take
// a host or URL from configuration, or retry a rejected key on another host.
function credentials(env,workspace,primary) {
  const entries=[{workspace,key:primary}];
  const seen=new Set([primary]);
  const paired=env.KTV_BAILIAN_FALLBACKS?.trim();
  const list=paired || env.DASHSCOPE_FALLBACK_KEYS || '';
  for (const value of list.split(',')) {
    const entry=value.trim();
    const [id,key,...extra]=paired ? entry.split(':') : [workspace,entry];
    if (paired && (!/^ws-[a-z0-9][a-z0-9-]{0,59}$/.test(id) || extra.length)) continue;
    if (!validKey(key) || seen.has(key)) continue;
    seen.add(key);
    entries.push({workspace:id,key});
  }
  return entries;
}

export function bailianProvider(env, dial = (url, options) => new WebSocket(url, options)) {
  if (env.KTV_SOFA_CHAT !== 'bailian') return null;
  const workspace = env.KTV_BAILIAN_WORKSPACE;
  const primary = env.DASHSCOPE_API_KEY;
  if (env.KTV_FREE_TIER_VERIFIED !== model || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspace ?? '') ||
      !validKey(primary)) return null;
  const keys=credentials(env,workspace,primary);
  let current=0;
  return (dialogue, emit, fail) => {
    if (current>=keys.length) {
      fail('quota');
      return {close(){}};
    }
    let stream, connected=false, switching=false;
    function receive(event,data) {
      if (event==='ready') {
        connected=true;
        if (switching) {
          switching=false;
          return emit('reconnected');
        }
      }
      return emit(event,data);
    }
    function open() {
      const index=current;
      stream=connect(keys[index],dialogue,receive,reason=>{
        if (reason!=='quota') return fail(reason);
        // Concurrent calls can report the same exhausted key in any order.
        current=Math.max(current,index+1);
        if (current>=keys.length) return fail('quota');
        stream.close();
        if (connected && !switching) {
          // Only an active private route can discard a partial turn safely.
          if (!dialogue.canReconnect || emit('reconnecting')!==true) return fail('network');
          switching=true;
        }
        try { open(); } catch { fail('network'); }
      });
    }
    open();
    return {
      push:audio=>stream.push(audio),
      greet:line=>stream.greet(line),
      prompt:opening=>stream.prompt(opening),
      resumeActions:(skipped,activity)=>stream.resumeActions(skipped,activity),
      close:()=>stream.close()
    };
  };

  function connect({workspace,key},dialogue,emit,fail) {
    const url = 'wss://' + workspace + '.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=' + model;
    const {voice,tools} = dialogue;
    const socket = dial(url, {
      headers:{Authorization:'Bearer ' + key}, handshakeTimeout:8000,
      perMessageDeflate:false, maxPayload:1024 * 1024
    });
    let response, configured = false, ready = false, closed = false;
    const seen = new Set();
    let speaking = false, requested = false, eligible = false;
    function send(type, fields) {
      if (closed || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 128000)
        return fail('network');
      socket.send(JSON.stringify({event_id:randomUUID(), type, ...fields}));
    }
    // A response override only guides the current reply. Keep a pending
    // follow-up in the session until it is answered, replaced or expired.
    let followUp = '', priorInstructions;
    function syncInstructions() {
      const next = dialogue.followUp();
      const instructions = dialogue.instructions() + next;
      if (instructions === priorInstructions) return;
      priorInstructions = instructions;
      followUp = next;
      send('session.update',{session:{instructions,...(dialogue.refreshOnSpeech && {tools})}});
    }
    function respond(instructions) {
      send('response.create', {response:{modalities:['text','audio'],instructions}});
    }
    // Only hold a possible repeated private reply. Once a single chunk goes
    // downstream we cannot replace the voice or its matching captions.
    let pending, rewriting=false;
    function flush() {
      const held=pending;
      pending=null;
      for (const [kind,part] of held.chunks) {
        if (closed) break;
        emit(kind,part);
      }
    }
    function forward(kind,part) {
      if (!pending) return emit(kind,part);
      pending.chunks.push([kind,part]);
      pending.size+=part.length;
      if (kind==='text') pending.text+=part;
      if (pending.size>384000 || pending.chunks.length>512 || pending.text.length>110 ||
          (kind==='text' && !dialogue.checkReply(pending.text,false))) flush();
    }
    function error(code, message) {
      if (closed) return;
      if (depleted(code,message)) fail('quota');
      else fail(String(code) === '403' ? 'forbidden' : 'network');
    }
    socket.on('unexpected-response', (_, res) => {
      handshakeError(res,reason=>{ if (!closed) fail(reason); });
    });
    socket.on('error', () => error('network'));
    socket.on('close', (_, reason) => {
      const text=reason?.toString();
      error(text,text);
    });
    socket.on('message', raw => {
      if (closed) return;
      let event;
      try { event = JSON.parse(raw.toString()); } catch { return fail('network'); }
      const {type, delta} = event ?? {};
      // Some failures arrive as {code,message,request_id} before session.updated.
      // Handle them before the subsequent empty abnormal close hides the reason.
      if (type === undefined && typeof event?.code === 'string' && typeof event.message === 'string')
        return error(event.code, event.message);
      if (type === 'error') return error(event.error?.code ?? event.code, event.error?.message ?? event.message);
      if (type === 'session.created' && !configured) {
        configured = true;
        priorInstructions = dialogue.instructions();
        send('session.update', {session:{
          instructions:priorInstructions, tools, modalities:['text','audio'], input_audio_transcription:null,
          turn_detection:{type:dialogue.acousticVad?'server_vad':'semantic_vad_ec'}, enable_search:false,
          audio:{
            input:{format:{type:'pcm', sample_rate:16000, sample_format:'s16le', channels:1,
              packing:'interleaved', channel_layout:'mono'}},
            output:{voice, format:{type:'pcm', sample_rate:24000}}
          }
        }});
      } else if (type === 'session.updated' && configured && !ready) {
        ready = true;
        emit('ready');
      } else if (ready && type === 'input_audio_buffer.speech_started') {
        response = null;
        pending=null;
        rewriting=false;
        speaking = true;
        requested = false;
        emit('speaking');
        if (!closed && (followUp || dialogue.refreshOnSpeech)) syncInstructions();
      } else if (ready && type === 'input_audio_buffer.speech_stopped') {
        requested = speaking;
        speaking = false;
        emit('thinking');
      } else if (ready && type === 'response.created') {
        response = event.response?.id;
        eligible = requested;
        requested = false;
        pending=eligible && dialogue.refreshOnSpeech && dialogue.checkReply && !followUp
          ? {text:'',size:0,chunks:[]} : null;
        // The replacement has no action rights and reuses the original turn.
        if (!rewriting) emit('reply');
        rewriting=false;
      } else if (type === 'response.done') {
        if (event.response?.status === 'failed') {
          const detail=event.response.status_details?.error;
          return error(detail?.code,detail?.message);
        }
        if (response && response === event.response?.id) {
          response = null;
          if (event.response.status && event.response.status !== 'completed') emit('cancelAction');
          const output = event.response.output;
          const tools = Array.isArray(output) ? output.filter(item => item?.type === 'function_call') : [];
          if (pending) {
            if (!tools.length && event.response.status==='completed' && dialogue.checkReply(pending.text,true)) {
              pending=null;
              rewriting=true;
              return respond(dialogue.rewrite()+'重新回应客人最后一句。换个细节，直接陈述，不调用工具。');
            }
            flush();
          }
          // An offer is a single classification. Never generate a spoken follow-up.
          if (dialogue.singleTurn) {
            const item = eligible && event.response.status === 'completed' && output?.length === 1 && tools[0];
            if (item?.status === 'completed' && typeof item.call_id === 'string' && item.call_id) emit('tool',item);
            if (!closed) emit('done');
            return;
          }
          if (tools.length && event.response.status === 'completed' && eligible) {
            // Use only final arguments. Never run a partial item, a batch, or
            // a model-initiated follow-up. No provider IDs enter room state.
            let outcome;
            const ids = new Set();
            for (const item of tools) {
              if (typeof item.call_id !== 'string' || !item.call_id || seen.has(item.call_id) || ids.has(item.call_id))
                return emit('done');
              ids.add(item.call_id);
            }
            for (const item of tools) {
              seen.add(item.call_id);
              const result = output.length === 1 && item.status === 'completed' && emit('tool',item);
              outcome = result?.status;
              if (closed) return;
              syncInstructions();
              if (closed) return;
              send('conversation.item.create', {item:{type:'function_call_output',call_id:item.call_id,
                output:JSON.stringify(result || {status:'unavailable'})}});
            }
            if (!closed) respond(dialogue.afterTool(outcome));
            return;
          }
          emit('done');
          // A short acknowledgement can finish before a speech_started update
          // arrives. Prime the next topic now, recheck live actions on speech.
          if (!closed && dialogue.refreshOnSpeech) syncInstructions();
        }
      } else if (response && response === event.response_id && typeof delta === 'string') {
        if (type === 'response.audio_transcript.delta') forward('text', delta.slice(0,512));
        if (type === 'response.audio.delta') {
          // 12 KiB Base64 chunks preserve 16-bit sample boundaries.
          for (let i = 0; i < delta.length && !closed; i += 12288) forward('audio', delta.slice(i,i+12288));
        }
      }
    });
    return {
      greet(line) {
        if (!ready || response) return;
        respond(dialogue.greet(line));
      },
      resumeActions(skipped,activity) {
        // Keep the provider's conversation, including prior customer audio.
        // Discard any obsolete reply and disallow tools on this unsolicited turn.
        response = null;
        speaking = requested = eligible = false;
        respond(dialogue.resumeActions(skipped,activity));
      },
      prompt(opening) {
        if (!ready || response) return;
        respond(dialogue.prompt(opening));
      },
      push(audio) { if (ready) send('input_audio_buffer.append', {audio}); },
      close() {
        if (closed) return;
        closed = true;
        pending=null;
        if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
      }
    };
  }
}
