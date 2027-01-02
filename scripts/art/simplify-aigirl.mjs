// Offline only. Stream a triangle list back without interpolating across UV seams.
import {MeshoptSimplifier} from '../../work/beibei/node_modules/meshoptimizer/index.module.js';
import {readFileSync} from 'node:fs';
await MeshoptSimplifier.ready;
const [count, triangles] = process.argv.slice(2).map(Number);
const data = readFileSync(0);
const position = new Float32Array(data.buffer,data.byteOffset,count*3);
const uv = new Float32Array(data.buffer,data.byteOffset+count*12,count*2);
const indices = new Uint32Array(data.buffer,data.byteOffset+count*20,data.length/4-count*5);
const [reduced] = MeshoptSimplifier.simplifyWithAttributes(indices,position,3,uv,2,[.08,.08],null,3*triangles,.05);
process.stdout.write(Buffer.from(reduced.buffer,reduced.byteOffset,reduced.byteLength));
