import test from 'node:test';
import assert from 'node:assert/strict';
import {Geometry} from '../src/geometry.js';
test('圆角沙发网格保持家具尺寸且使用平滑单位法线',()=>{
 const g=new Geometry();g.roundedBox(0,1,0,2,.4,1,.08,'#775563');assert.ok(g.data.length>100);
 let curved=false;for(let i=0;i<g.data.length;i+=9){const [x,y,z,nx,ny,nz]=g.data.slice(i,i+6);assert.ok([x,y,z,nx,ny,nz].every(Number.isFinite));assert.ok(Math.abs(x)<=1.00001&&Math.abs(y-1)<=.20001&&Math.abs(z)<=.50001);assert.ok(Math.abs(Math.hypot(nx,ny,nz)-1)<.00001);if([nx,ny,nz].filter(v=>Math.abs(v)>.1).length>1)curved=true;}
 assert.equal(curved,true);
});
test('房间网格合并不依赖超过旧版 WebKit 限制的大参数调用',async()=>{
 const {buildRoom}=await import('../src/world.js');const push=Array.prototype.push;let largest=0;
 Array.prototype.push=function(...items){largest=Math.max(largest,items.length);if(items.length>65536)throw new RangeError('旧版 WebKit 参数上限');return Reflect.apply(push,this,items);};
 try{assert.ok(buildRoom().length>100000);assert.ok(largest<=65536);}finally{Array.prototype.push=push;}
});
