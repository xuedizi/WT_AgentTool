// Zipformer input: 16 kHz mono, 25 ms Povey window every 10 ms,
// 512-point power spectrum and 80 triangular mel filters (20–7600 Hz).
const windowing=Float64Array.from({length:400},(_,i)=>(.5-.5*Math.cos(2*Math.PI*i/399))**.85);
const cos=Float64Array.from({length:256},(_,i)=>Math.cos(i*Math.PI/256));
const sin=Float64Array.from({length:256},(_,i)=>-Math.sin(i*Math.PI/256));
const order=Uint16Array.from({length:512},(_,i)=>{
  let x=0;
  for (let b=0;b<9;b++,i>>=1) x=x*2+(i&1);
  return x;
});
const mel=hz=>Math.log1p(hz/700);
const filters=[];
for (let i=1;i<256;i++) {
  const bin=(mel(i*16000/512)-mel(20))*81/(mel(7600)-mel(20))-1;
  for (const band of [Math.floor(bin),Math.floor(bin)+1])
    if (band>=0 && band<80) filters.push({i,band,weight:1-Math.abs(bin-band)});
}

export function features(samples,count) {
  const result=new Float32Array(count*80);
  const real=new Float64Array(512),imag=new Float64Array(512);
  for (let frame=0;frame<count;frame++) {
    const start=frame*160-120;
    let mean=0;
    for (let i=0;i<400;i++) mean+=samples[start+i] || 0;
    mean/=400;
    real.fill(0);
    imag.fill(0);
    let prev=(samples[start] || 0)-mean;
    for (let i=0;i<400;i++) {
      const x=(samples[start+i] || 0)-mean;
      real[order[i]]=(x-.97*prev)*windowing[i];
      prev=x;
    }
    for (let half=1;half<512;half*=2) {
      for (let j=0;j<512;j+=2*half) for (let i=j;i<j+half;i++) {
        const k=(i-j)*256/half, r=i+half;
        const a=real[r]*cos[k]-imag[r]*sin[k], b=real[r]*sin[k]+imag[r]*cos[k];
        real[r]=real[i]-a;
        imag[r]=imag[i]-b;
        real[i]+=a;
        imag[i]+=b;
      }
    }
    const at=frame*80;
    for (const {i,band,weight} of filters) result[at+band]+=(real[i]**2+imag[i]**2)*weight;
    for (let i=at;i<at+80;i++) result[i]=Math.log(Math.max(1.1920929e-7,result[i]));
  }
  return result;
}

// Only corroborate an already decoded tone. Compare pitch periods over
// the last 200 ms, ignoring unvoiced windows and octave jumps. Never infer
// a word or reject a speaker solely from pitch.
export function fallingTail(samples) {
  if (samples.length<3200) return false;
  const periods=[];
  for (let start=samples.length-3200;start<=samples.length-640;start+=320) {
    let best=0,period=0;
    // 40 ms windows, 76–380 Hz. Prefer the shorter of similar periods.
    for (let lag=42;lag<=210;lag++) {
      let dot=0,norm=0;
      for (let j=start;j<start+640-lag;j+=2) {
        const a=samples[j],b=samples[j+lag];
        dot+=a*b;
        norm+=a*a+b*b;
      }
      const correlation=2*dot/(norm+1e-8);
      if (correlation>best+.04) {best=correlation;period=lag;}
    }
    periods.push(best>.6 ? period : 0);
  }
  function median(at) {
    const voiced=periods.slice(at,at+3).filter(Boolean).sort((a,b)=>a-b);
    return voiced.length>=2 ? voiced[1] : 0;
  }
  const early=median(0),middle=median(3),late=median(6);
  return early>0 && early<middle && middle<late && late>early*1.2 && late<early*1.7;
}
