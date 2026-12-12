import os,json,subprocess,numpy as np
from pathlib import Path
from mlx_audio.tts.utils import load_model
import mlx.core as mx
root=Path.home()/'.cache/ktv-voice'
model=load_model(str(root/'Qwen3-TTS-12Hz-1.7B-Base-4bit'))
jobs=json.loads(subprocess.check_output(['node','--input-type=module','-e',"""import {introductions,hostessLines} from './src/lounge-program.js';console.log(JSON.stringify({'intro-beibei':introductions.beibei.text,...Object.fromEntries(Object.entries(hostessLines).filter(([k])=>k.startsWith('hostess-beibei-')))}))"""]))
chars='零一二三四五六七八九'
for count in range(92,99):
 for n in range(1,7):jobs[f'bid-{count}-{n}']='九十'+chars[count-90]+'个'+chars[n]+'。'
folder=Path('assets/voices/iris')
def batch(names,maxlen):
 keys=[n for n in names if not (folder/(n+'.mp3')).exists()]
 if not keys:return
 print('batch',keys,flush=True)
 for result in model.batch_generate([jobs[k] for k in keys],ref_audio='voice-temp/艾莉.wav',ref_text='刚才叫骰叫得挺稳呀，怎么一看我就改口了？',lang_code='chinese',temperature=.48,max_tokens=maxlen,top_k=16):
    key=keys[result.sequence_idx]
    a=np.asarray(result.audio).reshape(-1).astype('<f4')
    print(key,len(a)/result.sample_rate,flush=True)
    subprocess.run(['ffmpeg','-y','-loglevel','error','-f','f32le','-ar',str(result.sample_rate),'-ac','1','-i','pipe:0','-af','loudnorm=I=-18:TP=-2:LRA=7','-ar','24000','-b:a','64k',str(folder/(key+'.mp3'))],input=a.tobytes(),check=True)
mx.random.seed(1201)
batch(['intro-beibei'],168)
for group,size,tokens in [('hostess',8,86),('bid',12,42)]:
 keys=[k for k in jobs if k.startswith(group)]
 for i in range(0,len(keys),size):batch(keys[i:i+size],tokens)
