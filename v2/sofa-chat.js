import { aiEntries } from '../src/aigirl.js';
import { address } from './guest-address.js';
import { introductions, sofaLines } from '../src/lounge-program.js';
import { recentSolo, sofaWindow } from '../src/sofa.js';
import { voiceStep } from './sofa-voice.js';
export { exitDuration } from '../src/sofa.js';

const openings = Object.fromEntries(Object.entries(sofaLines).map(([id,{opening,follow}])=>[id,[opening,follow]]));

const preferences = {
  ...Object.fromEntries(aiEntries.map(([id,{style}])=>[id,'我最喜欢'+style.split('、')[1]+'。'])),
  luna:'我喜欢老情歌，尤其是两个人一起唱的副歌。',
  iris:'我喜欢跟朋友摇骰子，我一脸认真时最会唬人。',
  coco:'我喜欢快歌，鼓点一响就想跳舞。',
  beibei:'我喜欢跳舞，也喜欢听着慢歌沿江散步。'
};
const quiet = /先歇|安静|别说|不想聊|不聊|别聊|休息一下|再见|拜拜|未成年|没满十八|未满18/;
const decline = /(?:别|不要|不想|不许|不喜欢|停止)(?:再|这么|这样|跟我|和我)*(?:撩|逗|调戏|调情|开车|暧昧|靠|贴|亲|接吻|吻|抱|搂|开玩笑|[讲听说来]点?[黄荤骚]|说情话|(?:说|聊|提|拿|谈|听)?(?:性|前戏|床上|做爱|上床|私密|亲密))/;
const coolOff = /不喜欢你|离我远|保持距离|(?:^|[^不])正经一?点|好好说话|正常聊|不舒服|不感兴趣|换个话题/;
const invite = /撩我|撩一下|调戏我|调个情|调情|勾引我|说点?情话|来点刺激|(?:暧昧|骚|不正经|坏)一?点|太正经了|别(?:太|那么|这么)?正经|骚话/;
const spicyJoke = /[黄荤](?:段子|笑话)|说点黄|来点黄|讲点黄|黄色?一?点|开个车/;
const intimacy = /性吸引力|性偏好|性幻想|性欲|性冲动|性爱|性生活|性话题|[聊谈]聊?性(?:$|吧|吗|相关|方面)|前戏|做爱|上床|床上喜欢|床上偏好|亲密偏好/;
const lineFor = key => id => sofaLines[id][key];
const smallTalk = [/你好|您好|嗨|晚上好|在吗|聊点?什么|聊啥|你先说|你来挑/,
  ...['flirt','secret','duet','linger','kiss'].map(lineFor)];
const adultJokes = [spicyJoke, lineFor('joke'), lineFor('anotherJoke')];

// These replies need an actual message. A lull never counts as "继续".
const playful = [
  adultJokes,
  [intimacy, lineFor('desire'), lineFor('kiss')],
  [/亲亲|亲我|亲你|亲一|接吻|吻我|吻你|嘴甜|初吻|舌吻/, lineFor('kiss'), lineFor('flirt')],
  [invite, lineFor('flirt'), lineFor('kiss')],
  [/一[只支个]麦|离我多近|贴多近|一起唱|合唱|对唱/, lineFor('duet'), lineFor('kiss')],
  [/想[你我](?:了|吗|没|呀|啊|啦|$)|喜欢[你我](?:了|吗|么|呀|啊|呢|这样|$)|爱我吗|心动|迷上你|对我有感觉/,
    '有点儿。我现在连听首情歌，心里都想着你。',
    '好吧，我嘴硬。比一点儿多多了。'],
  [/靠近|靠过来|挨近|坐近|贴近|贴贴|抱抱|抱我|抱你|搂我|搂你/,
    '我想坐得再近一点，刚好能在你耳边说句让人发痒的悄悄话。',
    '我耳朵也怕痒，这下你可知道我的软肋了。'],
  [/漂亮|性感|迷人|真美|好美|好看|真甜|好甜|真撩|好撩|会撩|好坏|真坏|好骚|真骚|身材好|好香|声音好听|喜欢你的声音/,
    '你再夸一句，我就当你在勾引我了。其实我还挺乐意。',
    '我最爱听的那句，偏想让你小声再说一遍。'],
  [/宝贝|宝宝|亲爱的|小妖精/, '哎，叫得我心都软了。今晚想赖着你多哄我一会儿。', '我倒想听听，贴着耳朵再叫一声有多甜。'],
  [/夸夸我|夸我|我帅吗/, '你最勾人的地方啊，是让我明知道你在讨夸，还想哄你。', '瞧，连我都被你哄得嘴甜了。'],
  [/老歌|经典|怀旧|情歌/, '老歌前奏一响，我就想把那句情话借来唱给你听。', '唱到最后一个字，我想把麦关了，贴你耳边唱。'],
  [/轻快|快歌|跳舞|鼓点|节奏/, '一听到这样的鼓点，我就想扭腰，偏偏想慢半拍跳给你看。', '我偏爱慢的，眼神也有工夫拐个弯。'],
  [/唱歌|唱什么|点歌|慢歌/, '我想点首慢歌，最好慢到一首唱完，咱俩就熟了。', '熟了以后嘛，就敢看着你的眼睛唱了。'],
  [/喝酒|干杯|碰杯|敬酒|不喝|喝一杯/, '喝水也行呀。碰杯的时候看着我，看谁先脸红。', '我可没醉，脸热得怪你。'],
  [/骰|摇盅|猜拳|游戏/, '跟你玩骰子我得防着点，怕你不看点数，光看我。', '要是我先脸红，这一把算我输。'],
  smallTalk
];

// Only the current tab sees the text. Say the matched line, never the input.
const topics = [
  [quiet, '好，我陪您安静坐会儿。'],
  [decline, '好，不逗你了。', '想说什么都行，我听着。'],
  [coolOff, '好，咱们正经聊。', '想说什么都行，我听着。'],
  [/你(叫啥|叫什么|是谁)|怎么称呼|你的名字/, id => '我叫' + introductions[id].name + '。', id => preferences[id]],
  [/不累|不忙|挺轻松/, '那正好，今晚可以慢慢享受了。', '难得悠闲，您平时怎么放松？'],
  [/不太?(开心|高兴)|难过|烦|压力|郁闷|失恋|心情(很|不太)?(差|不好)|伤心/, '听起来今天挺不好过的。您慢慢说，我听着。', '这事搁在心里够闷的，今晚别勉强自己。'],
  [/累|加班|熬夜|忙|辛苦|疲惫|困了/, '辛苦啦，靠着坐一会儿吧。', '忙到这么晚，吃过饭了吗？'],
  [/不想唱|不会唱|不唱|跑调/, '咱们听歌也挺好，不用勉强。', '我常常光听前奏就听入了迷。'],
  [/不喜欢老歌|新歌|流行歌|新鲜的/, '最近有没有哪句新歌，一直在您脑子里转？', '我也喜欢偶然听到一首好歌的感觉。'],
  ...playful,
  [/你(平时|最|都)?(喜欢|爱好|爱听|爱唱|爱玩)|你呢$/, id => preferences[id], '我也想听听您的故事。'],
  [/喝酒|干杯|碰杯|敬酒|不喝|喝一杯/, '咱们随意就好，喝水也一样开心。', '有说有笑的，才是聚在一起的乐趣。'],
  [/没吃|饿了|夜宵|烤串|小吃|夜市/, '说到吃的，我都想念夜市那碗热汤面了。', '您平常最惦记哪家小店？'],
  [/签了|签下|签完|升职|涨薪|好消息|成功了|开心|高兴|不错|挺好/, '听着真替您高兴！最开心的是哪一刻？', '这份好心情，我也跟着沾光啦。'],
  [/老歌|经典|怀旧|情歌/, '我也喜欢老歌，前奏一响就能想起当年的人。', '您还记得第一次听那首歌是在哪儿吗？'],
  [/一起唱|合唱|对唱/, '那我最期待副歌了，咱俩的声音叠在一起一定好听。', '我喜欢唱和声，刚好能托住您的声音。'],
  [/轻快|快歌|跳舞|鼓点|节奏/, '一听到这样的鼓点，我就想站起来跳两步。', '您也会不知不觉跟着打拍子吗？'],
  [/唱|歌|音乐|旋律|慢点|舒缓/, '我喜欢能让人静下来听的歌。您最近常听哪首？', '有些旋律比歌词还让人难忘。'],
  [/笑话|逗我|搞笑/, '麦克风最怕什么？有人刚拿起它就说，喂，喂，喂。', '我朋友说他唱歌从不跑调，因为从来没在调上。'],
  [/骰|摇盅|猜拳|游戏/, '跟您玩我可得藏好表情，一笑就露馅了。', '我一紧张就爱摸耳朵，您可别告诉别人。'],
  [/海边|旅行|旅游|散步|日落|日出|江边/, '要是能在水边坐着吹吹风，一天的疲惫都散了。', '您去过的地方里，最想再去哪里？'],
  [/谢谢|多谢|真好|好看|漂亮/, '您这么一说，我都笑了。', '能陪您坐会儿，我也很开心。'],
  [/你好|您好|嗨|晚上好|在吗/, '我在呢，今天有什么想聊的吗？', '嗯，我在听。']
];
const other = ['嗯？再跟我说说呗。', '你慢慢讲，我听着呢。', '后来呢？我还想听。'];

export function presetReply(step, input, time) {
  const answer = input.trim().slice(0,120);
  if (!answer || !['ask','reply'].includes(step?.phase)) return null;
  const key = answer.replace(/[，。！？、,.!?\s]/g, '');
  if (!key) return null;
  const plain = quiet.test(key) || decline.test(key) || coolOff.test(key) ||
    (step.plain === true && !invite.test(key) && !spicyJoke.test(key));
  let topic = topics.findIndex(row => (!plain || !playful.includes(row)) && row[0].test(key));
  if (topic < 0 && /^(对|是啊|没错|嗯+|好呀|好啊|然后呢|还有呢|再来一个|那?你?继续(说[呀啊吧]?)?|接着说|(?:好呀)?你?再说点别的)$/.test(key)) {
    const newSubject = topics[step.topic] === adultJokes && !/再来一个|还有呢/.test(key);
    topic = (newSubject ? undefined : step.topic) ?? (plain ? -1 : topics.indexOf(smallTalk));
  }
  const lines = topic < 0 ? other : topics[topic].slice(1);
  // Different prompts can share a character line. Don't say it twice in a row.
  let index = topic === step.topic ? (step.index+1) % lines.length : 0;
  if (lines.length>1 && typeof lines[index] === 'function' && lines[index](step.speaker) === step.text)
    index = (index+1) % lines.length;
  const line = lines[index];
  const text = typeof line === 'function' ? line(step.speaker) : line;
  const pause = topics[topic]?.[0] === quiet;
  return {phase:'reply', id:step.id, speaker:step.speaker, start:time, end:time+(pause ? 6500 : 18000), pause,
    answer, text, topic, index, plain};
}

const modes = {preset:presetStep, voice:voiceStep};

export function sofaStep(snap, now, local = {}) {
  // Preserve this guest's conversation clock across another seat's welcome.
  // Public action permissions still use the live room window on the server.
  const welcome = snap.self.welcome;
  const seat = sofaWindow(welcome && !snap.toast?.turns?.[0]?.activity
    ? {...snap,sofa:welcome,toast:null} : snap, now);
  if (seat?.phase !== 'chat') return seat;
  const choice = local.id === seat.id ? local : {};
  if (choice.paused) return {phase:'idle', id:seat.id};
  if (local.mode === 'voice' && (!choice.live || choice.live.status === 'seat')) {
    const result = recentSolo(snap.self,now);
    if (result) return {...seat,phase:'voice',status:'returned',start:result.endedAt,
      text:result.activity ? '我们接着聊吧。' : result.skipped ? '音乐没能准备好，我回来啦。' : '跳完回来啦，刚才那支舞您喜欢吗？'};
    // A previous seat interruption no longer applies once chat is available.
    if (choice.live?.status === 'seat') return voiceStep(seat,{},now,openings[seat.speaker]);
  }
  return (modes[local.mode] ?? presetStep)(seat, choice, now, openings[seat.speaker]);
}

function presetStep({id, start, speaker}, choice, now) {
  const idle = {phase:'idle', id};
  if (choice.editing) return choice.editing;
  if (choice.reply) {
    const reply = choice.reply;
    if (now < reply.end) return reply;
    if (reply.pause || now >= reply.end + 19000) return idle;
    const row = topics[reply.topic];
    const teasing = playful.includes(row);
    const next = teasing ? null : row?.[reply.index+2];
    const text = typeof next === 'function' ? next(speaker) : next;
    const fallback = teasing ? openings[speaker][1] : preferences[speaker];
    return {phase:'ask', id, start:reply.end, end:reply.end+19000, speaker,
      text:text || fallback, topic:reply.topic, index:next ? reply.index+1 : reply.index, plain:reply.plain};
  }
  const first = choice.restart ?? start;
  const index = Math.floor((now - first) / 40000);
  const at = first + index * 40000;
  const text = openings[speaker]?.[index];
  if (!text || now >= at + 19000) return idle;
  return {phase:'ask', id, start:at, end:at+19000, speaker, text};
}

export function chatLine(step, title, time) {
  if (step.answer && time < step.start + 900) return {caption:'我 · ' + step.answer};
  const text = address(title, step.text);
  return {text, caption:introductions[step.speaker].name + ' · ' + text};
}
