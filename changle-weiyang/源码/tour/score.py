"""A 14-bar instrumental cue at 80 bpm, in D. Only NumPy is required."""
import numpy as np
from pathlib import Path
import wave
base=Path(__file__).resolve().parents[3]/'work'/'changle-film'
base.mkdir(parents=True,exist_ok=True)
sr=48000
T=42
N=sr*T
bpm=80
B=60/bpm
rnd=np.random.default_rng(102)
pi=np.pi
out=np.zeros((2,N))
def time(d):
    return np.arange(int(d*sr))/sr
def freq(midi):
    return 440*2**((midi-69)/12)
def fade(t,a,b):
    u=np.clip((t-a)/(b-a),0,1)
    return u*u*(3-2*u)
def mix(start,wav,pan=0):
    k=round(start*sr)
    n=min(len(wav),N-k)
    if n<=0:return
    out[0,k:k+n]+=np.sqrt((1-pan)/2)*wav[:n]
    out[1,k:k+n]+=np.sqrt((1+pan)/2)*wav[:n]
def string(start,note,gain=.13,pan=0,bend=0):
    f=freq(note)
    t=time(4.7)
    phase=2*pi*f*(t+.00022*(1-np.exp(-t/.029))+bend*.011*np.exp(-t/.085))
    body=np.zeros_like(t)
    for k,amp in enumerate([1,.53,.245,.13,.041,.063,.032,.01],1):
        decay=(1.19+.42*k)*(f/480)**.36
        ph=phase*k*(1+.000077*k*k)
        body+=amp*np.exp(-decay*t)*(.64*np.sin(ph)+.36*np.sin(ph*1.0013))
    body+=.023*rnd.normal(0,1,len(t))*np.exp(-t*195)
    mix(start,gain*body*(1-np.exp(-t*385))*fade(t,4.7,4.4),pan)
def pad(start,notes,gain):
    t=time(5.65)
    for i,note in enumerate(notes):
        f=freq(note)
        for side in [-1,1]:
            phase=2*pi*(t*(f+side*f*.0014)+.035*np.sin(2*pi*t*.42))
            ph=rnd.uniform(0,pi*2)
            lift=.81+.19*np.sin(2*pi*t*.28+i+ph)
            wavelet=np.sin(phase+ph)+.26*np.sin(phase*2+ph)+.091*np.sin(phase*3+ph)
            mix(start, gain*wavelet*fade(t,0,.92)*fade(t,5.65,2.37)*lift,.66*side)
def flute(start,note,dur,amp,slide):
    f=freq(note)
    t=time(dur)
    phase=2*pi*f*np.cumsum(1-.022*slide*np.exp(-t/.049)+(.0035*np.sin(t*2*pi*4.9))*fade(t,.13,.55))/sr
    envelope=fade(t,0,.122)*fade(t,dur,dur-.23)
    wind=rnd.normal(0,1,len(t))
    wind=np.convolve(wind,np.hanning(32)/12,'same')
    tone=np.sin(phase)+.19*np.sin(2*phase+.3)+.12*np.sin(3*phase)+.043*np.sin(4*phase)
    body=tone*(1+.073*np.sin(t*2*pi*4.9))+.19*wind
    mix(start,body*amp*envelope,.075)
def bell(start,midi,amp):
    t=time(6.7)
    tone=sum(w*np.sin(2*pi*freq(midi)*k*t)*np.exp(-(.7+.13*k)*t) for k,w in [(1,1),(2.009,.23),(2.713,.079),(4.134,.056)])
    mix(start,amp*fade(t,0,.012)*tone*fade(t,6.7,5.72),.28)
def pulse(start,amp):
    t=time(1.38)
    ph=2*pi*(57*t+1.34*(1-np.exp(-40*t)))
    body=(np.sin(ph)+.27*np.sin(1.47*ph)+.13*np.sin(1.99*ph))*np.exp(-t*5.7)
    mix(start,amp*fade(t,0,.008)*body)
# Long, overlapping strings under the picked motif
chords=[
 [38,45,54,57,64],[35,42,50,57,62],[31,43,50,59,66],[33,45,52,59,62],
 [35,47,54,57,62],[30,42,49,57,64],[31,43,50,59,66],[33,45,52,59,62],
 [35,47,54,62,66],[31,43,50,57,62],[40,47,55,59,62],[33,45,52,57,62],
 [38,45,54,57,64],[38,50,54,57,62]]
for i,chord in enumerate(chords):
    start=i*3
    pad(start,chord,.035 if i<6 else .042)
    if i not in [0,13]:
        string(start+.035,chord[0]+12,.115,-.16)
        pulse(start,.098 if i<6 else .155)
    if i in [4,5,6,7,8,9,10,11]:
        pulse(start+1.5,.058)
        string(start+1.51,chord[1]+12,.074,-.45)
    if 2<=i<=11:
        seq=[1,2,3,4,3,2] if i%2==0 else [2,1,3,2,4,3]
        for j,tick in enumerate([.47,1,1.48,2.52,3,3.5]):
            string(start+tick*B+rnd.uniform(-.015,.015),chord[seq[j]],rnd.uniform(.036,.072),-.33)
bell(.39,81,.091)
bell(6.05,78,.061)
bell(18.08,83,.079)
bell(30.06,78,.062)
bell(36.03,81,.069)
# Pentatonic plucked lead, with short slides and grace notes.
for bar,notes in enumerate([
 [(0.53,62),(.93,69),(1.47,74),(2.91,76),(3.5,78)],
 [(0,81),(1.52,78),(2.46,76),(2.75,74)],
 [(0,71),(.9,74),(1.41,76),(1.54,78),(3.24,74)],
 [(0,69),(1,71),(1.5,69),(2,64),(3.49,66)],
 [(0,69),(1.38,71),(2.5,66)],[(0,64),(2.5,61),(3,64)],
 [(0,67),(.53,71),(.95,74),(1.35,78),(2.65,81),(3.05,83)],
 [(0,81),(1.12,78),(1.49,76),(2.48,74),(3.52,69)],
 [(0,71),(1.48,69),(2.54,66)],[(0,62),(1.5,67),(3,71)],
 [(0,76),(.53,74),(1.31,71),(2.05,69),(3,66)],
 [(0,64),(1,66),(1.54,69),(2.5,71),(3,74),(3.51,76)],
 [(0,78),(1.47,76),(2,74),(3.45,69)],
 [(0,62),(.08,69),(.15,74)]
]):
    for j,(tick,note) in enumerate(notes):
        string(bar*3+tick*B+.025,note,.138 if bar not in [4,5,8,9] else .083,.19,.33 if j%3==1 else 0)
for beat,midi,duration in [(16,74,1.41),(17.35,76,.84),(18.13,78,1.62),(19.7,76,1.43),(21,73,1.02),(21.94,69,1.69),
                           (32,78,1.06),(33,81,.55),(33.49,83,1.85),(35.29,81,1.15),(36.35,78,1.57),(37.86,74,1.76),
                           (47.9,69,1.62),(49.42,66,1.44),(50.77,62,2.7)]:
    flute(beat*B,midi,duration*B,.086,1 if duration>1 else .35)
# Stereo room response and soft cross echoes
dry=out.copy()
for delay,level in [(.064,.095),(.102,.065),(.376,.131),(.565,.069),(.75,.063)]:
    idx=round(delay*sr)
    out[:,idx:]+=dry[::-1,:-idx]*level
for side in (0,1):
    t=time(3.7)
    impulse=rnd.normal(0,1,len(t))*np.exp(-t*1.83)*fade(t,.025,.13)
    impulse=np.convolve(impulse,np.hanning(10)/4.5,'same')
    impulse/=np.sum(impulse**2)**.5
    size=1<<(N+len(impulse)-1).bit_length()
    wet=np.fft.irfft(np.fft.rfft(impulse,size)*np.fft.rfft(dry[side]+dry[1-side]*.24,size),size)
    out[side,:]+=.157*wet[:N]
out=np.tanh(2.9*out)*fade(time(T),0,.37)*fade(time(T),41.98,39.66)
out*=.81/abs(out).max()
with wave.open(str(base/'score.wav'),'wb') as fp:
    fp.setparams((2,2,sr,0,'NONE','NONE'))
    fp.writeframes((out.T*32767).astype('<i2').tobytes())
