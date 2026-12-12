import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateAssets } from '../src/scene-assets.js';
import { backgroundTracks } from '../src/background-catalog.js';
import { introductions, tracks, hostessLines } from '../src/lounge-program.js';
const companionAssets = new Set(Object.keys(introductions).flatMap(id => [
  'voices/iris/intro-' + id + '.mp3', 'portraits/' + id + '.png'
]));
const danceAssets = new Set(tracks.map(track => track.audioAsset.slice('/assets/'.length)));
const hostessAssets = new Set(Object.keys(hostessLines).map(clip => 'voices/iris/' + clip + '.mp3'));
const backgroundAssets = new Set(backgroundTracks.map(track => 'music/background/' + track.id + '.mp3'));
export const sourceFiles = [
  'babylon-avatar.js',
  'babylon-renderer.js',
  'babylon-world.js',
  'changle-hall.js',
  'background-catalog.js',
  'background-player.js',
  'background-timeline.js',
  'engine-loader.js',
  'environment-details.js',
  'environment-style.js',
  'games/packages/dice067/rules.js',
  'geometry.js',
  'journey.js',
  'lounge-program.js',
  'rocketbox-rig.js',
  'room-capacity.js',
  'room-client.js',
  'scene-assets.js',
  'scene-layout.js',
  'voice.js',
  'world.js'
];
export const v2Files = [
  'style.css',
  'app.js',
  'portraits.js',
  'lounge.js',
  'companion-speech.js',
  'dice.js',
  'dice.css',
  'voice.js',
  'scene.js',
  'scene-engine.js',
  'babylon-adapter.js',
  'show-player.js',
  'show-phase.js',
  'scene-camera.js',
  'scene-frame.js',
  'scene-props.js'
];
export const vendorFiles = ['babylon-8.0.0.js', 'babylon-loaders-8.0.0.js', 'BABYLON-LICENSE.txt'];
export async function readPublishedModels(root) {
  const manifest = validateAssets(JSON.parse(await readFile(join(root, 'assets/scene.json'), 'utf8')));
  const models = Object.values(manifest.characters ?? {});
  if (manifest.venue) models.push(manifest.venue);
  return new Set(models.map(model => model.url.slice('./assets/'.length)));
}

export const assetFile = (path, models) =>
  backgroundAssets.has(path) ||
  hostessAssets.has(path) ||
  companionAssets.has(path) ||
  danceAssets.has(path) ||
  /^voices\/iris\/(roll|open|bid-[1-9]\d?-[1-6])\.mp3$/.test(path) ||
  path === 'venues/changle-weiyang.jpg' ||
  path === 'scene.json' ||
  path === 'LICENSES.txt' ||
  /^textures\/[a-zA-Z0-9_-]+\.png$/.test(path) ||
  Boolean(models?.has(path));
export const publicAsset = (path, models) =>
  (path.startsWith('/assets/') && assetFile(path.slice(8), models)) ||
  (path.startsWith('/vendor/') && vendorFiles.includes(path.slice(8)));
