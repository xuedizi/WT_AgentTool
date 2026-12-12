import {mkdir,writeFile,rename} from 'node:fs/promises';
import {ENGINE_VERSION} from '../src/engine-loader.js';
await mkdir('vendor',{recursive:true});
for(const [file,url]of [
 [`babylon-${ENGINE_VERSION}.js`,`https://cdn.jsdelivr.net/npm/babylonjs@${ENGINE_VERSION}/babylon.js`],
 [`babylon-loaders-${ENGINE_VERSION}.js`,`https://cdn.jsdelivr.net/npm/babylonjs-loaders@${ENGINE_VERSION}/babylonjs.loaders.min.js`],
 ['BABYLON-LICENSE.txt',`https://cdn.jsdelivr.net/npm/babylonjs@${ENGINE_VERSION}/license.md`]
]){
 const response=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw new Error(`${file}: HTTP ${response.status}`);
 const bytes=Buffer.from(await response.arrayBuffer());if(file.endsWith('.js')&&(bytes.length<1000||bytes.subarray(0,100).toString().includes('<!DOCTYPE')))throw new Error(`${file}: 非法脚本响应`);
 await writeFile(`vendor/${file}.tmp`,bytes);await rename(`vendor/${file}.tmp`,`vendor/${file}`);console.log(`Downloaded ${file} (${bytes.length} bytes)`);
}
