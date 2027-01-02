import { aiEntries } from '../src/aigirl.js';
import {roleName} from '../src/room-roles.js';

// Use whole utterances with lexical tone. Never wake on a substring.
export const namePhones=new Map([
  ...aiEntries.map(([id,role])=>[role.phones,id]),
  ['ān j iě','hostess'],['l ù n à','luna'],['ài l ì','iris'],
  ['k ě k ě','coco'],['b èi b èi','beibei']
]);
const commands=new Map([
  ['h uí b āo j iān k āi m ài','回包间开麦'],
  ['q uè r èn k āi m ài','确认开麦'],['q ǔ x iāo','取消']
]);
for (const [phones,id] of namePhones) {
  const name=roleName(id);
  for (const prefix of ['', 'q iē d ào ', 'q ī d ào ', 'h ū j iào ', 'b āng w ǒ j iào y í x ià '])
    commands.set(prefix+phones,name);
  for (const [other,otherId] of namePhones) if (otherId!==id) {
    for (const join of [' ',' h é ']) commands.set(phones+join+other,name+'和'+roleName(otherId));
  }
  commands.set('g ōng k āi w èn '+phones,'公开问'+name);
  commands.set('q ǐng '+phones+' g ōng k āi h uí d á','公开问'+name);
}
export function matchPhones(phones) {
  return commands.get(phones.join(' '));
}

// Bound local memory even under continuous music. Once an utterance overflows,
// discard through the next pause rather than matching its last two syllables.
export function nameSegments() {
  const packet=640, limit=68, pause=8;
  const data=new Int16Array((limit+pause+2)*packet);
  const levels=[];
  let frames=0,quiet=0,threshold=160,discard=false,noisy=false;
  function reset() {
    frames=quiet=0;
    threshold=160;
    noisy=discard=false;
    levels.length=0;
    data.fill(0);
  }
  function push(buffer) {
    const pcm=new Int16Array(buffer);
    let power=0;
    for (const v of pcm) power+=v*v;
    const rms=Math.sqrt(power/packet);
    levels.push(rms);
    if (levels.length>50) levels.shift();
    // Music and overlapping talk need not contain any quiet packets. Learn
    // a typical floor even if capture started in the middle of a loud room.
    // Never re-cut a long utterance into a new candidate without a pause.
    if (levels.length>=12 && (!frames || frames>limit || (frames===24 && threshold===160 && !quiet))) {
      const sorted=[...levels].sort((a,b)=>a-b);
      const floor=sorted[Math.floor(sorted.length*.4)];
      if (!frames || frames>limit || (floor<1600 && sorted[5]>160)) {
        threshold=Math.max(160,Math.min(3600,floor*2.5));
        // A changing background is riskier for homophones than a steady hum.
        const quartile=Math.floor(sorted.length/4);
        noisy=threshold>=800 && sorted.at(-quartile)>sorted[quartile]*1.1;
        if (frames) discard=true;
      }
    }
    if (!frames && threshold>160 && levels.slice(-pause).every(v=>v<160)) {
      levels.splice(0,levels.length-pause);
      threshold=160;
      noisy=false;
    }
    if (!frames && rms<threshold) {
      data.copyWithin(0,packet,2*packet);
      data.set(pcm,packet);
      return;
    }
    quiet=rms<threshold?quiet+1:0;
    if (frames<limit+pause) data.set(pcm,(frames+2)*packet);
    frames++;
    if (quiet<pause) return;
    let samples;
    if (!discard && frames-quiet>=4 && frames-quiet<=limit) {
      const end=(frames-quiet+2)*packet;
      const edge=Math.max(220,threshold*1.5);
      const start=data.subarray(0,end).findIndex(v=>Math.abs(v)>edge);
      if (start>=0) {
        samples=new Float32Array(end-start+2*packet);
        for (let i=start;i<end;i++) samples[i-start+2*packet]=data[i]/32768;
      }
    }
    if (discard) levels.splice(0,levels.length-pause);
    frames=quiet=0;
    discard=false;
    data.fill(0);
    return samples;
  }
  return {
    reset,push,
    get noisy(){return noisy;},
    get speaking(){return !discard && frames-quiet>=3 && frames<=limit;}
  };
}
