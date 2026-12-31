import fs from 'node:fs';
import path from 'node:path';
import type {Project,ScrubStripInfo} from '../shared/types';

/** Proof is membership in the current host-owned live or actual editor draft
 * plus host-generated scrubs. No arbitrary directory or extension wildcard. */
export function authorizeProjectFile(requested:string,projects:readonly (Project|undefined)[],scrubs:Record<string,ScrubStripInfo>,purpose:'media'|'lut'='media'):string|undefined{
 if(!requested||!path.isAbsolute(requested)||requested.includes('\0'))return;
 const target=path.resolve(requested),candidates=new Set<string>();
 for(const p of projects){if(!p)continue;
  if(purpose==='media'){for(const a of p.assets){for(const f of [a.path,a.playablePath,...(scrubs[a.id]?.files??[])])if(f&&path.isAbsolute(f))candidates.add(path.resolve(f));}}
  else for(const c of p.clips){const f=c.grade?.look;if(f&&path.isAbsolute(f)&&path.extname(f).toLowerCase()==='.cube')candidates.add(path.resolve(f));}
 }
 if(!candidates.has(target))return;
 try{const stat=fs.lstatSync(target);if(!stat.isFile()||stat.isSymbolicLink()||purpose==='lut'&&stat.size>10*1024*1024)return;return target;}catch{return;}
}

/** One explicit latest resolver result grants a bounded set of exact URLs.
 * Other renderer/model URLs are not preview authorization. */
export class RemotePreviewGrant{
 private readonly urls=new Set<string>();private expires=0;private sequence=0;
 constructor(private readonly now:()=>number=Date.now){}
 begin(){this.urls.clear();this.expires=0;return ++this.sequence;}
 complete(sequence:number,urls:readonly (string|undefined)[]){if(sequence!==this.sequence)return;this.urls.clear();for(const u of urls.slice(0,100))if(typeof u==='string'&&/^https?:\/\//i.test(u))this.urls.add(u);this.expires=this.now()+15*60*1000;}
 allows(url:string){return this.now()<this.expires&&this.urls.has(url);}
}
