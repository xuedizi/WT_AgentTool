import { energeticTracks } from './background-catalog.js';

// Times are measured against the room service clock.
export const introductions = {
  luna: { name: '露娜', text: '晚上好，我叫露娜，二十一岁，杭州人。你喜欢老情歌吗？我坐你旁边，陪你唱副歌好不好？', duration: 10100 },
  iris: { name: '艾莉', text: '我叫艾莉，重庆人，今年二十二。玩骰子我最会唬人了。要不要坐一块儿玩一局？第一把你先叫。', duration: 11300 },
  coco: { name: '可可', text: '我是可可，十八岁，长沙来的。你们点快歌了吗？给我留个位呗，待会儿我第一个上去跳！', duration: 9700 },
  beibei: { name: '贝贝', text: '你们好，我是贝贝。听到喜欢的歌，我就忍不住想跳舞。要不要一起选首歌？', duration: 9400 }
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
    clipId: 'sway',
    announcement: '贝贝带来《月色摇摆》。',
    audioAsset: '/assets/music/moonrise.mp3'
  }
];
export const driveMs = 6000,
  arrivalMs = 9000;

export const announcementClip = (companionId, trackId) => 'hostess-' + companionId + '-' + trackId;

export const hostessLines = {
  'hostess-welcome': '这边请，给您留好位置了。',
  'hostess-show-start': '今晚的轮舞马上开始。',
  ...Object.fromEntries(Object.entries(introductions).flatMap(([id, companion]) =>
    energeticTracks.map(song => [announcementClip(id, song.id), companion.name + '带来《' + song.title + '》。'])
  )),
  ...Object.fromEntries(tracks.map(track => [announcementClip(track.companionId, track.trackId), track.announcement]))
};

// A reconnect can deliver a show planned by a server that included every companion.
export function invitedShow(show, members) {
  if (!show) return null;
  const segments = show.segments.filter(s => members.some(m => m.journey === 'seated' && m.companionId === s.companionId));
  if (!segments.length) return null;
  if (segments.length === show.segments.length) return show;
  return { ...show, startsAt: segments[0].startsAt, endsAt: segments.at(-1).endsAt, segments };
}
