const fs = require('fs')
const script = require('esbuild').buildSync({
  entryPoints: ['main.js'],
  bundle: true,
  minify: true,
  write: false,
  legalComments: 'inline',
}).outputFiles[0].text
fs.writeFileSync(
  '../index.html',
  fs
    .readFileSync('shell.html', 'utf8')
    .replace('/*BUNDLE*/', () => script.replace(/<\/script/gi, '<\\/script')) +
    '\n<!-- ' +
    fs.readFileSync('node_modules/three/LICENSE') +
    ' -->',
)
