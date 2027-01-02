// In-memory regression inputs. These tracks come from the room's own library.
// Mix before the real packet splitter, including the lead-in and the release.
import {execFileSync} from 'node:child_process';

function pcm(bytes) {
  return new Int16Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/2);
}
function rms(samples) {
  let total=0;
  for (const v of samples) total+=v*v;
  return Math.sqrt(total/samples.length);
}

export function backgroundOnly(bed) {
  const gain=900/rms(bed);
  return Buffer.from(Int16Array.from(bed,v=>Math.max(-32768,Math.min(32767,Math.round(v*gain)))).buffer);
}

export function roomScenes(speech) {
  function music(track) {
    return pcm(execFileSync('ffmpeg',['-nostdin','-v','error','-ss','40','-t','12','-i',
      'assets/music/background/'+track+'.mp3','-ac','1','-ar','16000','-f','s16le','pipe:1']));
  }
  const first=music('destroyer'),second=music('bloom');
  const a=pcm(speech('你看这边还有好几个空位我们坐下来慢慢聊吧','Tingting'));
  const b=pcm(speech('今天大家想唱什么歌我去看看有没有人点过了','Meijia'));
  const talk=Float32Array.from(first,(_,i)=>a[i%a.length]+b[(i+7360)%b.length]);
  const rmsMusic=rms(second),rmsTalk=rms(talk);
  const both=Float32Array.from(second,(v,i)=>v/rmsMusic+talk[i]/rmsTalk);
  return [
    ['music',first,12],['music attenuated after 200ms',first,12,true],
    ['conversation',talk,12],['music+conversation',both,12],
    ['music+conversation',both,6]
  ];
}

export function mixRoom(bytes,bed,db,index,attenuate=false) {
  const raw=pcm(bytes);
  const begin=raw.findIndex(x=>Math.abs(x)>220);
  const end=raw.findLastIndex(x=>Math.abs(x)>220)+1;
  if (begin<0) throw Error('Silent speech fixture');
  const voice=raw.subarray(begin,end);
  const lead=32000,offset=index*5393%bed.length;
  const mix=Float32Array.from({length:lead+voice.length+24000},(_,i)=>bed[(offset+i)%bed.length]);
  const level=2400/rms(voice);
  const noise=2400*10**(-db/20)/rms(mix.subarray(lead,lead+voice.length));
  // Simulate an external mic hearing our own player after one UI tick.
  // Never apply this gain to conversation or the unattenuated stress tests.
  if (attenuate) for (let i=lead+3200;i<mix.length;i++) mix[i]*=.25;
  const output=Int16Array.from(mix,(v,i)=>Math.max(-32768,Math.min(32767,
    Math.round(v*noise+(voice[i-lead]||0)*level))));
  return Buffer.from(output.buffer);
}
