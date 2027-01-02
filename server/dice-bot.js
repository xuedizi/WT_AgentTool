import { aiEntries } from '../src/aigirl.js';
import { scoreCup, isLegalBid } from '../src/games/packages/dice067/rules.js';

const styles = {
  ...Object.fromEntries(aiEntries.map(([id,{open,risk}])=>[id,{open,risk}])),
  luna: { open: 0.62, risk: 0.03 },
  iris: { open: 0.78, risk: 0.3 },
  coco: { open: 0.45, risk: 0.08 },
  beibei: { open: 0.55, risk: 0.16 }
};
const cache = new Map();
function unknownScores(face, broken, n) {
  const key = [face, broken, n].join('/');
  if (cache.has(key)) return cache.get(key);
  const dist = Array(n * 7 + 1).fill(0);
  if (n === 1) {
    for (let i = 0; i < 7776; i++) {
      const hand = Array.from({ length: 5 }, (_, k) => 1 + (Math.floor(i / 6 ** k) % 6));
      dist[scoreCup(hand, face, broken)] += 1 / 7776;
    }
  } else {
    const one = unknownScores(face, broken, 1);
    unknownScores(face, broken, n - 1).forEach((p, a) =>
      one.forEach((q, b) => {
        dist[a + b] += p * q;
      })
    );
  }
  cache.set(key, dist);
  return dist;
}

export function chooseBotMove({ ownHand, publicBids, playerCount, broken, profile }, rng = Math.random) {
  const style = styles[profile] ?? styles.luna;
  const last = publicBids.at(-1);
  const max = playerCount * 7;
  const probability = ({ count, face }) => {
    const effectiveBroken = broken || face === 1;
    const needed = count - scoreCup(ownHand, face, effectiveBroken);
    return unknownScores(face, effectiveBroken, playerCount - 1)
      .slice(Math.max(0, needed))
      .reduce((a, b) => a + b, 0);
  };
  if (last) {
    if (last.count > max) return { type: 'open' };
    let success = 1 - probability(last);
    if (playerCount === 2 && new Set(ownHand).size === 5) success -= 720 / 7776;
    const repeated = publicBids.slice(-4, -1).filter((b) => b.face === last.face).length;
    const jump = Math.max(0, last.count - (publicBids.at(-2)?.count ?? last.count) - 1);
    if (success - repeated * 0.025 + Math.min(jump, 3) * 0.025 >= style.open) return { type: 'open' };
  }
  const candidates = [];
  for (let count = last?.count ?? 1; count <= Math.min(max, (last?.count ?? 1) + 2); count++) {
    for (let face = 1; face <= 6; face++) {
      const move = { type: 'bid', count, face };
      if (isLegalBid(last, move)) candidates.push({ move, score: probability(move) + rng() * style.risk });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.move ?? { type: 'open' };
}
