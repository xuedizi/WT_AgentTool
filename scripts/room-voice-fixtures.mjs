// Synthetic, local-only microphone fixtures. Do not use a real input device or
// distribute voice files. Only the opt-in live test sends prompts to the model.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export function speech(text,rate=178,voice='Tingting') {
  const dir=mkdtempSync(join(tmpdir(),'ktv-speech-'));
  try {
    const path=join(dir,'input.wav');
    execFileSync('/usr/bin/say',['-v',voice,'-r',String(rate),'-o',path,
      '--file-format=WAVE','--data-format=LEI16@16000',text]);
    const file=readFileSync(path);
    for(let at=12;at+8<=file.length;) {
      const size=file.readUInt32LE(at+4);
      if(file.toString('ascii',at,at+4)==='data' && size>0 && size%2===0 && at+8+size<=file.length)
        return file.subarray(at+8,at+8+size);
      at+=8+size+(size%2);
    }
    throw Error('Expected mono PCM16 WAV');
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
