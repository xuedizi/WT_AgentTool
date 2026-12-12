import test from 'node:test';
import assert from 'node:assert/strict';
import {roomSurfaceOffset} from '../src/world.js';
test('人物在地毯和木地板上采用表面高度，楼梯/大厅使用路径给定高度',()=>{
 assert.equal(roomSurfaceOffset([0,0,-1.6]),.1005);assert.equal(roomSurfaceOffset([4.5,0,-2]),.04);assert.equal(roomSurfaceOffset([0,-3.2,12]),0);assert.equal(roomSurfaceOffset([7.8,0,2]),0);
});
