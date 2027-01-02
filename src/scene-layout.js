import { ARRIVAL_ROUTE, LINEUP, LOUNGE_SEATS } from './journey.js';
import { ROOM_CAPACITY } from './room-capacity.js';

const threshold = [3.83, 0, -3.16];

export const defaultLayout = {
  entrance: [4.15, 0, -4.95], threshold,
  arrivalRoute: [...ARRIVAL_ROUTE.slice(0, -2), threshold, ARRIVAL_ROUTE[ARRIVAL_ROUTE.length - 1]], entryAisle: [2.65, 0, -1.45],
  stage: [0, 0, -1.85], consolePerformer: [-4.18, 0, -2.23],
  consoleScreen: [-4.43, 1.34, -2.85], consoleAisle: [-2.75, 0, -1.76],
  lineup: LINEUP, seats: LOUNGE_SEATS, tableFocus: [0, 1.02, 0.58],
  leftAisleX: -2.65, rightAisleX: 2.65, frontAisleZ: -1.45, rearAisleZ: 2.12
};

const vector = (value, length) => Array.isArray(value) &&
  value.length === length && value.every(Number.isFinite);
const points = value => Array.isArray(value) && value.every(p => vector(p, 3));
const seat = value => value && vector(value.guest, 2) && vector(value.companion, 2) &&
  Number.isFinite(value.angle) && (value.seatY === undefined || Number.isFinite(value.seatY)) && (value.approach === undefined || points(value.approach));

export function validateLayout(layout) {
  if (!layout || typeof layout !== 'object' || Array.isArray(layout)) throw Error('场景布局无效');
  for (const [key, value] of Object.entries(layout)) {
    let valid;
    if (key === 'seats') valid = Array.isArray(value) && value.length === ROOM_CAPACITY && value.every(seat);
    else if (key === 'lineup') valid = points(value) && value.length === LINEUP.length;
    else if (key === 'arrivalRoute') valid = points(value) && value.length >= 4;
    else if (!Object.prototype.hasOwnProperty.call(defaultLayout, key)) valid = false;
    else if (typeof defaultLayout[key] === 'number') valid = Number.isFinite(value);
    else valid = vector(value, 3);
    if (!valid) throw Error('场景布局字段无效：' + key);
  }
}

// Use the full canvas aspect to distinguish portrait phones from the narrow
// center column between desktop rails. Keep just the table rim in portrait.
export function choiceFraming(aspect, visibleFraction = 1, compact = visibleFraction === 1) {
  const portrait = compact && aspect < 1;
  // Fit the four shoulders across the canvas on phones, between the rails on desktop.
  // As the vertical field narrows, move back just enough to retain the table lip.
  const distance = portrait ? 1.805 + 1.56 * Math.max(.36, aspect) : 1.9 + 1.12 * aspect * visibleFraction;
  return {visibleAspect: aspect * visibleFraction, distance: Math.min(portrait ? 3.13 : 3.08, distance), halfWidth: portrait ? 1.46 * visibleFraction : 1.92,
    eyeHeight: 1.56, height: portrait ? 1.12 : 1.06,
    // Leave space for the shoes above the reply bar in a short viewport.
    stepDrop: Math.min(.16, Math.max(0, (aspect - .56) * .75))};
}

// The street and stairwell use the original coordinates. The moon gate opens
// into an independent interior in the GLB's local metre coordinates.
const hallSeats = Array.from({length: ROOM_CAPACITY}, (_, i) => {
  const side = i % 2 ? 1 : -1;
  const z = 10.22 - Math.floor(i / 2) * 4.13;
  return {
    guest: [side * 5.03, z + .46], companion: [side * 5.03, z - .46],
    angle: side * Math.PI / 2, seatY: .23,
    // Each table is 2.66 m long. Walk around its end, then along the sofa.
    approach: [[side * 1.86, 0, z + 1.67], [side * 4.24, 0, z + 1.67]]
  };
});

export const changleLayout = {
  ...defaultLayout, hall: true, seats: hallSeats,
  entrance: [2.8, 0, 19.8], threshold: [.86, 0, 15.4], entryAisle: [.6, 0, 12.4],
  lineup: [[-1.12, 0, 6], [0, 0, 6], [1.12, 0, 6]],
  // Floor level midway between the first and last sofa pairs (z = 10.22 and -6.30).
  stage: [0, 0, 1.96], consoleScreen: [-4.81, 1.34, -9.29],
  consolePerformer: [-4.55, 0, -8.67], consoleAisle: [-1.75, 0, -8.76],
  tableFocus: [0, 3.7, -13.8],
  tray: [-3.22, .81, 12.86]
};

export function resolveLayout(manifest) {
  const base = manifest.venue?.preset === 'changle-weiyang' ? changleLayout : defaultLayout;
  return { ...base, ...manifest.layout };
}
