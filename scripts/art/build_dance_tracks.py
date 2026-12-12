"""Render original 12-bar KTV cues. Requires NumPy, Node.js and ffmpeg."""
from pathlib import Path
import json
import subprocess

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
RATE = 44100
TAU = 2 * np.pi


def hz(midi):
    return 440 * 2 ** ((midi - 69) / 12)


class Cue:
    def __init__(self, track, seed):
        self.beat = 60 / track['bpm']
        self.mix = np.zeros((round(track['durationMs'] * RATE / 1000), 2))
        self.rng = np.random.default_rng(seed)

    def add(self, beat, sound, pan=0):
        start = round(beat * self.beat * RATE)
        if start >= len(self.mix):
            return
        chunk = sound[:len(self.mix) - start]
        gains = np.sqrt([(1 - pan) / 2, (1 + pan) / 2])
        self.mix[start:start + len(chunk)] += chunk[:, None] * gains

    def note(self, beat, note, length, level, voice, pan=0):
        t = np.arange(round(length * self.beat * RATE)) / RATE
        phase = TAU * hz(note) * t
        if voice == 'sub':
            wave = np.sin(phase + 0.6 * np.exp(-20*t) * np.sin(2*phase))
            wave += 0.23*np.sin(2*phase) + 0.14*np.sin(3*phase)
            decay = 2
        elif voice == 'bell':
            wave = np.sin(phase + 1.6*np.exp(-9*t)*np.sin(2*phase))
            wave += 0.18*np.sin(phase*3.002)
            decay = 7
        elif voice == 'pluck':
            wave = sum(np.sin(k*phase)*np.exp(-k*5*t)/k for k in range(1, 10))
            decay = 3
        else:  # Soft detuned saw pad with a brief attack.
            wave = sum((np.sin(k*phase) + np.sin(k*phase*1.002))/k for k in range(1, 6))/2
            decay = 1
        attack = 0.042 if voice == 'pad' else 0.005
        envelope = np.minimum(1, t/attack)*np.minimum(1, (t[-1]-t)/0.025)*np.exp(-decay*t)
        self.add(beat, level*envelope*wave, pan)

    def drum(self, beat, kind, level, pan=0):
        length = {'kick':0.33, 'snare':0.19, 'hat':0.08, 'openhat':0.20}[kind]
        t = np.arange(round(length * RATE)) / RATE
        noise = self.rng.uniform(-1, 1, len(t))
        if kind == 'kick':
            wave = np.sin(TAU*(47*t + 3*(1-np.exp(-32*t))))*np.exp(-12*t)
            wave += 0.09*noise*np.exp(-190*t)
        elif kind == 'snare':
            wave = (noise*0.7 + 0.35*np.sin(TAU*176*t)*np.exp(-16*t))*np.exp(-21*t)
            wave *= 1+0.4*np.cos(TAU*74*t)*np.exp(-30*t)
        else:
            wave = np.diff(noise, prepend=0)*np.exp((-49 if kind=='hat' else -21)*t)
        fade = np.minimum(1,t/0.001)*np.minimum(1,(t[-1]-t)/0.012)
        self.add(beat, wave*level*fade, pan)

    def render(self, track):
        # Quiet stereo reflections leave space for dialogue above the rhythm.
        delay = round(self.beat * 0.75 * RATE)
        self.mix[delay:] += 0.075*self.mix[:-delay, ::-1].copy()
        rendered = np.tanh(self.mix*1.45)
        rendered *= 0.83 / np.max(np.abs(rendered))
        fade = round(RATE * 0.12)
        rendered[-fade:] *= np.linspace(1,0,fade)[:, None]
        dest = ROOT/'assets'/'music'/f"{track['trackId']}.mp3"
        dest.parent.mkdir(exist_ok=True)
        subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','f32le',
                        '-ar',str(RATE),'-ac','2','-i','pipe:0','-codec:a','libmp3lame',
                        '-b:a','160k','-metadata','title='+track['title'],
                        '-metadata','artist=KTV project',str(dest)],
                       input=rendered.astype('<f4').tobytes(),check=True)


def afterglow(c, bar):
    root = [57,53,60,55][bar % 4]
    chord = [0,3,7,10] if bar%4==0 else [0,4,7,11]
    start = 4*bar
    for beat in range(4):
        c.drum(start+beat,'kick',0.86)
        c.drum(start+beat+0.5,'openhat',0.12,0.35)
        if beat%2: c.drum(start+beat,'snare',0.49,-0.12)
        c.note(start+beat+0.5,root-12,0.47,0.35,'sub')
    for i,interval in enumerate(chord):
        c.note(start,root+interval,3.85,0.067,'pad',(i-1.5)*0.4)
    for i in range(8):
        tone=chord[[0,2,1,3,2,1,3,2][i]]
        c.note(start+i/2,root+tone+12+(12 if bar%4==3 and i==7 else 0),
               0.48,0.18,'bell',(-1)**i*0.22)


def lowlight(c, bar):
    root = [38,38,41,36][bar%4]
    start = 4*bar
    for beat in [0,1.75,2.75,3.5]:
        c.drum(start+beat,'kick',0.89)
    c.drum(start+2,'snare',0.78,-0.08)
    for i in range(8):
        c.drum(start+i/2,'hat',0.13 if i%2 else 0.18,0.5)
    if bar%2: 
        for i in range(3): c.drum(start+3.5+i/6,'hat',0.14,-0.32)
    for offset,tone,length in [(0,0,1.45),(1.75,0,0.55),(2.75,7,0.48),(3.5,12,0.42)]:
        c.note(start+offset,root+tone,length,0.66,'sub')
    for beat,interval in [(0.75,7),(2.5,3),(3.25,5)]:
        c.note(start+beat,root+24+interval,0.68,0.22,'bell',-0.26)
    if bar%4==3:
        c.note(start+3,root+17,0.9,0.18,'pad',0.3)


def sidewalk(c, bar):
    root = [43,48,43,50][bar%4]
    start=4*bar
    for beat in [0,1.5,2.25,3.75]: c.drum(start+beat,'kick',0.76)
    for beat in [1,3]: c.drum(start+beat,'snare',0.63,-0.1)
    for i in range(8): c.drum(start+i/2,'hat',0.14 if i%2 else 0.18,0.42)
    for beat,tone in [(0,0),(0.75,12),(1.5,7),(2.25,0),(2.75,10),(3.5,7)]:
        c.note(start+beat,root+tone,0.38,0.46,'pluck')
    for beat in [0.5,1.25,2.5,3.25]:
        for tone in [10,16,19]:
            c.note(start+beat,root+tone,0.19,0.16,'pluck',-0.4)
    for i,tone in enumerate(([12,14,17,16] if bar%2==0 else [19,17,14,12])):
        c.note(start+0.25+i*0.75,root+tone+12,0.28,0.16,'bell',0.26)


def moonrise(c, bar):
    root = [50, 53, 48, 55][bar % 4]
    third = 3 if bar % 4 in (0, 3) else 4
    start = bar * 4
    for beat in range(4):
        c.drum(start+beat, 'kick', 0.72)
        c.drum(start+beat+0.52, 'openhat', 0.105, 0.34)
        if beat % 2:
            c.drum(start+beat, 'snare', 0.5, -0.16)
        c.note(start+beat+0.48, root-12+(7 if beat==3 else 0), 0.45, 0.39, 'sub')
    for i, tone in enumerate([0, third, 7, 14]):
        c.note(start, root+tone, 3.85, 0.085, 'pad', (i-1.5)*0.36)
        c.note(start+i+0.75, root+tone+12, 0.23, 0.16, 'pluck', -0.28)
    melody = [12, 14, 12+third, 19, 14] if bar % 2 == 0 else [19, 17, 12+third, 14, 12]
    for beat, tone in zip([0, 0.75, 1.5, 2.5, 3], melody):
        c.note(start+beat, root+tone, 0.6, 0.22, 'bell', 0.26)


def main():
    manifest = subprocess.check_output(['node','--input-type=module','-e',
        "import {tracks} from './src/lounge-program.js'; console.log(JSON.stringify(tracks));"],
        cwd=ROOT, text=True)
    arrangements = {'afterglow':afterglow,'lowlight':lowlight,'sidewalk':sidewalk,'moonrise':moonrise}
    for i,track in enumerate(json.loads(manifest)):
        cue=Cue(track, 6701+i)
        for bar in range(12):
            arrangements[track['trackId']](cue,bar)
        cue.render(track)


if __name__=='__main__':
    main()
