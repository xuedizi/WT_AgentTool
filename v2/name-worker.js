// No microphone access here. Only finite utterances from the authorised input.
// Keep decoder output inside this worker; only a whitelisted command can leave.
import {nameAssetPath} from '../src/name-assets.js';
import {features,fallingTail} from './name-features.js';
import {namePhones,matchPhones} from './name-spotter.js';

const asset=file=>new URL(nameAssetPath(file),import.meta.url).href;
async function download(file) {
  const response=await fetch(asset(file));
  if (!response.ok) throw Error('Missing name asset');
  return response;
}
async function runtime() {
  const ort=await import(asset('ort.wasm.min.mjs'));
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths={wasm:asset('ort-wasm-simd-threaded.wasm'),mjs:asset('ort-wasm-simd-threaded.mjs')};
  ort.env.logLevel='error';
  return ort;
}
// For a short uncertain utterance, align each complete name to all frames.
// Each state can emit its next phone or stay blank. Score the trailing blanks
// too, so a name at the beginning of a longer request cannot win by itself.
async function nameScorer(ort,tokens,context,joiner) {
  const paths=[];
  for (const phrase of namePhones.keys()) {
    const ids=phrase.split(' ').map(phone=>tokens.indexOf(phone));
    const sequence=[0,0,...ids];
    const states=[];
    for (let i=2;i<=sequence.length;i++)
      states.push((await context(sequence[i-2],sequence[i-1])).data);
    paths.push({phrase,ids,states});
  }
  return async (frames,ending)=>{
    const count=frames.length;
    const width=paths.reduce((n,p)=>n+p.states.length,0);
    const rows=count*width;
    const enc=new Float32Array(rows*320),dec=new Float32Array(rows*320);
    let row=0;
    for (const frame of frames) {
      for (const path of paths) for (const state of path.states) {
        enc.set(frame,row*320);
        dec.set(state,row*320);
        row++;
      }
    }
    const tensor=data=>new ort.Tensor('float32',data,[rows,320]);
    const {logit}=await joiner.run({encoder_out:tensor(enc),decoder_out:tensor(dec)});
    const size=logit.dims[1];
    let offset=0,winner;
    for (const {phrase,ids,states} of paths) {
      const best=new Float64Array(states.length).fill(-Infinity);
      best[0]=0;
      for (let t=0;t<count;t++) for (let j=ids.length;j>=0;j--) {
        const start=(t*width+offset+j)*size;
        const logits=logit.data.subarray(start,start+size);
        const max=Math.max(...logits);
        let sum=0;
        for (const x of logits) sum+=Math.exp(x-max);
        const norm=max+Math.log(sum);
        const phone=j<ids.length ? logits[ids[j]]-norm : -Infinity;
        if (phone>Math.log(j===ids.length-1 ? .32 : .055))
          best[j+1]=Math.max(best[j+1],best[j]+phone);
        best[j]+=logits[0]-norm;
      }
      offset+=states.length;
      // Do not turn a clearly different final (including its tone) into a name.
      if (ending && tokens[ids.at(-1)]!==ending) continue;
      if (!(best[ids.length]>=-7.5)) continue;
      if (winner) return;
      winner=phrase;
    }
    return winner && matchPhones(winner.split(' '));
  };
}

async function load() {
  // Fetch the three networks alongside WASM initialization. The runtime
  // accepts byte arrays, so it never needs to fetch these URLs a second time.
  const ready=runtime();
  async function model(name) {
    const [ort,bytes]=await Promise.all([ready,download('kws-'+name+'.onnx').then(r=>r.arrayBuffer())]);
    return ort.InferenceSession.create(new Uint8Array(bytes),{executionProviders:['wasm']});
  }
  const [ort,encoder,decoder,joiner,text]=await Promise.all([
    ready,model('encoder'),model('decoder'),model('joiner'),
    download('kws-tokens.txt').then(r=>r.text())
  ]);
  const tokens=text.trim().split('\n').map(line=>line.split(' ')[0]);
  const zeros={};
  for (const {name,shape,type} of encoder.inputMetadata.slice(1)) {
    const dims=shape.map(n=>n==='N'?1:n);
    const ArrayType=type==='int64'?BigInt64Array:Float32Array;
    zeros[name]=new ort.Tensor(type,new ArrayType(dims.reduce((a,b)=>a*b)),dims);
  }
  const context=(a,b)=>decoder.run({y:new ort.Tensor('int64',BigInt64Array.of(BigInt(a),BigInt(b)),[1,2])})
    .then(out=>out.decoder_out);
  const initial=await context(0,0);
  const scoreNames=await nameScorer(ort,tokens,context,joiner);
  async function decode(samples,recheck=false) {
    // Reset all recurrent state at the utterance boundary. Each step consumes
    // 32 frames and reads another 13 as lookahead. Flush with trailing silence.
    const steps=Math.ceil((samples.length/160+32)/32);
    const bank=features(samples,steps*32+13);
    const phones=[],frames=[];
    let states=zeros,last=0,history=initial,score=0,ending,confidence=0;
    for (let i=0;i<steps;i++) {
      const x=new ort.Tensor('float32',bank.subarray(i*2560,i*2560+45*80),[1,45,80]);
      const out=await encoder.run({x,...states});
      states={};
      for (const key of Object.keys(zeros)) states[key]=out['new_'+key];
      const data=out.encoder_out.data;
      for (let j=0;j<data.length;j+=320) {
        const frame=new ort.Tensor('float32',data.subarray(j,j+320),[1,320]);
        if (recheck) frames.push(frame.data);
        const logits=(await joiner.run({encoder_out:frame,decoder_out:history})).logit.data;
        let id=0;
        for (let k=1;k<logits.length;k++) if (logits[k]>logits[id]) id=k;
        if (!id) continue;
        if (id<3 || phones.length>=16) return;
        let sum=0;
        for (const v of logits) sum+=Math.exp(v-logits[id]);
        score-=Math.log(sum);
        confidence=1/sum;
        ending=sum<=2 ? tokens[id] : undefined;
        phones.push(tokens[id]);
        history=await context(last,id);
        last=id;
      }
    }
    const result=phones.length && Math.exp(score/phones.length)>=.6 && matchPhones(phones);
    const phrase=phones.join(' ');
    if (result) return {command:result,phrase,confidence};
    const command=recheck && phones.length<=4 ? await scoreNames(frames,ending) : undefined;
    return {command,phrase,confidence,aligned:true};
  }

  function recheck(samples,extra) {
    const padded=new Float32Array(samples.length+extra);
    for (let i=0;i<samples.length;i++) padded[i+extra]=samples[i]*3;
    return decode(padded,true);
  }
  return async (samples,noisy)=>{
    const first=await decode(samples);
    if (!first) return;
    const {phrase}=first;
    if (first.command && !namePhones.has(phrase)) return {command:first.command,explicit:true};
    // A change of left context must not undo a clear competing tone or
    // turn a longer request into a single name.
    if (/^(ān j ié|àn j iě|b [ēè]i b ēi|l ù n [ǎe])$/.test(phrase)) return;
    const short=samples.length<=18400;
    let hit=first;
    if (!hit.command && short) hit=await recheck(samples,5120);
    if (hit?.command && hit.phrase.split(' ').length>4)
      return {command:hit.command,explicit:true};
    if (phrase.split(' ').length>4) return;
    // A weak initial vowel can move across the encoder's chunk boundary.
    // Shift by less than a syllable and still require the full ān j iě path.
    if (short && /^(è )?j iě$/.test(phrase)) {
      if (/^(d àn|n án) /.test(hit?.phrase)) return;
      for (const offset of [480,960]) {
        const next=await recheck(samples,5120+offset);
        if (next?.command==='安姐' && /^(ān |è )?j i[ěé]$/.test(next.phrase))
          return {command:'安姐',uncertain:noisy && next.aligned};
      }
      return;
    }
    // One more 80 ms shift for a masked short call. Weak recoveries
    // cannot route on their own when the final syllable is ambiguous.
    if (!hit?.command && noisy && samples.length<=14400) {
      const alternate=await recheck(samples,6400);
      if (alternate?.command && (alternate.aligned || namePhones.has(alternate.phrase)) &&
          !/j ié$/.test(phrase)) {
        const direct=alternate.command==='可可' && /k ě$/.test(phrase);
        return {command:alternate.command,uncertain:!direct};
      }
    }
    if (!hit?.command) return;
    const {command,aligned}=hit;
    let confidence=hit.confidence;
    // Let the second decode resolve a marginal tone without asking the
    // caller to repeat. Only an exact match, never forced alignment, votes.
    if (!noisy && short && hit===first && confidence<.6 && command!=='艾莉' && command!=='可可') {
      const second=await recheck(samples,5120);
      if (second?.command===command && !second.aligned)
        confidence=command==='露娜' ? (confidence+second.confidence)/2 : Math.max(confidence,second.confidence);
    }
    if (aligned && command==='安姐' && !/^ān j /.test(hit.phrase)) return;
    // A drop in music during the final syllable can yield a confident but
    // unstable iě for ié. Require agreement across contexts in a loud room.
    if (noisy && short && command==='安姐' && hit===first) {
      const second=await recheck(samples,5120);
      const agreed=second?.command===command && !second.aligned;
      const clear=agreed && confidence>=.65 && second.confidence>=.6;
      return {command,uncertain:!clear && !(agreed && fallingTail(samples))};
    }
    // Low final-tone confidence is especially risky for nà/nǎ and bèi/bēi.
    // In heavy background sound, guard bare homophones and weak hostess hits.
    const uncertain=(command==='露娜' && (aligned || confidence<.55)) ||
      (command==='贝贝' && (aligned || confidence<.5 || (noisy && hit!==first))) ||
      (command==='艾莉' && noisy) ||
      (command==='安姐' && (aligned || confidence<(noisy ? .65 : .6)));
    return {command,uncertain};
  };
}

try {
  const detect=await load();
  self.onmessage=async ({data:{id,samples,noisy}})=>{
    try { self.postMessage({id,...await detect(samples,noisy)}); }
    catch { self.postMessage({error:true}); }
  };
  self.postMessage({ready:true});
} catch { self.postMessage({error:true}); }
