import {readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

async function checkDirectory(folder) {
  for (const file of await readdir(folder, {withFileTypes:true})) {
    const path = join(folder, file.name);
    if (file.name === 'node_modules') continue;
    if (file.isDirectory()) await checkDirectory(path);
    else if (file.isFile() && /\.(js|mjs)$/.test(file.name)) {
      execFileSync(process.execPath, ['--check', path], {stdio:'inherit'});
    }
  }
}

for (const folder of ['src','v2','server','scripts','tests','experiments/livekit']) await checkDirectory(folder);
console.log('All JavaScript modules passed syntax checks.');
