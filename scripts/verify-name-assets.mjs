import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {brotliDecompressSync} from 'node:zlib';
import {nameAssets,nameRuntimeFiles} from '../src/name-assets.js';

// Validate both the source tree and the release copy. This is also the import
// check for the pinned model, token IDs, browser runtime and licence notices.
export async function verifyNameAssets(root='.',delivery=false) {
  let total=0;
  for (const [file,expected] of Object.entries(nameAssets)) {
    const bytes=await readFile(join(root,'vendor',file));
    if (createHash('sha256').update(bytes).digest('hex')!==expected)
      throw Error('本机点名资源摘要不符 '+file);
    if (file.endsWith('.wasm') && !WebAssembly.validate(bytes)) throw Error('点名运行库无效');
    if (!nameRuntimeFiles.includes(file)) continue;
    if (delivery) {
      const packed=await readFile(join(root,'vendor',file+'.br'));
      if (!brotliDecompressSync(packed).equals(bytes)) throw Error('本机点名压缩副本不符 '+file);
    }
    total+=bytes.length;
  }
  return total;
}
