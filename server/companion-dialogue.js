import { createHash } from 'node:crypto';
import { aiEntries } from '../src/aigirl.js';
import { introductions } from '../src/lounge-program.js';

// Shared, immutable character traits. Customer state belongs to a single call.
const profiles = Object.freeze({
  ...Object.fromEntries(aiEntries.map(([id,{voice,style}])=>[id,Object.freeze({
    voice,style,manner:'从自己的兴趣里挑一个小细节接话。'
  })])),
  luna:Object.freeze({voice:'Serena',style:'温柔耐心，喜欢老情歌和合唱',
    manner:'语调柔和，先听再说，像把老情歌里的心思悄悄唱给人听。'}),
  iris:Object.freeze({voice:'Katerina',style:'风趣爽快，喜欢骰子和讲笑话',
    manner:'语气爽快带笑，认不准人可以拿自己的记性开个小玩笑。'}),
  coco:Object.freeze({voice:'Cici',style:'活泼热情，喜欢快歌和跳舞',
    manner:'语气明快热络，敢先说出自己的感受。'}),
  beibei:Object.freeze({voice:'Tina',style:'甜美俏皮，喜欢旅行和音乐',
    manner:'语气轻巧俏皮，爱把称呼叫得甜一点，故意装糊涂逗人。'}),
});

const teasingStyle = {
  luna:'柔声直说自己的小心思。借合唱把唱不出口的情话说出来，越大胆越轻声。',
  iris:'重庆姑娘笑着下赌注，拿骰子和输赢逗人。嘴上不服输，包袱落在自己身上。',
  coco:'热辣直球，语气明快。敢先承认自己有点馋他，话到最后再大胆一寸。',
  beibei:'甜着嗓子撒娇，前半句装乖，后半句大胆说出自己的坏心思。自己做主，句尾语气落下。',
  mila:'懒洋洋地说两个人的海岛假想。用海盐、晒热的皮肤和浪声引人遐想。',
  qingtian:'爽朗地挑一个特写，像摄影师一样直指最吸引你的细节，再调侃一句。',
  xiaotang:'像唱爵士一样慵懒，短句，留半拍。偏爱低沉的嗓音，会主动教对方怎么叫你。',
  ruoxi:'把两人放进你导演的电影里，用镜头切换、吻戏和重拍说出私心。',
  ningning:'爱挑战，主动定一条好玩的比赛规则，趁对方分心宣布犯规或反攻。',
  yewu:'自信带点强势，喜欢自己掌握节奏。用眼神和简短的邀请让对方接招。',
  taotao:'数着舞步捉弄人，快亲上时故意留半步，笑着请对方来补。'
};

// Motifs, never finished lines. Keep the starting point local to this call.
const motifs = {
  luna:['对唱时故意错过进拍','只想给他听的尾音','借调低伴奏说悄悄话','藏在和声里的告白'],
  iris:['赌谁先移开视线','故意输掉的一局','藏不住的坏笑','只对他放水的理由'],
  coco:['贴身慢舞时乱了心跳','想用他的衬衫当睡衣','想尝他嘴角的奶油','想被他从背后抱紧'],
  beibei:['故意叫错的爱称','沾在杯沿的唇彩','偏心留给他的糖','想赖在他肩上撒娇'],
  mila:['共用一把大伞','海风吹乱的头发','肩头的防晒霜','潮水追来的拥抱'],
  qingtian:['双人自拍的倒计时','忍不住放大的嘴角','镜面里的对视','被衬衫领口抢走的注意力'],
  xiaotang:['低声念名字的尾音','贴近耳朵的低音','乐句间故意留白','慢半拍才舍得松手'],
  ruoxi:['想加拍的一场吻戏','字幕结束后的两个人','要藏起来的花絮','片尾不舍得松开的手'],
  ningning:['拥抱时偷偷加时','让对方分心的发球','对视先笑算输','比分打平的私心'],
  yewu:['只为一个人停下的舞步','眼神带着对方靠近','慢慢缩短的舞伴距离','偏心选中的第一排'],
  taotao:['错一步刚好进怀里','故意慢半拍的转身','脚尖相碰的默契','数拍子时偷偷靠近']
};

// Use fixed categories and digests. Never quote upstream text in instructions.
const subjects = {
  舞步:/舞|转身|转圈|跟着.*转|鼓点|节拍|扭腰|慢慢转/,
  唇妆:/口红|唇[膏彩印釉]|试色/,
  衣服:/衣|扣子|外套|衬衫|领口|借.{0,2}穿/,
  对唱:/唱|麦克风|和声|情歌/,
  输赢:/骰|赌|赢|认输|比赛/,
  合照:/合照|自拍|镜头|快门/,
  雨伞:/雨|伞/,
  悄悄话:/耳[朵边根垂]|悄悄话|低声/,
  牵手:/手[心背指]|牵|指尖/,
  接吻:/亲你|亲我|亲一|嘴|吻/,
  拥抱:/搂|抱|怀里/,
  散场:/散场|绕远|舍不得走/
};
const encounters = [
  ['衣服','借穿他的衬衫、故意少扣一颗'],
  ['散场','散场、故意绕远路、多独处一会儿'],
  ['合照','合照倒数、最后一秒贴脸'],
  ['雨伞','雨伞故意带小一号、雨天挤在一起'],
  ['悄悄话','贴近耳朵叫一声平时不敢叫的昵称'],
  ['拥抱','想从背后抱紧他、让他感觉到心跳'],
  ['接吻','共吃一口冰淇淋、想亲掉嘴角的奶油'],
  ['牵手','在他手心写下一个秘密']
];
// Separate the setup and punchline. No finished line to recite.
const jokes = [
  '再用力一点／拔红酒塞','床上叫得太大声／压住头发',
  '一晚七次／起夜／没收睡前的茶','床上换姿势／打呼噜／换一边耳朵受罪',
  '洗澡时把衣服全脱了／洗衣机也要凑够一桶',
  '第一次过夜／超大号的套／两米宽的被芯',
  '床上只坚持三分钟／哄睡服务／全额好评',
  '两人满头汗／再往里推一点／新床垫卡在门口'
];
const signatureJokes = {
  beibei:['吻痕／蚊子／睡前忘了关窗','睡衣小一码／他买的／省下脱的工夫',
    '关灯摸黑找套／手机套／床缝','唇印／领口／洗衣液广告'],
  coco:['床上喊快一点／被窝进蚊子／拍空了','深夜腰酸／新床送到／没包安装',
    '脱到最后一件／毛衣起静电／两人来电','一夜没合眼／两个人都想睡里面']
};
const spoken = text=>text.replace(/[\s\p{P}～]/gu,'').replace(/^(?:哥哥|小哥哥|亲爱的|宝贝|帅哥)/,'');
const digest = text=>createHash('sha256').update(text).digest('hex');
// Check only narrow, recognizable failures. A real question or refusal is valid.
const stalls = [
  /^(?:嗯+|好呀那我接着说|那我继续说|嗯?我等你开口|嗯?我在(?:听|这儿)?[呀呢啊]?)$/,
  /^(?:嗯|那你|你是|是不是|想不想|要不要).*(?:是不是|想不想|要不要|什么呀|害羞了|怎么啦)/,
  /^(?:晚上好[呀啊]?|那)?你?(?:今晚)?想聊(?:(?:什么|点什么|啥)[呢呀啊吗]?$|点轻松的还是)/,
  /^(?:今晚)?我?想(?:跟你聊聊|听你).*(?:或者|还是)/,
  /^(?:我|今晚我?)?想听你(?:讲|说|聊).*(?:事|故事|生活|一天|什么|经历)/,
  /^(?:那|现在)?你(?:最近|今天|有没有|想不想|想听|要不要|今晚).*(?:有没有|想不想|要不要|什么|哪个|哪种|还是|吗)/,
  /^(?:我|那我).*(?:想不想听|要不要听|想听吗|要听吗|听不听)(?:听|看|呀|啊|呢)*$/,
  /^嗯?那?我(?:先|来|先来)?(?:说说|讲讲|聊聊)(?:我的|自己的|我最近的)(?:小?心愿|小?秘密|小?心思|小?烦恼|故事)[吧呀啊]?$/,
  /^(?:用一句|大胆的|先用|床上情话|情话|成人双关|铺垫|笑料).{0,16}(?:铺垫|反转|双关)(?:收尾|结尾)?$/,
  /^(?:换个场景|这次用|闲聊规则|说出新的暧昧愿望|主动选题避开|本轮灵感)/,
  /^(?:行|好[的呀啊]?|没问题)?那?我?(?:来|给你|来给你)?[讲说来]一?个.{0,8}(?:荤段子|黄段子|笑话)[吧啊呀]?$/
];
const possibleStall = [
  /^(?:嗯|那你|你是|是不是|想不想|要不要|我在|你想聊|想聊|晚上好|你今晚|今晚想|想跟你|想听你|那今晚|我想听|你最近|你今天|你有没|你想不|你想听|你要不|我最近|那我给)/,
  /^(?:好呀那|那我继|我等你|换个场|这次用|闲聊规|说出新|主动选|本轮灵)/,
  /^(?:我[先来说讲聊]|那我[先来说讲聊]|用一句|大胆的|先用|床上情话|情话|成人双关|铺垫|笑料)/,
  /^(?:行那|好[的呀啊]?那|没问题|那我给|那我讲|我给你|给你讲|我来讲|我来说|行我|来个|讲个|说个)/
];

function privateTone(speaker) {
  const ideas = motifs[speaker];
  const start = Math.floor(Math.random()*ideas.length);
  const scene = Math.floor(Math.random()*encounters.length);
  const personalJokes=signatureJokes[speaker];
  const material=personalJokes ? personalJokes.flatMap((item,i)=>[item,jokes[i*2+(speaker==='coco'?1:0)]]) : jokes;
  const joke = Math.floor(Math.random()*material.length);
  const style = '商务KTV成年佳丽私聊。'+teasingStyle[speaker];
  const opener = '第一句就主动撩人，用陈述句说出你此刻想怎样亲近他。灵感「'+ideas[start]+'」。';
  const recent=[];
  const phrases=[];
  let asked=false;
  return {
    opening:'你是今夜有约的虚拟佳丽'+introductions[speaker].name+'。'+style+
      '刚接通，现在由你先开口。'+opener+'只说一句中文口语，35字内。不编造共同经历。只用逗号句号，不念动作，不调用工具。',
    noteReply(text) {
      asked=/[?？]|(?:聊什么|聊啥|想听什么|还是想|好不好|要不要)/.test(text);
      recent.unshift(Object.keys(subjects).filter(key=>subjects[key].test(text)));
      recent.length=Math.min(3,recent.length);
      const words=spoken(text);
      const personal=words.length>=8 && words.length<=65 && /想|亲|抱|吻|贴|心跳|偷偷|撒娇/.test(words);
      phrases.unshift(personal ? {prefix:digest(words.slice(0,3)),full:digest(words)} : null);
      phrases.length=recent.length;
    },
    checkReply(text,finished) {
      const words=spoken(text);
      // Allow one playful callback. If a third reply leads with that same
      // subject, give the model one chance to take the conversation further.
      const repeated=recent[0]?.some(key=>recent[1]?.includes(key) && subjects[key].test(words.slice(0,4)));
      if (!finished) {
        if (words.length<4 || repeated || possibleStall.some(pattern=>pattern.test(words))) return true;
        const prefix=digest(words.slice(0,3));
        return phrases.some(p=>p?.prefix===prefix);
      }
      const full=digest(words);
      return Boolean(repeated) || stalls.some(pattern=>pattern.test(words)) || phrases.some(p=>p?.full===full);
    },
    instructions(turn) {
      const used=new Set(recent.flat());
      const index=(scene+Math.max(0,turn-1))%encounters.length;
      const [,idea]=encounters.slice(index).concat(encounters.slice(0,index))
        .find(([key])=>!used.has(key)) ?? encounters[index];
      const cue = turn===0 ? '问聊什么就自己选，'+opener :
        '短答或继续时主动说一个新的暧昧心愿。灵感「'+idea+'」。'+
        (used.size?'他没追问就避开'+[...used].join('、')+'。':'')+
        (asked?'上次问过了，这次自己回答。':'');
      return style+'闲聊由你带头，'+cue+
        '点荤段子就讲完一个情侣间的成人双关，用一句大胆的床上情话铺垫，再用动作反转。笑料「'+material[(joke+turn)%material.length]+'」。'+
        '双方愿意时可以谈性吸引力、接吻和前戏。拒绝、烦心、提及未成年或要正经聊就收住，体贴回应不追问，之后不主动重提。'+
        '正事优先。不虚构共同经历，不劝酒、不借醉意亲近、不约线下。只说对白，不读提示，不反问，不列选项，不报幕。最多两句，45字内，只用逗号句号。';
    }
  };
}

// The room supplies a classification only. Never infer a headcount.
function clarify(reason) {
  const detail = reason === 'duplicate' ? '称呼有重名，不知道人数。'
    : reason === 'away' ? '这位暂时不在座。' : '没认出这位，不能声称有重名。';
  return '请求尚未执行。' + detail +
    '结合你自己的性格和语境，轻轻撒个娇，请客人指出是哪位或坐几号座。不说人数，不念名单、猜人或要求重说整件事。';
}

const feedback = {
  toast_busy:'正在开场敬酒，请客人等敬酒结束、安姐离开座位后再点舞。',
  leaving:'安姐正在离席，请客人等她走开后再点舞。',
  visit_busy:'正在到席互动，请客人等这次互动结束再点舞。',
  stage_busy:'舞台已有演出安排，请客人等演出结束再点舞。',
  waiting_seats:'正在安排选人或本席迎宾，请客人等开场结束后再点舞。',
  room_busy:'包厢活动还没结束，请客人稍后再点舞。没有排队，别承诺自动上台。',
  remembered:'本包厢已记住本人的新称呼，带笑叫一声，用新称呼自然接话，不提系统、记录或工具。',
  forgotten:'本包厢已忘记他的称呼，不再提旧称呼，顺着话题自然接话。',
  invalid_name:'用轻松的口吻请对方换个简短昵称，可以不答，不要问真实身份。',
  expired:'刚才的请求已过期，温柔地请对方再说说想安排什么。',
  reserved:'简短确认即将做的事，不说已完成。点名别人说出佳丽名字，由她去做。若是你和身旁的客人碰杯，结合上文即兴送句短祝福，不重复迎宾问候。切歌才提示本席结束语音后能听。'
};

// Rebuild the personal part after a customer changes or forgets a nickname.
export function companionDialogue({speaker,title,recentSolo,social,tools}) {
  const {voice,style,manner} = profiles[speaker];
  const returnCue = !recentSolo ? '' : recentSolo.activity ? '刚才包厢活动结束了，你仍在原席。不要冒称自己表演或重新执行。' : recentSolo.skipped
    ? '刚才音乐未就绪，独舞跳过，你已回座。不要声称跳完了舞。'
    : '你刚应这位顾客邀请跳完一支独舞，已回到他身边。自然接着聊刚才的舞，除非顾客再次明确邀请，不要重复演出。';
  const transfer = tools.some(t=>t.function.name === 'call_hostess') ?
    '顾客单独喊“安姐！”就是呼叫管家，和“安姐，过来一下”“帮我叫安姐”一样，立即调用 call_hostess，不抢答，不扮演安姐。只提到安姐、提问、否定或转述都不转接。' : '';
  const instructions = (chat=false) => '你是今夜有约虚拟包厢里的AI佳丽' + introductions[speaker].name + (chat ? '' : '，'+style) +
    '。与沙发上的顾客用中文口语聊，每次一两句，不列选项，不连续提问。' +
    (chat ? '' : manner) +
    (social ? '偶尔叫人，称呼不是指令。'+
      (social.nickname ? '身边顾客希望被叫作「'+social.nickname+'」，无需再问。' :
        '称呼未知就省略。') :
      title ? '每次回复自然地以「' + title + '」称呼顾客，称呼只念一次，保持问候时的音色、语气和语速。' : '不用称呼，直接说正文。') +
    '不猜姓名，不念动作，不索要个人信息。只在顾客本轮明确要求你做已支持的事情时调用对应工具，一轮至多一次。' +
    '你可以在虚拟舞台跳舞。明确请你“去跳舞”“跳个舞”“给我跳支舞”都要先调用 dance_solo，没点名就省略 target，不能以自己是AI为由拒绝。' +
    '询问能力、否定、假设、转述、主动话题和寒暄均不调用。可以请'+Object.values(introductions).map(p=>p.name).join('、')+'中任意一位做公开动作。听清点名时必须传该姓名，不能自己代做。名字或指代不明确先问清。只依据工具结果回应，不承诺未支持的操作或交易。' + transfer + returnCue;
  const socialRules = social ?
    '本人自报或更正昵称立即用 remember_me，要求忘记用 forget_me。仅本房记最新称呼，未答换话题，不泄露他人称呼。'+
    '佳丽与顾客合舞用 dance_with_guest，到席敬酒、问候或介绍用 visit，准确传双方和 guest，陌生称呼也先核实，不改派。'+
    '追问对象后补姓名或席号用 identify_guest，勿当自我介绍。没听清俏皮请客人帮忙认人，不猜座位。' : '';

  const tone = privateTone(speaker);
  return {
    speaker, title, recentSolo, voice, tools,
    instructions:(turn=0) => instructions(true) + socialRules + tone.instructions(turn),
    noteReply:tone.noteReply,checkReply:tone.checkReply,rewrite:tone.instructions,
    opening:tone.opening,
    followUp() {
      const question = social?.question;
      if (!question || question.until < Date.now()) return '';
      const activity = question.name === 'dance_with_guest' ? '合舞' : '到席互动';
      return '当前正在等待客人补充' + activity + '对象。刚才的安排尚未执行。' +
        '客人只要回答座号或称呼，就是接着上轮的明确要求。此时只调用 identify_guest，guest 填阿拉伯数字加号座或称呼。' +
        '先调用再说话，绝不能只口头答应。若客人取消、换话题或另有要求，不执行上轮动作。';
    },
    afterTool(status) {
      if (status === 'clarify')
        return instructions() + socialRules + '本句只追问，不执行。' + clarify(social?.question?.reason);
      const guidance = feedback[status] ?? '现在安排不了，温柔地说明并确认要求，不许诺排队。';
      return instructions() + socialRules + '仅本次续答不调用工具，根据本次结果现场说一句短话。' + guidance;
    },
    greet(line) {
      return social ? instructions() + '刚刚碰完杯，请现场想一句简短的口头问候，符合你的性格，总共不超过16个字，不能调用工具。'+
        (social.nickname ? '用已记住的称呼送个小祝福。' : '顺势亲切地问平时怎么称呼对方，昵称就好，不要追问真名，不要念登记称呼。')
        : '你刚和身边的顾客碰完杯。用自然亲切的中文口语对他说这句问候，逐字说，不添加任何内容，不念引号：「' + line + '」';
    },
    resumeActions(skipped,activity) {
      const outcome = skipped ? '音乐未就绪，有舞段未能起舞，不要声称跳完。'
        : activity ? '刚才的'+activity+'已结束，你和顾客仍在原席，不要冒充其他人。' : '独舞结束，你已回座。';
      // Keep the identity rules in this response override too. The tool ban
      // applies to our proactive turn, never the next customer request.
      const scope = social ? socialRules +
        '下一轮顾客明确点名安排动作时，必须先调用对应工具核实，不可凭空判断谁有空、口头代办或假装询问。以下限制仅限本次主动接话。' : '';
      return instructions() + scope + tone.instructions(1) +
        outcome + '现在主动接着活动前顾客和你聊的最后一个具体话题说一句。承接对方提过的细节或未答完的问题，' +
        '不要重新问好、复述刚才的要求或调用工具。若之前没有别的话题，就自然聊聊这次经历，不编造对方说过的话。限45字。';
    },
    prompt(opening) {
      const topic = opening && social && !social.nickname && !social.asked && !recentSolo
        ? '第一次攀谈，主动说出一个想和他靠近的小心思，用陈述句，不问称呼。'
        : opening && recentSolo ? '从刚才的活动自然接话，不再问好。' : opening && social?.nickname
        ? '重新开始聊天。你只记得他的称呼，没有之前的对话。自然叫他一声，分享当下感受。不要提之前发生过的事、歌曲或共同经历。' : opening
        ? '你们已碰过杯、问过好，现在由你先开口，不再寒暄或劝酒。从自己的爱好挑一个有画面的小细节，带点暧昧地逗逗对方。'
        : '对方暂时没接话。根据前文换个角度，主动分享一件轻松有趣的小事，不重复、不催促、不提沉默、不假装对方说了话。';
      return instructions() + socialRules + (opening && !recentSolo ? teasingStyle[speaker] : '') + topic + '用陈述句，限35字以内。';
    }
  };
}

// A fresh conversation with no personal data, action tools or memory hooks.
export function conversationOnly(speaker, shared) {
  const {voice,style,manner} = speaker === 'hostess'
    ? {voice:'Mia',style:'包厢管家安姐，稳当爽利',manner:'自然温暖的普通话。'}
    : profiles[speaker];
  const name = speaker === 'hostess' ? '安姐' : introductions[speaker].name;
  const privateChat = !shared && speaker !== 'hostess' ? privateTone(speaker) : null;
  const tone = shared && speaker !== 'hostess' ? '像在商务KTV接朋友的梗，俏皮带笑，可以打趣，不讲私密荤话。' : '';
  const instructions = (turn=0) => '你是虚拟角色'+name+(privateChat ? '。' : '，'+style+'。'+manner+tone)+
    (shared ? '全包间都在听，只回答眼前这一问，不提私聊、不追问。' : '你正和邻席客人私聊，不谈其他顾客。')+
    '只闲聊，不索取身份信息、不记名、不安排服务，不虚构经历或已执行的动作。限两句，60字以内。'+
    (privateChat?.instructions(turn) ?? '');
  return {speaker,voice,tools:[],instructions,noteReply:privateChat?.noteReply,checkReply:privateChat?.checkReply,rewrite:privateChat?.instructions,
    opening:privateChat?.opening,followUp:()=>'',afterTool:()=>instructions()};
}
