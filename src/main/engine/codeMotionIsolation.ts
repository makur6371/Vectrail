import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Session} from 'electron';

export const MOTION_SCHEME='vectrail-motion';
export const MOTION_CSP="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf','.mp4':'video/mp4','.webm':'video/webm'};
const within=(root:string,file:string)=>{const rel=path.relative(root,file);return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);};
export function resolveSceneResource(root:string,requestUrl:string):{file:string;type:string}|undefined{
 try{
  const u=new URL(requestUrl);if(u.protocol!==MOTION_SCHEME+':'||u.hostname!=='scene'||u.username||u.password||u.port||u.search)return;
  const parts=u.pathname.slice(1).split('/').map(x=>decodeURIComponent(x));
  if(!parts.length||parts.some(x=>!x||x==='.'||x==='..'||/[\\/:\0]/.test(x)))return;
  const file=path.join(root,...parts);if(!within(root,file))return;
  // Every hop must be ordinary, not a symlink/junction into unrelated files.
  let parent=root;for(const part of parts){parent=path.join(parent,part);if(fs.lstatSync(parent).isSymbolicLink())return;}
  const canonical=fs.realpathSync(file),stat=fs.lstatSync(canonical),type=mime[path.extname(canonical).toLowerCase()];
  if(!within(root,canonical)||!stat.isFile()||!type||stat.size<=0||stat.size>32*1024*1024)return;
  return {file:canonical,type};
 }catch{return;}
}
export function injectMotionRuntime(html:string,source:string):string{
 const boot='<script>'+source.replace(/<\/script/gi,'<\\/script')+'</script>';
 if(/<head(?:\s[^>]*)?>/i.test(html))return html.replace(/<head(?:\s[^>]*)?>/i,m=>m+boot);
 return /<!doctype[^>]*>/i.test(html)?html.replace(/<!doctype[^>]*>/i,m=>m+boot):boot+html;
}
export function isMotionRequest(url:string):boolean{
 try{const u=new URL(url);return (u.protocol===MOTION_SCHEME+':'&&u.hostname==='scene'&&!u.username&&!u.password&&!u.port)||u.protocol==='data:'||u.protocol==='blob:';}catch{return false;}
}
/** Run only in actual Electron main process. Browser sees no preload, Node,
 * default profile, sensitive application protocols or external network. */
export function createMotionSession(htmlPath:string,runtimeSource:string):{session:Session;url:string;close:()=>Promise<void>}{
 const {session}=require('electron') as typeof import('electron');
 const entry=fs.realpathSync(htmlPath),root=fs.realpathSync(path.dirname(entry)),url=MOTION_SCHEME+'://scene/'+encodeURIComponent(path.basename(entry));
 if(!resolveSceneResource(root,url))throw Error('Invalid local Code Motion scene');
 const isolated=session.fromPartition('vectrail-motion-'+randomUUID(),{cache:false});
 isolated.setPermissionRequestHandler((_wc,_p,callback)=>callback(false));
 isolated.setPermissionCheckHandler(()=>false);
 isolated.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!isMotionRequest(details.url)}));
 isolated.protocol.handle(MOTION_SCHEME,async request=>{
  if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405});
  const r=resolveSceneResource(root,request.url);if(!r)return new Response(null,{status:404});
  // Only the selected top-level HTML may run. Relative CSS, JS, images,
  // fonts are scoped to its real directory; no arbitrary nested documents.
  if(r.type.startsWith('text/html')&&r.file!==entry)return new Response(null,{status:403});
  const headers={'Content-Type':r.type,'Content-Security-Policy':MOTION_CSP,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'};
  if(request.method==='HEAD')return new Response(null,{headers});
  const fd=fs.openSync(r.file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
   const stat=fs.fstatSync(fd);if(!stat.isFile()||stat.size>32*1024*1024)return new Response(null,{status:413});
   const bytes=fs.readFileSync(fd);return new Response(r.file===entry?injectMotionRuntime(bytes.toString('utf8'),runtimeSource):new Uint8Array(bytes),{headers});
  }finally{fs.closeSync(fd);}
 });
 return {session:isolated,url,close:async()=>{isolated.protocol.unhandle(MOTION_SCHEME);await isolated.clearStorageData();await isolated.clearCache();}};
}
