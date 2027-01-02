// Local, speaker-dependent keyword matching. Only spectral features survive a
// 40 ms worklet packet. There is no network, storage or speech service here.
const bins = Array.from({length:110},(_,i)=>{
  const hz = (i+2)*50;
  return {k:2*Math.cos(2*Math.PI*hz/16000), band:Math.floor(10*Math.log(1+hz/600))};
});
const windowing = Float32Array.from({length:320},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/319));

function feature(samples) {
  const frame = new Float32Array(320);
  const bands = new Float32Array(24);
  for (let i=1; i<320; i++) frame[i] = (samples[i]-.96*samples[i-1])*windowing[i];
  // Goertzel powers pooled in logarithmically spaced frequency bands.
  for (const {k,band} of bins) {
    let a=0, b=0;
    for (let i=0; i<320; i++) {
      const next = frame[i]+k*a-b;
      b=a;
      a=next;
    }
    bands[band] += a*a+b*b-k*a*b;
  }
  const floor = Math.max(1,Math.max(...bands)/1000);
  let mean=0;
  for (let i=0; i<bands.length; i++) mean += bands[i] = Math.log(bands[i]+floor);
  for (let i=0; i<bands.length; i++) bands[i] -= mean/bands.length;
  const norm = Math.hypot(...bands) || 1;
  for (let i=0; i<bands.length; i++) bands[i] /= norm;
  return bands;
}

function difference(a,b) {
  let dot=0;
  for (let i=0; i<a.length; i++) dot += a[i]*b[i];
  return 1-dot;
}

// Bounded dynamic time warping tolerates changes in speaking speed.
function distance(a,b) {
  const n=a.length, m=b.length;
  if (Math.min(n,m)<.58*Math.max(n,m)) return Infinity;
  let prev=new Float32Array(m+1).fill(Infinity);
  prev[0]=0;
  for (let i=1; i<=n; i++) {
    const row=new Float32Array(m+1).fill(Infinity);
    for (let j=1; j<=m; j++) {
      if (Math.abs(i/n-j/m)>.24) continue;
      row[j] = difference(a[i-1],b[j-1])+Math.min(prev[j-1],.035+row[j-1],.035+prev[j]);
    }
    prev=row;
  }
  return prev[m]/Math.max(n,m);
}

export function createWakeWord() {
  let phrase=[], quiet=0, overflow=false, samples=[], limit;
  const levels=[];
  let threshold=180;
  function finish() {
    const word=phrase.slice(0,phrase.length-quiet);
    const valid=!overflow && word.length>=12 && word.length<=70;
    phrase=[];
    quiet=0;
    overflow=false;
    if (!valid) return;
    // Reject near-constant hum and test tones.
    if (!word.some(frame=>difference(frame,word[0])>.34)) return;
    if (!samples.length) {
      samples.push(word);
      return 'again';
    }
    const d=distance(word,samples[0]);
    if (samples.length===1) {
      if (d>.20) {
        samples=[];
        return 'retry';
      }
      samples.push(word);
      limit=Math.min(.21,Math.max(.125,d*1.35));
      return 'armed';
    }
    if ((d+distance(word,samples[1]))/2<limit) return 'wake';
  }
  return {
    push(packet) {
      const pcm=new Int16Array(packet);
      for (let i=0; i<640; i+=320) {
        const part=pcm.subarray(i,i+320);
        let energy=0;
        for (const v of part) energy+=v*v;
        const rms=Math.sqrt(energy/320);
        // The lowest fifth of the last two seconds tracks steady room noise.
        // The first 200 ms after a reset may already contain the name.
        // Keep the threshold fixed until the utterance ends or runs too long.
        levels.push(rms);
        if (levels.length>100) levels.shift();
        if ((!phrase.length || overflow) && levels.length>=10) {
          const floor=[...levels].sort((a,b)=>a-b)[Math.floor(levels.length*.2)];
          threshold=Math.max(180,Math.min(1400,floor*2.2));
        }
        const voiced=rms>threshold;
        if (!phrase.length && !voiced) continue;
        quiet=voiced ? 0 : quiet+1;
        if (phrase.length<85) phrase.push(voiced ? feature(part) : new Float32Array(24));
        else overflow=true;
        if (quiet>=14) return finish();
      }
    },
    clear() {
      samples=[];
      this.reset();
    },
    reset() {
      levels.length=0;
      threshold=180;
      phrase=[];
      quiet=0;
      overflow=false;
    }
  };
}
