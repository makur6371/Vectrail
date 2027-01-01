/** Locate the package-owned Node executable without depending on the retired
 * lightweight Pi worker. This is structural discovery, not permission to
 * execute: the official Full manager must verify the approved plan's exact Node
 * hash before install/activation/turn. No env/PATH or renderer path override. */
import fs from 'node:fs';
import path from 'node:path';
export function nativeRuntimeResourceDirectory():string{
 const resources=(process as NodeJS.Process&{resourcesPath?:string}).resourcesPath;
 const packaged=resources?path.join(resources,'native-agent'):'';
 if(packaged&&fs.existsSync(path.join(packaged,'runtime.json')))return packaged;
 return path.resolve(__dirname,'../../../resources/native-agent');
}
const canonical=(p:string)=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
function regular(fp:string,max:number){const s=fs.lstatSync(fp);return s.isFile()&&!s.isSymbolicLink()&&s.size>0&&s.size<=max&&canonical(fs.realpathSync(fp))===canonical(fp);}
export function locateNodeBootstrap(directory=nativeRuntimeResourceDirectory()):string|undefined{
 try{
  if(!path.isAbsolute(directory)||!fs.lstatSync(directory).isDirectory()||fs.lstatSync(directory).isSymbolicLink()||canonical(fs.realpathSync(directory))!==canonical(directory))return;
  const manifest=path.join(directory,'runtime.json'),node=path.join(directory,process.platform==='win32'?'node.exe':'node');
  if(!regular(manifest,65536)||!regular(node,250*1024*1024)||!regular(path.join(directory,'NODE-LICENSE'),1024*1024))return;
  const meta=JSON.parse(fs.readFileSync(manifest,'utf8'));
  // Legacy package layout retained until Full native qualification.
  if(meta.platform!==process.platform||meta.arch!==process.arch||meta.node!=='24.15.0'||meta.bundled!==true||meta.coreVersion!=='1.12.0')return;
  return node;
 }catch{return;}
}
