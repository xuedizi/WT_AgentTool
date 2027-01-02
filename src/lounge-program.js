import { aiEntries } from './aigirl.js';
import { energeticTracks } from './background-catalog.js';

// Times are measured against the room service clock.
export const guideSeatMs = 4200;

export function welcomeTable(startsAt) {
  return { startsAt, placedAt: startsAt + 7200, endsAt: startsAt + 15500 };
}

// Old rooms retain their original deadlines. Scale the gesture and greeting together.
export function tableService(table, now) {
  if (!table || now < table.startsAt || now >= table.endsAt) return null;
  const approach = (now - table.startsAt) / (table.placedAt - table.startsAt) * 7200;
  const after = (now - table.placedAt) / (table.endsAt - table.placedAt) * 8300;
  return { approach, after, greeting: after >= 850 && after < 2600 };
}

// Older presentations without a chorus keep their original selection gate.
export function selectionStartsAt(batch) {
  return batch.greeting?.endsAt ?? batch.readyAt;
}

export function selectablePresentation({ self, presentation }, now) {
  return presentation && self.journey === 'seated' && presentation.ownerId === self.memberId &&
    now >= selectionStartsAt(presentation) && now < presentation.expiresAt ? presentation : null;
}

export function activeGreeting(batch, now) {
  const cue = batch?.greeting;
  return cue && now >= cue.startsAt && now < cue.endsAt ? cue : null;
}

export const introductions = {
  luna: { name: '露娜', text: '晚上好，我叫露娜，二十一岁，杭州人。你喜欢老情歌吗？我坐你旁边，陪你唱副歌好不好？', duration: 10100 },
  iris: { name: '艾莉', text: '我叫艾莉，重庆人，今年二十二。玩骰子我最会唬人了。要不要坐一块儿玩一局？第一把你先叫。', duration: 11300 },
  coco: { name: '可可', text: '我是可可，十八岁，长沙来的。你们点快歌了吗？给我留个位呗，待会儿我第一个上去跳！', duration: 9700 },
  beibei: { name: '贝贝', text: '你们好，我是贝贝。听到喜欢的歌，我就忍不住想跳舞。要不要一起选首歌？', duration: 9400 },
  ...Object.fromEntries(aiEntries.map(([id,{name,text}]) => [id,{name,text,duration:8500,localSpeech:true}]))
};
// Only opening and follow can play unprompted. Other lines need a guest cue.
export const sofaLines = {
  luna: {
    opening:'今晚我有点贪心，想跟你合唱，还想把最后一句唱成一个吻。',
    follow:'老歌的前奏长，刚好够我偷偷多看两眼。',
    flirt:'情歌我会唱，情话嘛，得贴着你耳朵才说得出口。',
    duet:'近到我一偏头，贴上的就不是麦了。那句情歌我宁愿唱错。',
    joke:'咱俩关了灯练了一晚上的高音。第二天邻居送了支麦，说求你俩唱点带词的。',
    secret:'我想给你的晚安配段和声，唱得你舍不得挂电话。', linger:'我想跟你十指扣紧，就这么听完一首歌。',
    anotherJoke:'他夸我床上高音真稳。我说你要是再压我头发，我还能高八度。',
    desire:'我最喜欢的前戏，是两个人把一首情歌越唱越轻，最后谁也舍不得开口。',
    kiss:'我想先吻一下你的嘴角，等你笑了，再把那个笑吻住。'
  },
  iris: {
    opening:'我赌咱俩对视撑不过十秒。我已经想看你的嘴了。',
    follow:'摇骰子我能面不改色，跟人对视嘛，我可没那么厉害。',
    flirt:'我最会摇了。嗯，说的是骰盅，腰嘛，得看我心情。',
    duet:'就隔一枚骰子那么远。我赌唱完第一句，咱俩都嫌它碍事。',
    joke:'我说今晚想跟你在床上摇个通宵。你带了套，我带了骰子，默契全没了！',
    secret:'我想在你手心写个字。写慢点，便宜我多摸两下。', linger:'散场我想故意走慢点，嘴硬了一晚，总得给你个机会牵我。',
    anotherJoke:'他说他在床上从不认输。我信了，大冬天的，被子一寸都没抢过他。',
    desire:'我就馋那种嘴上敢跟我打赌，听我说想上床，耳根先红了的人。',
    kiss:'我赌你亲完还想再来一次。要是我先想，那我认输，再亲一次。'
  },
  coco: {
    opening:'我今天想跳慢舞。跟你贴着跳一首，看看谁先乱了拍子。',
    follow:'我最爱鼓点突然停的那一下，连心跳都听得见。',
    flirt:'我想从背后抱住你，试试咱俩谁的心跳先露馅。',
    duet:'你唱高音，我就往你耳边吹口气。跑调算我的。',
    joke:'我说想试试一夜七次，你倒好，真把那支热舞给我点了七遍！',
    secret:'我想借你的衬衫穿。最上面那颗扣子我可不打算扣。', linger:'散场我想跟你挤一把小伞，肩膀碰肩膀，谁也别往外躲。',
    anotherJoke:'他在床上喘得厉害，还喊我别停。我一松手，床垫又卡在楼梯口了。',
    desire:'我最吃搂腰这一套。比起直接上床，我更想先贴着你跳到腿软。',
    kiss:'我想趁你吃冰淇淋的时候亲一口，馋的可不是冰淇淋。'
  },
  beibei: {
    opening:'我刚换了蜜桃味的唇膏，想偷偷在你脸上试个色。',
    follow:'我挑唇膏从来先闻味道，跟挑糖一样。',
    flirt:'光听我说话可尝不出我嘴有多甜，我有点想让你亲自试试。',
    duet:'想跟你挤在一支麦前面，唱到宝贝那句，我就转头叫你。',
    joke:'我说今晚睡觉只穿你的衬衫。你把扣子都剪了，还跟我装无辜。',
    secret:'要是冷了我就借你一只手，另一只嘛，也想让你牵着。', linger:'要是散场了我还撒娇说脚酸，就是舍不得跟你分开啦。',
    anotherJoke:'他说第一次一起睡，特意买了超大号的套。我脸都红了，他开始往里塞被芯。',
    desire:'我喜欢先撒个娇，骗你低下头，再偷偷告诉你，我今晚想要的不止一个吻。',
    kiss:'我想先亲一下你的酒窝。你要是没有，我就多亲几下试试。'
  },
  ...Object.fromEntries(aiEntries.map(([id,{opening,follow,flirt,duet,joke,secret,linger,anotherJoke,desire,kiss}]) =>
    [id,{opening,follow,flirt,duet,joke,secret,linger,anotherJoke,desire,kiss}]))
};

export const tracks = [
  {
    companionId: 'luna',
    trackId: 'afterglow',
    title: '夜航霓虹',
    bpm: 120,
    durationMs: 24000,
    clipId: 'step-touch',
    announcement: '露娜带来《夜航霓虹》。',
    audioAsset: '/assets/music/afterglow.mp3'
  },
  {
    companionId: 'iris',
    trackId: 'lowlight',
    title: '低频来信',
    bpm: 128,
    durationMs: 22500,
    clipId: 'bass-bounce',
    announcement: '下一位是艾莉，《低频来信》。',
    audioAsset: '/assets/music/lowlight.mp3'
  },
  {
    companionId: 'coco',
    trackId: 'sidewalk',
    title: '街角放克',
    bpm: 132,
    durationMs: 21818,
    clipId: 'funk-cross',
    announcement: '可可登场，送上《街角放克》！',
    audioAsset: '/assets/music/sidewalk.mp3'
  },
  {
    companionId: 'beibei',
    trackId: 'moonrise',
    title: '月色摇摆',
    bpm: 120,
    durationMs: 24000,
    soloDurationMs: 31000,
    clipId: 'sway',
    announcement: '贝贝带来《月色摇摆》。',
    audioAsset: '/assets/music/moonrise.mp3'
  }
];
const roster = Object.keys(introductions);
const batchSize = 10;
function groupCast(ids) {
  const groups = [];
  for (let i = 0; i < ids.length; i += batchSize) groups.push(ids.slice(i, i + batchSize));
  return groups;
}
export const castGroups = groupCast(roster);

// Filter before splitting so a taken role never leaves a hole in the first batch.
export function nextCastBatch(taken, current = []) {
  const groups = taken.size ? groupCast(roster.filter(id => !taken.has(id))) : castGroups;
  const index = groups.findIndex(group => group.includes(current[0]));
  for (let step = 1; step <= groups.length; step++) {
    const group = groups[(index + step) % groups.length];
    if (group.some(id => !current.includes(id))) return group;
  }
  return [];
}

export const performances = [...tracks, ...aiEntries.map(([companionId,{durationMs=24000}])=>({
  companionId, clipId:'dance-'+companionId, durationMs
}))];
export const driveMs = 6000,
  arrivalMs = 9000;

export const announcementClip = (companionId, trackId) => 'hostess-' + companionId + '-' + trackId;

export const hostessLines = {
  'hostess-welcome': '这边请，给您留好位置了。',
  'hostess-show-start': '今晚的轮舞马上开始。',
  ...Object.fromEntries(Object.entries(introductions).flatMap(([id, companion]) =>
    companion.localSpeech ? [] : energeticTracks.map(song => [announcementClip(id, song.id), companion.name + '带来《' + song.title + '》。'])
  )),
  ...Object.fromEntries(tracks.map(track => [announcementClip(track.companionId, track.trackId), track.announcement]))
};

// A reconnect can deliver a show planned by a server that included every companion.
export function invitedShow(show, members) {
  if (!show || (show.partnerId && !members.some(m=>m.memberId===show.partnerId && m.journey==='seated'))) return null;
  const segments = show.segments.filter(s => members.some(m => m.journey === 'seated' && m.companionId === s.companionId));
  if (!segments.length) return null;
  if (segments.length === show.segments.length) return show;
  return { ...show, startsAt: segments[0].startsAt, endsAt: segments[segments.length - 1].endsAt, segments };
}

export function activeToast(toast, now) {
  return toast?.turns.find(turn => turn.startsAt <= now && now < turn.endsAt);
}

export const toastLines = {
  hostess: '我先敬您一杯，祝您今晚尽兴！',
  companion: '晚上好，今晚玩得开心！'
};

export function guestTitle(input) {
  if (typeof input !== 'string') return '';
  const surname = input.trim().replace(/总$/, '');
  return /^\p{Script=Han}{1,4}$/u.test(surname) && !surname.endsWith('总') ? surname + '总' : '';
}
