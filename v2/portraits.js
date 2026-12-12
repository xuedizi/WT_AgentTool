// Original full-length outfit illustrations, sharing the same scale for each guest.
export const outfits = { suit: '商务西装', casual: '都市休闲', street: '潮流街头' };

export function portrait(id) {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 390;
  canvas.className = 'portrait';
  canvas.setAttribute('aria-hidden', 'true');
  const c = canvas.getContext('2d');
  if (!c) return canvas;
  c.scale(2, 2);
  const suit = id === 'suit',
    street = id === 'street';
  const skin = street ? '#b87958' : suit ? '#d09a78' : '#e2ae88';
  const jacket = suit ? '#302e3b' : street ? '#b56040' : '#bdb497';
  const shade = suit ? '#44404d' : street ? '#d08052' : '#e2d4ad';
  function fill(color, path) {
    c.fillStyle = color;
    c.fill(new Path2D(path));
  }
  const gradient = c.createLinearGradient(0, 0, 120, 195);
  gradient.addColorStop(0, suit ? '#9a8481' : street ? '#93726f' : '#919487');
  gradient.addColorStop(1, '#49454a');
  c.fillStyle = gradient;
  c.fillRect(0, 0, 120, 195);
  fill('#322c333b', 'M24 181 Q24 173 60 173 Q96 173 96 181 Q93 188 54 187 Q29 187 24 181Z');
  fill(
    street ? '#49483f' : suit ? '#302d35' : '#4c5961',
    street
      ? 'M40 97 L80 97 84 132 80 172 64 173 60 130 55 171 39 171 36 136Z'
      : 'M43 97 L77 97 77 133 74 174 63 174 60 126 54 174 43 174 42 132Z'
  );
  fill(
    street ? '#e7d1ae' : '#292730',
    'M42 171 L55 171 55 179 Q52 182 34 180 Q32 177 42 171 M63 171 L77 171 Q79 175 85 177 L85 181 63 181Z'
  );
  fill(
    jacket,
    'M50 53 L39 57 Q35 58 33 65 L25 99 32 104 45 77 42 104 Q58 110 79 104 L76 76 86 102 94 98 86 64 Q84 57 72 55 L67 52Z'
  );
  fill(
    skin,
    'M26 96 L33 100 32 108 Q28 114 26 106 Q21 104 26 96 M85 99 L92 95 Q97 102 94 107 Q92 113 88 107Z'
  );
  fill(
    shade,
    suit
      ? 'M48 55 L52 53 60 82 46 69 50 65 45 63Z M68 53 L76 58 71 67 74 69 61 83Z'
      : street
        ? 'M46 55 Q45 44 60 47 Q76 45 76 55 L68 67 60 72 48 63Z M47 90 L71 90 76 99 44 99Z'
        : 'M46 56 L54 53 60 62 54 67Z M68 53 L74 57 67 67 61 62Z M44 73 L54 74 54 80 44 79Z'
  );
  if (suit) {
    fill('#e8d9c5', 'M52 53 L67 53 60 82Z');
    fill('#a75b58', 'M57 57 L63 57 61 61 62 71 60 77 57 69 59 61Z');
  }
  fill(
    skin,
    'M54 43 L66 43 67 54 Q61 60 53 53Z M47 28 Q45 14 60 15 Q75 15 73 32 L71 41 64 48 Q60 51 54 46 L49 40Z'
  );
  fill(
    '#392d2e',
    street
      ? 'M46 31 Q42 23 46 18 Q47 8 61 9 Q77 9 76 24 L85 28 Q79 31 69 28 L49 28 49 34Z'
      : suit
        ? 'M46 33 Q42 23 46 17 Q48 11 55 12 Q65 6 72 14 Q78 18 73 33 L69 23 Q57 30 50 24 L49 35Z'
        : 'M46 34 Q39 29 44 23 Q41 14 50 16 Q51 7 59 12 Q65 6 70 13 Q80 12 76 21 Q79 27 72 33 L69 24 Q63 29 60 25 Q56 30 51 26 L49 36Z'
  );
  fill('#62433d', 'M52 33 L56 33 56 34 52 34Z M64 33 L68 33 68 34 64 34Z M57 42 Q60 43 64 41 Q61 45 57 42Z');
  return canvas;
}
