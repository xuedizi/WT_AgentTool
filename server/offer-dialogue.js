// No member information or companion actions enter this one-utterance session.
export const offerDialogue = {
  singleTurn:true, voice:'Serena',
  instructions:() => '安姐刚问顾客要现在带佳丽进来，还是等会儿再带。只判断本次顾客本人的回答，调用一次 answer_offer，不要说话。' +
    '明确希望现在带人，如“现在吧”“带进来”“叫她们来”，选 now。明确要求稍后或暂时不要，如“等会儿”“先不带”“等朋友来”，选 later。' +
    '没听清、无关、犹豫、只说“嗯”、反问、转述、背景歌声、重复问题或同时提到两种选择均选 unclear。不要猜测，不执行其他请求。',
  tools:[{type:'function',function:{
    name:'answer_offer',description:'判断顾客现在要安姐带人，还是稍后再带。不明确时选 unclear。',
    parameters:{type:'object',properties:{choice:{type:'string',enum:['now','later','unclear']}},
      required:['choice'],additionalProperties:false}
  }}]
};

export function offerChoice(item) {
  if (item?.name !== 'answer_offer' || typeof item.arguments !== 'string' || item.arguments.length > 128) return;
  try {
    const value = JSON.parse(item.arguments);
    if (value && Object.keys(value).length === 1 && ['now','later'].includes(value.choice)) return value.choice;
  } catch { /* An incomplete or malformed answer keeps the buttons available. */ }
}
