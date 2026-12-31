import type {SpecialistRole,SpecialistSnapshot} from './roles';
export type PlanOp=
 |{kind:'subtitle';segmentId:string;start:number;end:number;text:string}
 |{kind:'audio';clipId:string;gainDb:number}
 |{kind:'motion';resourceId:string;start:number;end:number;clipId:string}
 |{kind:'material';assetId:string;start:number;end:number;sourceStart:number;scale?:number;x?:number;y?:number};
export interface SpecialistArtifact{role:SpecialistRole;workspaceId:string;revision:string;sessionId:string;attemptId:string;summary:string;operations:PlanOp[]}
const validText=(x:unknown,n:number):x is string=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
const numeric=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
function object(v:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!(k in v))||Object.keys(v).some(k=>!keys.includes(k)))throw Error('Invalid proposal schema');
 return v as Record<string,unknown>;
}
const close=(a:number,b:number)=>Math.abs(a-b)<0.0011;
function interval(o:Record<string,unknown>,max:number){
 if(!numeric(o.start)||!numeric(o.end)||o.start<0||o.end<=o.start||o.end>max+0.001)throw Error('Invalid plan time range');
 return {start:o.start,end:o.end};
}
export function validateArtifact(role:SpecialistRole,args:unknown,snapshot:SpecialistSnapshot,sessionId:string,attemptId:string):SpecialistArtifact {
 const root=object(args,['summary','operations']);
 if(!validText(root.summary,800)||!Array.isArray(root.operations)||root.operations.length>30)throw Error('Invalid bounded proposal');
 const operations=root.operations.map(raw=>{
  if(role==='subtitle'){
   const o=object(raw,['segmentId','start','end','text']);const t=interval(o,snapshot.duration),f=snapshot.subtitle.segments.find(s=>s.id===o.segmentId);
   if(!f||f.end-f.start<0.2||!close(t.start,f.start)||!close(t.end,f.end)||o.text!==f.text)throw Error('Caption must use exact authorized transcript text/time');
   return {kind:'subtitle',segmentId:f.id,start:f.start,end:f.end,text:f.text} as const;
  }
  if(role==='audio'){
   const o=object(raw,['clipId','gainDb']),f=snapshot.audio.clips.find(s=>s.clipId===o.clipId);
   if(!f||f.envelopeDb===null||f.peakDb===null||!numeric(o.gainDb)||o.gainDb<-18||o.gainDb>6||f.peakDb+o.gainDb>0)throw Error('Gain requires selected audio evidence and safe peak');
   return {kind:'audio',clipId:f.clipId,gainDb:o.gainDb} as const;
  }
  if(role==='motion'){
   const o=object(raw,['resourceId','clipId','start','end']),t=interval(o,snapshot.duration),c=snapshot.motion.clips.find(s=>s.clipId===o.clipId);
   if(!c||t.start<c.start||t.end>c.end||!snapshot.motion.candidates.some(s=>s.id===o.resourceId))throw Error('Motion proposal needs selected clip and actual resource candidate');
   return {kind:'motion',resourceId:String(o.resourceId),clipId:c.clipId,...t} as const;
  }
  const hasPlacement=!!raw&&typeof raw==='object'&&['scale','x','y'].some(k=>k in raw);
  const o=object(raw,['assetId','start','end','sourceStart',...(hasPlacement?['scale','x','y']:[])]),t=interval(o,snapshot.duration),a=snapshot.material.assets.find(s=>s.assetId===o.assetId);
  if(!a||!numeric(o.sourceStart)||o.sourceStart<0||(a.kind==='image'&&o.sourceStart!==0)||(a.kind==='video'&&o.sourceStart+t.end-t.start>a.duration+0.001))throw Error('Material proposal references unauthorized or short source');
  // Respect explicitly selected visual intervals, allowing contiguous ranges
  // across selected clips but never jumping through an unauthorized gap.
  if(snapshot.material.clips.length){
   let covered=t.start;
   for(const c of [...snapshot.material.clips].sort((a,b)=>a.start-b.start)){
    if(c.start<=covered+.001&&c.end>covered)covered=c.end;
    if(covered>=t.end-.001)break;
   }
   if(covered<t.end-.001)throw Error('Material placement exceeds selected visual interval');
  }
  if(hasPlacement&&(!numeric(o.scale)||o.scale<0.05||o.scale>1||!numeric(o.x)||Math.abs(o.x)>.5||!numeric(o.y)||Math.abs(o.y)>.5))throw Error('Invalid explicit overlay placement (scale .05..1, offsets -.5..+.5)');
  return {kind:'material',assetId:a.assetId,sourceStart:o.sourceStart,...t,...(hasPlacement?{scale:o.scale as number,x:o.x as number,y:o.y as number}:{})} as const;
 });
 return {role,workspaceId:snapshot.workspaceId,revision:snapshot.revision,sessionId,attemptId,summary:root.summary,operations};
}
export function findConflicts(artifacts:readonly SpecialistArtifact[]):string[]{
 const ops=artifacts.flatMap(a=>a.operations),out:string[]=[];
 for(let i=0;i<ops.length;i++)for(let j=i+1;j<ops.length;j++){
  const a=ops[i],b=ops[j];
  if(a.kind==='audio'&&b.kind==='audio'&&a.clipId===b.clipId){out.push('Duplicate gain proposals for '+a.clipId);continue;}
  if(a.kind==='audio'||b.kind==='audio')continue;
  const lane=(o:typeof a)=>o.kind==='subtitle'?'caption':'visual';
  if(lane(a)===lane(b)&&a.start<b.end-0.001&&b.start<a.end-0.001)out.push('Overlapping '+lane(a)+' proposals '+i+' and '+j);
 }
 return out;
}
