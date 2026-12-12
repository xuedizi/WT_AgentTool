import test from 'node:test';
import assert from 'node:assert/strict';
import {rocketboxMotion} from '../src/rocketbox-rig.js';
test('走路时双腿交替，站立时不迈步',()=>{
 const a=rocketboxMotion({walking:true},.1),b=rocketboxMotion({walking:true},.5),idle=rocketboxMotion({},.1);
 assert.ok(a.legs.left*a.legs.right<0);assert.notEqual(a.legs.left,b.legs.left);assert.equal(idle.legs.left,0);assert.equal(idle.legs.right,0);
});
test('坐姿抬大腿并弯膝，明确过渡比例不会突变，交谈才张口',()=>{
 const standing=rocketboxMotion({},1),seated=rocketboxMotion({seated:true},1),half=rocketboxMotion({seated:true,sitAmount:.5},1);
 assert.equal(seated.sit,1);assert.ok(seated.legs.left<standing.legs.left);assert.ok(seated.knees.left>standing.knees.left);assert.ok(half.offsetY>seated.offsetY&&half.offsetY<standing.offsetY);
 assert.equal(standing.mouth,0);assert.ok(rocketboxMotion({active:true},1).mouth>0);
});
test('样板闭眼检查能固定到眨眼峰值，普通人物仍按时间眨眼',()=>{
 assert.equal(rocketboxMotion({blinkAmount:1},1).blink,1);assert.equal(rocketboxMotion({blinkAmount:0},.09).blink,0);assert.ok(rocketboxMotion({},.09).blink>.99);
});
