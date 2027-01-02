import { introductions } from '../src/lounge-program.js';
import { games } from '../src/games/catalog.js';
import { backgroundTracks } from '../src/background-catalog.js';
import { backgroundAt } from '../src/background-timeline.js';

const names = new Map(Object.entries(introductions).map(([id, role]) => [role.name,id]));
const string = (description, values) => ({type:'string',description,...(values && {enum:values})});
// Keep names open in the schema so the model can report an absent person without
// being forced to substitute another companion. Only exact catalog names execute.
const target = string('顾客明确点名时必填原名。没点名省略，表示你自己。');
const others = {type:'array',description:'同时明确点名的其余佳丽姓名，不含第一位。',items:{type:'string'}};
const gameTitles = new Map([['067','dice'], ...Object.entries(games).map(([id,g])=>[g.title,id])]);
const actions = new Map();
function define(name, description, properties, required = []) {
  actions.set(name,{name,description,parameters:{type:'object',properties,required,additionalProperties:false}});
}
define('dance_solo','实时申请一人独舞。每次明确邀请都要重新调用，包括上次忙碌后再次说“你去跳舞”。“给我跳支舞”由你跳，“请可可去跳舞”必须指定可可。有同舞顾客时必须使用 dance_with_guest。',{target});
define('dance_group','请多位佳丽依次上台轮舞。全员轮舞省略名单，指定多人时填写全部姓名。不能同时齐舞。',
  {targets:{...others,description:'指定轮舞的所有姓名，至少两人。'}});
const guest = string('一起互动的真人顾客。照录所说的称呼；本人填我；明确说几号座才转成阿拉伯数字加号座。听不清填那位，不能猜。');
define('remember_me','仅当本人主动告知或纠正自己希望被怎样称呼时，记住本人的昵称。不可替别人命名，不从称呼他人的话中提取。',{nickname:string('原样保留顾客自称的昵称，保留敬称，不加后缀')},['nickname']);
define('forget_me','本人明确要求忘掉自己的称呼时调用。',{});
define('dance_with_guest','明确请佳丽和一位真人顾客同台跳舞。不要把一起跳舞当独舞。',{target,guest},['guest']);
define('identify_guest','上轮要求未能确定顾客，顾客现在只补充了名字或座号时接着刚才的请求办理。',{guest},['guest']);
define('visit','请佳丽面向顾客做一次公开互动，敬酒、干杯、碰杯用敬酒。介绍自己用自我介绍。',
  {target,guest,activity:string('互动内容',['敬酒','打招呼','自我介绍'])},['activity']);
define('play_game','明确要求和佳丽开一局游戏。摇骰子、吹牛骰用067，划拳用十五二十。国王游戏至少两位佳丽，十五二十只能一位。',
  {target,others,game:string('游戏名',[...gameTitles.keys()]),all:{type:'boolean',description:'明确要求所有在座佳丽一起玩时才为真。'}},['game']);
define('change_music','请切换包厢背景音乐。指定曲名时照录，不能唱歌或排麦。',
  {target,song:string('上一首、下一首、换一首或原曲名')},['song']);
define('end_chat','顾客明确要求停止本席语音聊天、关闭本席AI麦克风。',{});

// Both client generations share these schemas. An adapter must not mutate
// a definition used for validation or change another call's tool surface.
export function freezeSchema(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeSchema(child);
    Object.freeze(value);
  }
  return value;
}
export const companionTools = freezeSchema(Array.from(actions.values(), fn => ({type:'function',function:fn})));
const socialOnly = new Set(['remember_me','forget_me','dance_with_guest','identify_guest']);
const legacyTools = Object.freeze(companionTools.filter(tool => !socialOnly.has(tool.function.name)));
define('call_hostess','顾客单独喊“安姐”或明确请安姐过来。提到她、转述、否定、询问均不转接。',
  {words:string('逐字照录这一整句呼叫，不概括，不删字。')},['words']);
const withHostess = freezeSchema([...companionTools,{type:'function',function:actions.get('call_hostess')}]);
export const toolsForCall = (socialEnabled,transfer) => socialEnabled ? (transfer ? withHostess : companionTools) : legacyTools;

function valid(value, schema) {
  if (schema.type === 'array') return Array.isArray(value) && value.length <= names.size &&
    value.every(item => valid(item,schema.items));
  if (typeof value !== schema.type) return false;
  if (typeof value === 'string' && (!value.trim() || value.length > 100)) return false;
  return !schema.enum || schema.enum.includes(value);
}

export function toolArguments(item, declaration) {
  if (!declaration || typeof item.arguments !== 'string' || item.arguments.length > 1024) return;
  let args;
  try { args = JSON.parse(item.arguments); } catch { return; }
  const {properties,required} = declaration.parameters;
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      required.some(key => !Object.hasOwn(args,key)) ||
      Object.entries(args).some(([key,value]) => !Object.hasOwn(properties,key) || !valid(value,properties[key]))) return;
  return args;
}

export function prepareAction(item, {operations,round,speaker,endChat,social,transfer}) {
  let args = toolArguments(item,actions.get(item.name));
  if (!args) return;
  if (item.name === 'call_hostess') {
    const words = args.words.replace(/[\s，、。！？!?,.]/gu,'');
    if (!transfer || !/^(?:安姐(?:请?过来(?:一下|下)?|来一下)?|(?:帮我|麻烦你)?(?:叫|请)(?:一下)?安姐(?:过来(?:一下)?)?)$/.test(words)) return;
    return {result:transfer()};
  }
  if (item.name === 'end_chat') return {execute:endChat,cancel() {}};
  let name = item.name;
  if (name === 'remember_me' || name === 'forget_me') {
    if (!social) return;
    const nickname = name === 'forget_me' ? null : args.nickname;
    if (!operations.setNickname?.(nickname)) return {result:{status:'invalid_name'}};
    social.nickname = nickname;
    social.question = null;
    return {result:{status:nickname ? 'remembered' : 'forgotten'}};
  }
  if (name === 'identify_guest') {
    const pending = social?.question;
    if (!pending || pending.until < Date.now()) return {result:{status:'expired'}};
    name = pending.name;
    args = {...pending.args,guest:args.guest};
  }
  if (args.guest && !social) return;
  if (social) social.question = null;
  const action = operations.reserveAction?.(round,speaker,name,args);
  if (action?.result?.status === 'clarify' && social) {
    const {guest,...rest} = args;
    social.question = {name,args:rest,reason:action.result.reason,until:Date.now()+45000};
  }
  return action;
}

// Translate catalog labels to server commands using only the authenticated view.
// Neither member ids nor private game data are exposed to the provider.
export function companionCommand(view, name, args, recipient) {
  const {self,sofa,members} = view;
  const present = members.filter(m => m.journey === 'seated' && m.companionId).map(m => m.companionId);
  const target = args.target === undefined ? self.companionId : names.get(args.target);
  if (!present.includes(target)) return;
  const round = sofa.id;
  const selected = ids => ids.every(id => present.includes(id)) && new Set(ids).size === ids.length;
  switch (name) {
    case 'dance_with_guest': return recipient && {type:'show.duet',payload:{round,target,recipient}};
    case 'dance_solo': return {type:'show.solo',payload:{round,target}};
    case 'dance_group': {
      const cast = args.targets ? args.targets.map(n => names.get(n)) : present;
      if (cast.length >= 2 && selected(cast)) return {type:'show.rotation',payload:{round,cast}};
      break;
    }
    case 'visit': return {type:'companion.visit',payload:{round,target,activity:args.activity,...(recipient && {recipient})}};
    case 'play_game': {
      if (args.all && (args.target || args.others?.length)) return;
      const cast = args.all ? present : [target,...(args.others ?? []).map(n => names.get(n))];
      const kind = gameTitles.get(args.game);
      const {min,max} = kind === 'dice' ? {min:2,max:10} : games[kind];
      if (!selected(cast) || cast.length+1 < min || cast.length+1 > max) return;
      const players = [self.memberId,...cast];
      return kind === 'dice' ? {type:'dice.start',payload:{players}} : {type:'game.start',payload:{kind,players}};
    }
    case 'change_music': {
      return musicCommand(view,args.song);
    }
  }
}

export function musicCommand(view,song) {
  const current = backgroundAt(view.background,view.serverTime)?.track;
  const i = backgroundTracks.indexOf(current);
  const delta = {'上一首':-1,'下一首':1,'换一首':1}[song];
  const track = typeof delta === 'number' && i >= 0
    ? backgroundTracks[(i + delta + backgroundTracks.length) % backgroundTracks.length]
    : backgroundTracks.find(t => t.title.toLowerCase() === song.toLowerCase());
  if (track) return {type:'background.select',payload:{trackId:track.id}};
}
