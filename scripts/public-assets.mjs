import { aiEntries } from '../src/aigirl.js';
import { readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { validateAssets } from '../src/scene-assets.js';
import { backgroundTracks } from '../src/background-catalog.js';
import { introductions, tracks, hostessLines } from '../src/lounge-program.js';
import {nameAssets} from '../src/name-assets.js';
export {nameAssets};
const companionAssets = new Set(Object.keys(introductions).flatMap(id => [
  ...(introductions[id].localSpeech ? [] : ['voices/iris/intro-' + id + '.mp3']), 'portraits/' + id + '.png'
]));
const danceAssets = new Set(tracks.map(track => track.audioAsset.slice('/assets/'.length)));
const hostessAssets = new Set(Object.keys(hostessLines).map(clip => 'voices/iris/' + clip + '.mp3'));
const backgroundAssets = new Set(backgroundTracks.map(track => 'music/background/' + track.id + '.mp3'));
export const sourceFiles = [
  'aigirl.js',
  'babylon-avatar.js',
  'babylon-renderer.js',
  'babylon-world.js',
  'changle-hall.js',
  'character-motion.js',
  'background-catalog.js',
  'background-player.js',
  'background-timeline.js',
  'engine-loader.js',
  'environment-details.js',
  'environment-style.js',
  'games/catalog.js',
  'games/packages/dice067/rules.js',
  'geometry.js',
  'journey.js',
  'lounge-program.js',
  'name-assets.js',
  'rocketbox-rig.js',
  'room-capacity.js',
  'room-client.js',
  'room-roles.js',
  'scene-assets.js',
  'scene-layout.js',
  'voice.js',
  'speaker-activity.js',
  'sofa.js',
  'world.js'
];
export const v2Files = [
  'style.css',
  'app.js',
  'portraits.js',
  'lounge.js',
  'lounge-icons.js',
  'party.js',
  'member-list.js',
  'mesh-voice.js',
  'voice-transport.js',
  'livekit-voice.js',
  'mesh-ice.js',
  'companion-speech.js',
  'guest-address.js',
  'sofa-chat.js',
  'sofa-voice.js',
  'offer-voice.js',
  'voice-entry.js',
  'room-voice.js',
  'room-audio.js',
  'voice-panel.js',
  'role-names.js',
  'name-worker.js',
  'name-features.js',
  'name-spotter.js',
  'sofa-mic.js',
  'hostess-wake.js',
  'wake-word.js',
  'sound-check.js',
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
  'scene-props.js',
  'table-service.js',
  'beer-case.js',
  'arrival-decor.js',
  'arrival-finishes.js',
  'night-street.js',
  'street-art.js',
  'city-taxi.js',
  'duet-motion.js',
  'beibei-dance.js',
  'dress-toss.js',
  'toast-motion.js'
];
export const vendorFiles = [...Object.keys(nameAssets), 'babylon-8.0.0.js', 'babylon-loaders-8.0.0.js', 'BABYLON-LICENSE.txt'];
// The public checkout omits the entire invited-only set. A partial copy
// indicates an incomplete import, not permission to mask missing files.
export async function readRuntimeManifest(root, {requireInvited=false}={}) {
  const manifest = validateAssets(JSON.parse(await readFile(join(root, 'assets/scene.json'), 'utf8')));
  const ids = aiEntries.map(([id]) => id);
  const declared = ids.filter(id => manifest.characters?.[id]);
  // A scene without AiGirl roles needs no optional files. A built public
  // scene records the omitted IDs, so it cannot pass the release check.
  if (!declared.length) {
    if (requireInvited && manifest.standins?.length) throw Error('受邀发布不允许替身清单');
    return manifest;
  }
  if (declared.length !== ids.length) throw Error('受邀角色清单不完整');
  const files = ids.flatMap(id => [manifest.characters[id].url, 'assets/portraits/'+id+'.png']);
  const present = await Promise.all(files.map(async file => {
    const info = await lstat(join(root, file)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (info && (!info.isFile() || !info.size)) throw Error('无效的受邀素材 '+file);
    return Boolean(info);
  }));
  if (present.every(Boolean)) return manifest;
  if (requireInvited || present.some(Boolean)) throw Error('受邀角色素材不完整，缺少 '+files.filter((_,i)=>!present[i]).join(', '));
  for (const id of ids) delete manifest.characters[id];
  manifest.standins = ids;
  return manifest;
}

export async function readPublishedModels(root, runtime) {
  const manifest = runtime ?? await readRuntimeManifest(root);
  const models = Object.values(manifest.characters ?? {});
  if (manifest.venue) models.push(manifest.venue);
  return new Set(models.flatMap(model => [model.url,model.delivery].filter(Boolean).map(url=>url.slice('./assets/'.length))));
}

export const assetFile = (path, models) =>
  backgroundAssets.has(path) ||
  hostessAssets.has(path) ||
  companionAssets.has(path) ||
  /^portraits\/(suit|casual|street)\.jpg$/.test(path) ||
  danceAssets.has(path) ||
  /^voices\/greeting\/[1-4]\.mp3$/.test(path) ||
  /^voices\/iris\/(roll|open|bid-[1-9]\d?-[1-6])\.mp3$/.test(path) ||
  path === 'venues/changle-weiyang.jpg' ||
  path === 'scene.json' ||
  path === 'LICENSES.txt' ||
  /^textures\/[a-zA-Z0-9_-]+\.png$/.test(path) ||
  Boolean(models?.has(path));
export const publicAsset = (path, models) =>
  (path.startsWith('/assets/') && assetFile(path.slice(8), models)) ||
  (path.startsWith('/vendor/') && vendorFiles.includes(path.slice(8)));
