const fs=require('fs'),deps=__dirname+'/../../../changle-weiyang/源码/node_modules'
const js=require(deps+'/esbuild').buildSync({entryPoints:['studio.js'],bundle:true,write:false,minify:true,nodePaths:[deps]}).outputFiles[0].text
fs.writeFileSync('../Serena.html',fs.readFileSync('studio.html','utf8').replace('/*SCRIPT*/',()=>js).replace('BASE64MODEL',()=>fs.readFileSync('../Serena.glb').toString('base64')))
fs.copyFileSync(deps+'/three/LICENSE','../THREE-LICENSE.txt')
