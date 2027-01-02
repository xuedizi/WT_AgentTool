// Shared by the local detector, static server and delivery checks.
export const nameAssets = {
  'kws-LICENSE.txt': 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'kws-decoder.onnx': 'bb3d8640cc6a495088707173bc1707a8a4ffe014594fc9adcba8389e27d0339f',
  'kws-encoder.onnx': '017af32f2c0138f931d05fbc009ee864295e910aff304f77d2f563815fc834fb',
  'kws-joiner.onnx': 'd990f5b67ae9d740048709f5d5f3e777af442061896a8322d5c3ab3ec480f3cb',
  'kws-tokens.txt': '72316508d9119696145abc6f1f8cdc46287535c34e5ce7e595f845cb1499cf2e',
  'ort-LICENSE.txt': '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c',
  'ort-ThirdPartyNotices.txt': 'e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc',
  'ort-wasm-simd-threaded.mjs': '30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8',
  'ort-wasm-simd-threaded.wasm': '71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4',
  'ort.wasm.min.mjs': '6ef726f355b791129f7ddf3f62e7877a16b9b777abe87004b8ab306e6b9cf265'
};

export const nameRuntimeFiles=Object.keys(nameAssets).filter(file=>
  !file.endsWith('.txt') || file==='kws-tokens.txt');

export function nameAssetPath(file) {
  if (!Object.hasOwn(nameAssets,file)) throw Error('Unknown name asset');
  return '/vendor/'+file+'?v='+nameAssets[file];
}
