export const games = {
  fingers: {
    title: '十五二十',
    min: 2,
    max: 2,
    rules: '双方暗出 0、5 或 10。叫拳者猜总数，猜错换人，连中两次获胜。'
  },
  bull: {
    title: '五骰牛牛',
    min: 2,
    max: 8,
    rules: '五骰选三凑十，余两骰取个位，零为牛牛。同牛比从大到小的骰点，可并列。'
  },
  truth: {
    title: '真心话大冒险',
    min: 2,
    max: 10,
    rules: '转瓶随机选一人，选真心话或大冒险。可换一次题，随时跳过。'
  },
  king: {
    title: '国王游戏',
    min: 3,
    max: 10,
    rules: '随机发身份牌，国王指定一个号码和任务。仅揭晓被点到的人，可换题或跳过。'
  }
};
export const gestures = ['双拳', '一掌一拳', '双掌'];
