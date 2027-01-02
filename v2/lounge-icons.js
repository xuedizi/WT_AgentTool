// Decorative strokes only. The control's text provides its accessible name.
const bulb = 'M9 16c0-3-3-3.4-3-7a6 6 0 1 1 12 0c0 3.6-3 4-3 7ZM10 19h4m-3 3h2';
const paths = {
  more: 'M5 12h.2m6.7 0h.2m6.7 0h.2',
  view: 'M5 6h3l1.5-2h5L16 6h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  recenter: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM12 2v4m0 12v4M2 12h4m12 0h4M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  light: bulb,
  warmLight: bulb + 'M2 9h1.5M20.5 9H22M4 2l1 1M19 3l1-1M4 16l1-1m14 0 1 1',
  mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v3m-3 0h6',
  micOff: 'M3 3l18 18M9 5a3 3 0 0 1 6 1v5M9 9v2a3 3 0 0 0 4 2.8M5 10v1a7 7 0 0 0 11.8 5M19 10v1q0 1.4-.5 2.6M12 18v3m-3 0h6',
  talk: 'M7 4h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-6l-5 3v-3a4 4 0 0 1-3-4V8a4 4 0 0 1 4-4ZM8 11h.2m3.7 0h.2m3.7 0h.2',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v5M12 7.5v.25',
  fullscreen: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  restore: 'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5',
  room: 'M3 10 12 3l9 7M5 9v11h14V9M10 20v-6h4v6',
  bell: 'M2 18h20M4 15a8 8 0 1 1 16 0H4ZM12 7V4m-2 0h4',
  stage: 'M3 4h18v16H3zM9 4c0 6-2 9-6 10 2 0 3 2 4 6M15 4c0 6 2 9 6 10-2 0-3 2-4 6',
  games: 'M8 6h8q4 0 5 5l1 6c.4 3-2 4-4 2l-3-3H9l-3 3c-2 2-4.4 1-4-2l1-6q1-5 5-5ZM6 11h4M8 9v4m7-1h.25M18 10h.25',
  invite: 'M14 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm3 4h7m-3.5-3.5v7',
  leave: 'M11 4H4v16h7M9 12h12m-4-4 4 4-4 4',
  music: 'M9 17V5l12-2v12M9 17a3.5 3 0 1 1-7 0 3.5 3 0 0 1 7 0Zm12-2a3.5 3 0 1 1-7 0 3.5 3 0 0 1 7 0ZM9 9l12-2',
  mix: 'M3 8h4m4 0h10M3 16h10m4 0h4M7 8a2 2 0 1 0 4 0 2 2 0 0 0-4 0Zm6 8a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z',
  skip: 'M5 5v14l10-7zM18 5v14',
  dice: 'M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4ZM7.5 7.5h.4M16 16h.4M12 12h.4M7.5 16h.4M16 7.5h.4',
  fingers: 'M7 14V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-12 5l-4-6q-1-4 2-2Z',
  bull: 'M3 4q0 6 7 6h4q7 0 7-6 2 6-3 9l-2 6q-4 4-8 0l-2-6Q1 10 3 4Zm6 10 1 1m5-1-1 1',
  truth: 'M12 21 4 13C-2 5 7 0 12 7c5-7 14-2 8 6Z',
  king: 'M5 16 3 6l5 4 4-7 4 7 5-4-2 10ZM6 20h12'
};

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'lounge-icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
