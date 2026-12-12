import test from 'node:test';
import assert from 'node:assert/strict';
import {surfaceDefinition,roomLighting} from '../src/environment-style.js';
test('软材质、石材、金属与吊顶有各自物理属性，避免整屋使用木纹和同一高光',()=>{
 const carpet=surfaceDefinition('#2d2830'),leather=surfaceDefinition('#775563'),stone=surfaceDefinition('#45404b'),metal=surfaceDefinition('#b99166'),ceiling=surfaceDefinition('#242027');
 assert.equal(carpet.kind,'carpet');assert.ok(carpet.roughness>.9);assert.equal(carpet.texture,'carpet');
 assert.equal(leather.kind,'leather');assert.ok(leather.roughness>stone.roughness);assert.equal(stone.texture,'stone');
 assert.ok(metal.metallic>.6);assert.equal(ceiling.texture,undefined);assert.ok(ceiling.roughness>.85);
 assert.equal(surfaceDefinition('#29232b').texture,'walnut');
});
test('关灯保留低照度与灯槽层次，人物近景有独立补光配置',()=>{
 const normal=roomLighting({stage:'interaction',theme:'amber'}),dark=roomLighting({stage:'lights',theme:'amber'}),studio=roomLighting({studio:true});
 assert.ok(normal.fill>dark.fill&&normal.key>dark.key);assert.ok(dark.cove>0&&dark.cove<normal.cove);assert.ok(studio.fill>normal.fill);
 assert.ok(normal.screen<normal.key);
});
