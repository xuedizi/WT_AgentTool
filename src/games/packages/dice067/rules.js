export function scoreCup(hand, face, broken) {
  const distinct = new Set(hand);
  if (distinct.size === 5) return 0;
  if (distinct.size === 1) return hand[0] === face || (!broken && hand[0] === 1) ? 7 : 0;
  if (!broken && distinct.size === 2 && distinct.has(1)) return distinct.has(face) && face !== 1 ? 6 : 0;
  return hand.filter((die) => die === face || (!broken && die === 1)).length;
}

export function isLegalBid(previous, next) {
  if (
    !Number.isSafeInteger(next?.count) ||
    next.count < 1 ||
    !Number.isInteger(next.face) ||
    next.face < 1 ||
    next.face > 6
  )
    return false;
  return (
    !previous || next.count > previous.count || (next.count === previous.count && next.face > previous.face)
  );
}

export function cupKind(hand, broken) {
  const distinct = new Set(hand);
  if (distinct.size === 5) return '顺子';
  if (distinct.size === 1) return '纯豹子';
  if (!broken && distinct.size === 2 && distinct.has(1)) return '假豹子';
  return '普通骰型';
}

export function settle067(hands, lastBid, opener, broken) {
  const { count, face, actor } = lastBid;
  const cups = Object.entries(hands).map(([id, hand]) => ({
    id,
    hand: [...hand],
    kind: cupKind(hand, broken),
    contribution: scoreCup(hand, face, broken)
  }));
  const scores = Object.fromEntries(cups.map((cup) => [cup.id, cup.contribution]));
  const total = cups.reduce((sum, cup) => sum + cup.contribution, 0);
  const doubleStraight = cups.length === 2 && cups.every((cup) => cup.kind === '顺子');
  const losers = [doubleStraight || total >= count ? opener : actor];
  const reason = doubleStraight
    ? '双方都是顺子，先开者输'
    : `实际有 ${total} 个 ${face}，${total >= count ? '达到叫牌数量，开牌者输' : '少于叫牌数量，叫牌者输'}`;
  return { cups, scores, total, losers, reason };
}
