const fs = require('fs')
const bytes = fs.readFileSync('../今夜有约.glb')
const meta = JSON.parse(bytes.slice(20, 20 + bytes.readUInt32LE(12)).toString())
console.log(
  meta.extensionsUsed,
  meta.nodes.length,
  meta.meshes.length,
  meta.images.length,
)
require('gltf-validator')
  .validateBytes(new Uint8Array(bytes), { maxIssues: 8 })
  .then((r) => {
    console.log(r.issues)
    if (r.issues.numErrors) process.exitCode = 1
  })
