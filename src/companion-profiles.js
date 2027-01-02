import { aiEntries } from './aigirl.js';
// Approved art direction. A profile is not evidence of a delivered GLB.
export const COMPANION_PROFILES=Object.freeze([
 {id:'luna',name:'露娜',face:'鹅蛋脸',hair:'黑色长卷发',dress:'黑色两件套',dressColor:'#302625'},
 {id:'iris',name:'艾莉',face:'椭圆脸',hair:'棕色侧分长发',dress:'酒红束身上衣和黑色短裤',dressColor:'#563c41'},
 {id:'coco',name:'可可',face:'小圆脸',hair:'棕色侧分长发',dress:'酒红色连衣裙',dressColor:'#7b3347'},
 {id:'beibei',name:'贝贝',face:'鹅蛋脸',hair:'深棕色侧分盘发',dress:'黛蓝色方领连衣裙',dressColor:'#41445d'},
 ...aiEntries.map(([id,{name,hair,dress,dressColor}])=>({id,name,hair,dress,dressColor,source:'AiGirl'})),
].map(profile=>Object.freeze({...profile,adult:true,skin:profile.id==='luna'?'棕色肤色':'浅色肤色',build:'纤细匀称'})));
export const activeCompanionIds=Object.freeze(COMPANION_PROFILES.map(profile=>profile.id));
