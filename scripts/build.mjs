import {cp,mkdir,rm,readdir,lstat,writeFile} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildDelivery} from './model-delivery.mjs';
import {vendorFiles,assetFile,readPublishedModels,readRuntimeManifest,v2Files,sourceFiles} from './public-assets.mjs';
export async function buildSite({root=process.cwd()}={}){
 const manifest=await readRuntimeManifest(root);
 const models=await readPublishedModels(root,manifest);
 const remainingModels=new Set(models);
 const out=join(root,'dist');await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});
 for(const file of ['index.html','favicon.svg',...sourceFiles.map(name=>'src/'+name)]){
  await mkdir(dirname(join(out,file)),{recursive:true});
  await cp(join(root,file),join(out,file));
 }
 await mkdir(join(out,'v2'),{recursive:true});
 for(const name of v2Files) await cp(join(root,'v2',name),join(out,'v2',name));
 await cp(join(root,'index.html'),join(out,'v2/index.html'));
 async function assets(folder=''){
  for(const entry of await readdir(join(root,'assets',folder),{withFileTypes:true})){
   const name=folder?`${folder}/${entry.name}`:entry.name;
   if(entry.isDirectory()&&/^[\w-]+$/.test(entry.name))await assets(name);
   else if(entry.isFile()&&assetFile(name,models)){await mkdir(join(out,'assets',folder),{recursive:true});await cp(join(root,'assets',name),join(out,'assets',name));remainingModels.delete(name);}
  }
 }
 await assets();
 if(manifest.standins?.length)await writeFile(join(out,'assets/scene.json'),JSON.stringify(manifest,null,2)+'\n');
 if(remainingModels.size)throw Error('清单中缺少可发布的模型文件：'+[...remainingModels].join(', '));
 await mkdir(join(out,'vendor'),{recursive:true});
 const missing=[];
 for(const file of vendorFiles){const source=join(root,'vendor',file);try{const stat=await lstat(source);if(!stat.isFile())throw Error('Not a regular file');await cp(source,join(out,'vendor',file));}catch(error){if(error.code!=='ENOENT')throw error;missing.push(file);}}
 return {missing};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){const {missing}=await buildSite();
 if(!missing.length)await buildDelivery(resolve('dist'));
 console.log('Static site built in dist/ (room data excluded).');if(missing.length)console.warn('Babylon local dependencies missing; run npm run vendor before production deployment. Runtime will try CDN, then legacy fallback.');}
