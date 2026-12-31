/** Versioned specialist catalog. Roles get separate, narrowly projected facts;
 * never the full project, filesystem paths, account data or other role chats. */
import { createHash } from 'node:crypto';
import type { ProjectStore } from '../../state';
import { clipEnvelopeDB,clipPeakDB } from '../../../shared/audioLevels';
import { discoverEditingResources } from '../../mcp/resourceTools';
export type SpecialistRole='subtitle'|'motion'|'audio'|'material';
export interface RoleSkill {role:SpecialistRole;version:string;label:string;system:string;readTool:string;submitTool:string;}
export const ROLE_SKILLS:Readonly<Record<SpecialistRole,RoleSkill>>=Object.freeze({
 subtitle:Object.freeze({role:'subtitle',version:'1',label:'字幕编排',readTool:'read_subtitle_facts',submitTool:'propose_subtitle_plan',
  system:'You are the subtitle specialist only. Use supplied timed transcript segments. Preserve spoken text and exact timestamps; do not invent transcript or edit duration. Propose readable timed text overlays, not arbitrary timeline mutations.'}),
 motion:Object.freeze({role:'motion',version:'1',label:'背景与动效',readTool:'read_motion_facts',submitTool:'propose_motion_plan',
  system:'You are the visual-motion specialist only. Use the authorized visual brief, actual selected clip timing/geometry/title anchors and real resource candidates. A selected text or solid clip is valid evidence even when motion/luma are null; null means no measured pixel/source analysis, not no selected clip. Never invent measurements. A candidate is not an executed effect or factual evidence. Propose a resource and time range only; director later validates parameters and evidence.'}),
 audio:Object.freeze({role:'audio',version:'1',label:'声音处理',readTool:'read_audio_facts',submitTool:'propose_audio_plan',
  system:'You are the audio specialist only. Use actual selected audio clip timing, gain, peak and envelope dB measurements (not LUFS). Recommend a safe gain within -18 to +6 dB without clipping. If evidence is unavailable, return no operations and explain why. No music generation, arbitrary source reads or editing.'}),
 material:Object.freeze({role:'material',version:'1',label:'真实素材',readTool:'read_material_facts',submitTool:'propose_material_plan',
  system:'You are the B-roll/material specialist only. Use only supplied explicitly authorized indexed asset IDs and durations. Never invent, search for or download assets. Propose exact visual placement within selected timeline range; use supplied canvas, title anchors, track geometry and actual asset size. When placing material over an existing hook/title supply all three structured operation fields scale(.05..1), x,y(-.5..+.5 center offsets). Choose position using authorized visible title anchors. If impossible return no operations and explain. Explain layout in summary. A textual proposal is not a rendered visual verification. No timeline writes.'}),
});
export type SubtitleFact={id:string;start:number;end:number;text:string};
export type AudioFact={clipId:string;start:number;end:number;gainDb:number;envelopeDb:number|null;peakDb:number|null};
export type VisualClipFact={clipId:string;kind:'video'|'image'|'solid'|'text';start:number;end:number;track:string;hidden:boolean;title?:{text:string;x:number;y:number;size:number};transform?:{scale:number;x:number;y:number;rotation:number;animated:boolean};assetId?:string};
export type MotionFact=VisualClipFact&{luma:number|null;motion:number|null};
export type MaterialFact={assetId:string;name:string;kind:'video'|'image';duration:number;width:number;height:number;hasAlpha:boolean};
export interface SpecialistSnapshot {
 workspaceId:string;revision:string;projectSignature:string;duration:number;userBrief?:string;
 subtitle:Readonly<{segments:readonly SubtitleFact[]}>;
 audio:Readonly<{clips:readonly AudioFact[]}>;
 motion:Readonly<{brief:string;canvas:{width:number;height:number};clips:readonly MotionFact[];assets:readonly MaterialFact[];candidates:readonly {id:string;title:string;category:string}[]}>;
 material:Readonly<{canvas:{width:number;height:number};clips:readonly VisualClipFact[];assets:readonly MaterialFact[]}>;
}
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const round=(x:number)=>Math.round(x*1000)/1000;
const bounded=(x:string,n:number)=>x.slice(0,n);
const deepFreeze=<T>(x:T):Readonly<T>=>{if(x&&typeof x==='object'){Object.freeze(x);for(const v of Object.values(x as object))deepFreeze(v);}return x;};
export function projectSignature(store:ProjectStore){return createHash('sha256').update(JSON.stringify(store.project)).digest('hex');}
/** Trusted director selects actual clips/assets; no file reads or provider calls.
 * Snapshot is immutable, captures live project hash separately from disk revision. */
export function captureSpecialistSnapshot(store:ProjectStore, input:{workspaceId:string;revision:string;clipIds:readonly string[];assetIds:readonly string[];visualBrief:string;userBrief?:string}):SpecialistSnapshot {
 if(store.isDraft||store.project.workspace?.id!==input.workspaceId||!input.revision)throw Error('Expected current saved project identity');
 if(input.userBrief!==undefined&&(typeof input.userBrief!=='string'||input.userBrief.length>1500||/[\p{Cc}\p{Cf}]/u.test(input.userBrief)))throw Error('Invalid user brief');
 const p=store.project,selected=new Set(input.clipIds),assets=new Set(input.assetIds);
 if(selected.size>100||assets.size>100||[...selected].some(id=>!p.clips.some(c=>c.id===id))||[...assets].some(id=>!p.assets.some(a=>a.id===id)))throw Error('Unknown or excessive authorized selection');
 const duration=Math.max(0,...p.clips.map(c=>c.start+c.duration));
 const clips=p.clips.filter(c=>selected.has(c.id)),segments:SubtitleFact[]=[];
 // Existing cached transcript only. Do not trigger ASR or expose unrelated
 // clips/paths. Skip complex speed ramps/reversed/freeze until mapping verified.
 for(const c of clips){
  if((c.kind!=='video'&&c.kind!=='audio')||!c.assetID||!assets.has(c.assetID)||c.reversed||c.freeze||c.ramp||(c.speed??1)!==1)continue;
  if(c.kind==='audio'&&clips.some(v=>v.kind==='video'&&v.assetID===c.assetID&&(v.linkID&&v.linkID===c.linkID||v.start===c.start&&v.duration===c.duration)))continue;
  const tr=store.transcripts[c.assetID];if(!tr)continue;
  const from=c.sourceStart??0,to=from+c.duration;
  const words=tr.words.filter(w=>finite(w.start)&&finite(w.end)&&w.end>w.start&&w.start>=from&&w.end<=to);
  let group:typeof words=[];
  const add=()=>{if(!group.length)return;const text=group.map(w=>w.text).join(' ').trim();
   if(text)segments.push({id:c.id+':'+segments.length,start:round(c.start+group[0].start-from),end:round(c.start+group.at(-1)!.end-from),text:bounded(text,240)});group=[];};
  for(const w of words){if(group.length&&(group.length>=10||w.start-group.at(-1)!.end>0.35||group.map(x=>x.text).join(' ').length+w.text.length>80))add();group.push(w);if(segments.length>=35)break;}
  add();if(segments.length>=35)break;
 }
 const audio:AudioFact[]=clips.filter(c=>c.kind==='audio'&&c.assetID&&assets.has(c.assetID)).map(c=>{
  const wf=c.assetID?store.waveforms[c.assetID]:undefined;
  const e=clipEnvelopeDB(c,wf),peak=clipPeakDB(c,wf);
  return {clipId:c.id,start:round(c.start),end:round(c.start+c.duration),gainDb:finite(c.gainDB)?c.gainDB:0,
   envelopeDb:finite(e)?round(e):null,peakDb:finite(peak)?round(peak):null};
 });
 const visual:MotionFact[]=clips.filter(c=>c.kind!=='audio').map(c=>{
  // Clip selection authorizes timing, geometry and title text independently
  // of asset selection. Source-derived measurements require that asset too.
  const sourceAllowed=!!c.assetID&&assets.has(c.assetID);
  const samples=sourceAllowed?(store.clipAnalyses[c.assetID!]?.samples?.filter(s=>s.time>=(c.sourceStart??0)&&s.time<=(c.sourceStart??0)+c.duration).slice(0,30)??[]):[];
  const avg=(key:'luma'|'motion')=>{const nums=samples.map(s=>s[key]).filter(finite);return nums.length?round(nums.reduce((a,b)=>a+b,0)/nums.length):null;};
  const trackIndex=p.videoTracks.findIndex(t=>t.id===c.trackID),t=c.transform;
  return {clipId:c.id,kind:c.kind as VisualClipFact['kind'],start:round(c.start),end:round(c.start+c.duration),track:'V'+(trackIndex+1),hidden:!!p.videoTracks[trackIndex]?.hidden,
   ...(sourceAllowed?{assetId:c.assetID}:{}),...(c.text?{title:{text:bounded(c.text.string,160),x:c.text.x,y:c.text.y,size:c.text.size}}:{}),
   ...(t?{transform:{scale:t.scale,x:t.x,y:t.y,rotation:t.rotation??0,animated:!!t.keyframes?.length||!!t.zoom}}:{}),
   luma:avg('luma'),motion:avg('motion')};
 });
 const canvas={width:p.width,height:p.height};
 const candidates=['background','motion'].flatMap(category=>{
  const page=discoverEditingResources({category,for_agent:true,limit:5},store);
  // The alternate non-agent response has richer metadata; explicitly retain
  // only actual candidate IDs/labels, not defaults, paths or unrelated facts.
  return page.resources.map(r=>({id:r.id,title:r.titleZh,category:r.category}));
 });
 const material=p.assets.filter(a=>assets.has(a.id)&&(a.kind==='video'||a.kind==='image')).map(a=>({assetId:a.id,name:bounded(a.name,100),kind:a.kind as 'video'|'image',duration:round(a.duration),width:a.width,height:a.height,hasAlpha:!!a.hasAlpha}));
 const snapshot:SpecialistSnapshot={workspaceId:input.workspaceId,revision:input.revision,projectSignature:projectSignature(store),duration:round(duration),...(input.userBrief?{userBrief:input.userBrief}:{}),
  subtitle:{segments:segments.slice(0,35)},audio:{clips:audio.slice(0,40)},motion:{brief:bounded(input.visualBrief,1500),canvas,clips:visual.slice(0,40),assets:material.slice(0,40),candidates},material:{canvas,clips:visual.slice(0,40).map(({luma,motion,...clip})=>clip),assets:material.slice(0,40)}};
 return deepFreeze(snapshot) as SpecialistSnapshot;
}
/** Each model receives only its domain, plus common duration. Workspace ID,
 * revision, project hash, case data and another role's context stay host-side. */
export function roleContext(snapshot:SpecialistSnapshot,role:SpecialistRole){const context=structuredClone({duration:snapshot.duration,...snapshot[role]});if(JSON.stringify(context).length>12000)throw Error('Role context exceeds budget; narrow selection');return context;}
