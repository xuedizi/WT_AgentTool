import {aiGirls} from '../src/aigirl.js';
// Answers follow the character order below. No microphone input or free text is collected.
const voices = ['luna', 'iris', 'coco', 'beibei'];
export const tasks = [
  [
    'truth',
    '哪种歌你最想唱第二遍？',
    '有和声的老情歌。',
    '节奏利落的说唱！',
    '能边唱边跳的快歌。',
    '有一段长间奏让我跳舞的歌。'
  ],
  [
    'truth',
    '如果给今晚取个歌名，会叫什么？',
    '《窗边的晚风》',
    '《开盅之前》',
    '《全场跟我跳》',
    '《转一圈再见》'
  ],
  [
    'truth',
    '聚会里你最擅长什么？',
    '给朋友唱和声。',
    '猜出你是不是在虚张声势。',
    '第一个站起来带舞！',
    '听前奏找节拍。'
  ],
  ['truth', '周末最想去哪儿？', '西湖边散步。', '重庆吃火锅。', '长沙逛夜市。', '练舞室排新舞。'],
  [
    'dare',
    '给全场送一句押韵祝福。',
    '晚风轻轻，愿你开心。',
    '骰盅一开，好运就来！',
    '音乐一响，快乐登场！',
    '舞步轻快，烦恼拜拜！'
  ],
  [
    'dare',
    '用三个词形容今晚。',
    '灯光、微风、和声。',
    '紧张、刺激、过瘾！',
    '快歌、笑声、热闹！',
    '旋律、节奏、舞步。'
  ],
  [
    'dare',
    '模仿主持人，为下一个节目报幕。',
    '请听今晚的温柔旋律。',
    '掌声在哪里？主角来了！',
    '全场准备，跟我一起跳！',
    '灯光就位，下一支舞要开始了！'
  ],
  [
    'dare',
    '给自己起一个舞台名并亮相。',
    '晚上好，我是月光和声。',
    '王牌艾莉，登场！',
    '小太阳可可来啦！',
    '我是旋转的贝壳。'
  ]
];
export function reply(actor, index) {
  const role=aiGirls[actor];
  if (role && index===7) return '我是'+role.name+'，请多关照！';
  if (role && index===3) return role.weekend;
  return tasks[index][2 + (role?.styleId ?? voices.indexOf(actor))];
}
