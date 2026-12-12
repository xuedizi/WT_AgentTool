const fs=require('fs')
require('../../../changle-weiyang/源码/node_modules/gltf-validator').validateBytes(fs.readFileSync('../Serena.glb')).then(x=>{console.log(JSON.stringify(x.issues).slice(0,1000));if(x.issues.numErrors+x.issues.numWarnings)process.exitCode=1})
