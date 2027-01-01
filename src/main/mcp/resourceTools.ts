import { getOpenDesignMotionTheme } from '../../shared/openDesignMotionThemes';
import { getResourcePreset, listResourcePresets, createResourceValues, resourceCategories, type ResourcePreset, type ResourceValues, type ResourceCategory,resourceExecutionFamilies,type ResourceExecutionFamily } from '../../shared/editingResourceCatalog';
import { getOpenDesignPreset, type OpenDesignClipSettings } from '../../shared/openDesignPresets';
import { REFERENCE_GRIDS, normalizeReferenceGrid } from '../../shared/referenceGrid';
import { ZHOU_BACKDROPS, normalizeZhouReference, type ZhouReferenceKind } from '../../shared/referenceZhou';
import { normalizeReferencePointer, normalizeReferenceTitle, type ReferenceTitleVariant } from '../../shared/referenceLaunchEffects';
import { appendDataExplainer, DATA_EXPLAINER_ID } from '../../shared/referenceDataExplainer';
import { appendJackTemplate } from '../../shared/referenceJack';
import { appendPikaGallery, PIKA_ID } from '../../shared/referencePika';
import { appendChapterAvatarRail } from '../../shared/referenceChapterRail';
import { appendProofBoard,PROOF_BOARD_ID } from '../../shared/referenceProofBoard';
import { appendTalkingHeadLayout,getTalkingHeadLayout } from '../../shared/talkingHeadLayoutPresets';
import { appendSuperDouTemplate } from '../../shared/referenceSuperDou';
import { buildCaptionBlocks, defaultCaptionStyle } from '../../shared/captions';
import { addTrack, cloneProject, createSolidClip, clipEnd, snapFrame } from '../../shared/project';
import type { MediaAsset, Project, CaptionPreset, TransitionKind } from '../../shared/types';
import type { ReferenceToolInput, ReferenceSound } from '../../shared/referenceTools';
import { applyReferenceTool, previewReferenceSound } from '../engine/referenceTools';
import { placeReferenceGrid } from '../engine/referenceGrid';
import { applyZhouReference } from '../engine/referenceZhou';
import { applyReferencePointer, applyReferenceTitle } from '../engine/referenceLaunchEffects';
import { placeOpenDesignMotion, previewOpenDesignMotion } from '../engine/openDesignPlacement';
import { renderTimelineFrameJpeg } from '../engine/exporter';
import { ProjectStore } from '../state';
import { guardAgentResource, resourceAgentReadiness } from './resourceAgentContract';
import { getVisualIntent, visualIntents } from '../../shared/visualIntentCatalog';
import { getVideoStyleCard } from '../../shared/videoStyleCards';
import { getVideoDirectorMethod } from '../../shared/videoDirectorMethods';

type Args = Record<string, unknown>;
const fail=(s:string):never=>{throw new Error(s);};
function object(v:unknown, label:string):Args {
  if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))fail(label+' must be an object');
  return v as Args;
}
function string(v:unknown,label:string,max=128):string {
  if(typeof v!=='string'|| !v.trim()||v.length>max)fail('Invalid '+label);
  return v as string;
}
function number(v:unknown,label:string,min=0,max=86400):number {
  if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail('Invalid '+label);
  return v as number;
}
function unknownKeys(args:Args,keys:string[]) { for(const k of Object.keys(args)) if(!keys.includes(k)) fail('Unsupported argument '+k); }
function preset(args:Args) {
  const id=string(args.resource_id,'resource_id'), p=getResourcePreset(id);
  if(!p)throw new Error('Unknown editing resource: '+id);
  return p;
}
// Discovery input errors are explicitly distinguishable from application,
// permission, cancellation and infrastructure errors. Only the native
// read-only catalog adapter may return a recoverable validation receipt.
class ResourceDiscoveryInputError extends Error {
  constructor(readonly field:string,message:string){super(message);}
}
const queryFail=(field:string,message:string):never=>{throw new ResourceDiscoveryInputError(field,message);};
const knownCategories=resourceCategories.map(([id,zh,en])=>({id,zh,en}));
const aliases:Record<ResourceCategory,readonly string[]>={
  sound:['sounds','sfx','sound effects','音效','声音特效'],
  background:['backgrounds','backdrop','backdrops','背景','背景素材','背景图'],
  caption:['captions','subtitle','subtitles','字幕'],
  transition:['transitions','转场'],
  pip:['picture-in-picture','picture in picture','画中画'],
  motion:['motions','effects','motion and effects','keyframes','动效','特效','关键帧'],
  graphic:['graphics','graphic elements','图文','图文组件'],
};
function normalizeCategory(value:string):ResourceCategory|undefined {
  const key=value.normalize('NFKC').trim().toLowerCase();
  return resourceCategories.find(([id,zh,en])=>[id,zh,en,...aliases[id]].some(v=>v.toLowerCase()===key))?.[0];
}
function queryString(value:unknown,field:string,max=128):string{
  if(typeof value!=='string'||!value.trim()||value.length>max)return queryFail(field,'Invalid '+field);
  return value;
}
function queryNumber(value:unknown,field:string,min:number,max:number):number{
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)return queryFail(field,'Invalid '+field);
  return Math.floor(value);
}
function queryKeys(args:Args,fields:readonly string[]){
  if(Object.keys(args).some(key=>!fields.includes(key)))queryFail('arguments','Unsupported discovery argument; use only the documented fields.');
}
export function resourceDiscoveryCorrection(error:unknown):{type:'text';text:string}[]|undefined{
  if(!(error instanceof ResourceDiscoveryInputError))return undefined;
  // 'ok' acknowledges delivery of the read-only validation receipt, not
  // matching resources or success of any edit. Never wrap write errors.
  return [{type:'text',text:JSON.stringify({ok:true,status:'correction_required',match_count:0,field:error.field,
    message:error.message,valid_categories:knownCategories,valid_families:resourceExecutionFamilies,project_changed:false,
    guidance:'No resources were discovered for these invalid arguments. Correct the indicated field using the documented schema; retry once with a valid category or omit category, or explain the limitation. Do not infer any resource ID from this receipt.'})}];
}
export function discoverEditingResources(args:Args,store?:ProjectStore) {
  queryKeys(args,['category','family','query','mcp_ready','intent','style_id','director_method_id','for_agent','limit','offset']);
  const category=args.category===undefined?undefined:normalizeCategory(queryString(args.category,'category'));
  if(args.category!==undefined&&!category)queryFail('category','Unknown category; choose a listed category ID or display name.');
  const family=args.family===undefined?undefined:queryString(args.family,'family') as ResourceExecutionFamily;
  if(family&&!resourceExecutionFamilies.includes(family))queryFail('family','Unknown execution family; choose code_motion, background, caption_style, sound, transition, clip_effect or visual_layout.');
  if(args.mcp_ready!==undefined&&typeof args.mcp_ready!=='boolean')queryFail('mcp_ready','Invalid mcp_ready');
  if(args.for_agent!==undefined&&typeof args.for_agent!=='boolean')queryFail('for_agent','Invalid for_agent');
  const limit=args.limit===undefined?8:queryNumber(args.limit,'limit',1,12);
  const offset=args.offset===undefined?0:queryNumber(args.offset,'offset',0,10000);
  const intent=args.intent===undefined?undefined:getVisualIntent(queryString(args.intent,'intent'));
  if(args.intent!==undefined&&!intent)queryFail('intent','Unknown visual intent; choose opinion, evidence, causality, roles, humor, comparison or process.');
  const style = args.style_id===undefined ? undefined : getVideoStyleCard(queryString(args.style_id,'style_id').replace(/^video-style-/, ''));
  const method = args.director_method_id===undefined ? undefined : getVideoDirectorMethod(queryString(args.director_method_id,'director_method_id').replace(/^director-method-/, ''));
  if(args.style_id!==undefined&&!style)queryFail('style_id','Unknown video style; use an ID returned by list_skills or omit style_id.');
  if(args.director_method_id!==undefined&&!method)queryFail('director_method_id','Unknown director method; use an ID returned by list_skills or omit director_method_id.');
  const filters = {category,family,query:args.query===undefined?undefined:queryString(args.query,'query',500),mcpReady:args.mcp_ready as boolean|undefined};
  const baseline=listResourcePresets({...filters,intent:intent?.id});
  const styleUses = style?.uses.filter(u => !intent || u.intent===intent.id) ?? [];
  const styleIds = [...new Set(styleUses.flatMap(u=>u.resourceIds))];
  const methodCandidates = method && (!intent || method.intents.some(i=>i===intent.id)) ? method.resourceCandidates : [];
  const methodIds = methodCandidates.map(x=>x.id);
  // A selected style/intent or compatible method can surface additional conditional candidates; category/query/readiness filters are never bypassed.
  const preferenceIds = new Set([...styleIds,...methodIds]);
  const eligible = preferenceIds.size ? listResourcePresets(filters).filter(p=>preferenceIds.has(p.id)) : [];
  const resources = [...new Map([...baseline,...eligible].map(p=>[p.id,p])).values()];
  if(style || method) {
    const score=(id:string)=>{const a=styleIds.indexOf(id),b=methodIds.indexOf(id);return (a<0?0:100-a)+(b<0?0:50-b);};
    resources.sort((a,b)=>score(b.id)-score(a.id));
  }
  if(args.for_agent===true){
    const page=resources.slice(offset,offset+limit);
    // A natural-language motif is not an exact preset. Suggest only concrete
    // independent searches with actual nonzero matches; never substitute IDs.
    const q=String(filters.query??''),hintTerms=/倒计时|countdown|发光环|光环|glowing ring/i.test(q)?['环形','光效','动态标题']:/2027|新年|欢迎|庆祝|new year|welcome|celebrat/i.test(q)?['电影片头','动态标题','片尾']:[];
    const suggestions=resources.length===0?hintTerms.map(query=>({query,count:listResourcePresets({...filters,query,intent:intent?.id}).length})).filter(x=>x.count>0):[];
    const mismatch=category==='motion'&&family==='code_motion';
    return {ok:true,count:resources.length,offset,next_offset:offset+page.length<resources.length?offset+page.length:null,resources:page.map(r=>({id:r.id,category:r.category,execution_family:r.executionFamily,titleZh:r.titleZh,titleEn:r.titleEn,route:r.route,applyMode:r.applyMode,preview_kind:r.previewFidelity,search_aliases:r.searchAliases.slice(0,5),...(r.creativeNote?{creative_note:r.creativeNote}:{}),visualIntents:r.visualIntents,machine:resourceAgentReadiness(r,store),match_reasons:[...styleUses.filter(u=>u.resourceIds.includes(r.id)).map(u=>u.when),...methodCandidates.filter(c=>c.id===r.id).map(c=>c.reason),...(intent&&r.visualIntents.includes(intent.id)?[intent.guidance]:[])].slice(0,2)})),guidance:resources.length===0?(mismatch?'The motion gallery contains clip effects, not the separate Code Motion family; omit category and retain family=code_motion. No matches or resource IDs are implied.':'No exact matches. Search one or two concrete features (or omit query) with the same filters; suggestions are separate searches, not a dedicated matching preset. No resource ID is implied.'):'Ranked candidates only. Choose family=code_motion for generated animated scenes, not the motion gallery clip effects. Request one get_editing_resource for exact parameters; preview only selected candidates. Catalog does not prove rendering.',...(suggestions.length?{suggested_queries:suggestions}:{}),...(family?{selected_family:family}:{}),...(intent?{selected_intent:intent.id}:{}),...(style?{selected_style:style.id}:{}),...(method?{selected_director_method:method.id}:{})};
  }
  const visible=new Set(resources.map(r=>r.id));
  return {ok:true,count:resources.length,resources,execution_families:resourceExecutionFamilies,visual_intents:visualIntents.map(({id,zh,en,guidance})=>({id,zh,en,guidance})),...(intent?{selected_intent:intent.id,guidance:intent.guidance}:{}),
    ...(style?{selected_style:style.id,style_preferences:styleUses.map(u=>({...u,resourceIds:u.resourceIds.filter(id=>visible.has(id))}))}:{}),
    ...(method?{selected_director_method:method.id,method_preferences:methodCandidates.filter(c=>visible.has(c.id))}:{}),
    ...(family?{selected_family:family}:{}),...(style||method?{recommendation_scope:'Conditional candidates only; check asset requirements, exact parameters and the actual project. This is not a shot plan or automatic application.'}:{})};
}
export function getEditingResource(args:Args,store?:ProjectStore){queryKeys(args,['resource_id']);const p=getResourcePreset(queryString(args.resource_id,'resource_id'));if(!p)return queryFail('resource_id','Unknown editing resource; use the exact ID from list_editing_resources.');return {ok:true,resource:p,machine:resourceAgentReadiness(p,store)};}
const isTarget=(p:ResourcePreset)=>p.category==='transition'||p.category==='motion'&&!['pointer','recording_focus'].includes(p.id);
function options(store:ProjectStore,args:Args,preview:boolean) {
  unknownKeys(args,['resource_id','parameters','start','target_clip_id','track',...(preview?['preview_time']:[])]);
  const p=preset(args);
  if(!p.mcpReady)fail('Resource has no MCP application route: '+p.id);
  const params=args.parameters===undefined?{}:object(args.parameters,'parameters');
  const defaults=createResourceValues(p),v={...defaults} as ResourceValues;
  for(const schema of p.parameters)if(schema.defaultValue!==undefined)(v as unknown as Args)[schema.key]=schema.defaultValue;
  for(const [k,val] of Object.entries(params)){
    const schema=p.parameters.find(x=>x.key===k);
    if(!schema)fail('Unsupported parameter '+k+' for '+p.id);
    if(schema!.type==='number')number(val,k,schema!.min??-1e9,schema!.max??1e9);
    else{
      if(typeof val!=='string'||val.length>(schema!.maxLength??500))fail('Invalid '+k);
      if(schema!.type==='color'&&!/^#[0-9a-f]{6}$/i.test(val as string))fail('Invalid color '+k);
      if(schema!.type==='enum'&&!schema!.options?.includes(val as string))fail('Invalid '+k+' option');
      if(schema!.type==='asset-id'&&val&&!store.project.assets.some(a=>a.id===val&&a.kind!=='audio'))fail('Unknown or nonvisual asset '+k);
      if(schema!.type==='clip-id'&&val&&!store.project.clips.some(c=>c.id===val))fail('Unknown clip '+k);
    }
    (v as unknown as Args)[k]=val;
  }
  if(params.themeId!==undefined&&params.primary===undefined)v.primary=getOpenDesignMotionTheme(v.themeId).tokens.accent;
  if(args.target_clip_id!==undefined){
    if(!isTarget(p))fail('This resource does not accept target_clip_id');
    const target=string(args.target_clip_id,'target_clip_id');
    if(v.targetId&&v.targetId!==target)fail('Conflicting target clip IDs');
    v.targetId=target;
  }
  for(const schema of p.parameters)if(schema.required&&((v as unknown as Args)[schema.key]===undefined||(v as unknown as Args)[schema.key]===''))fail('Missing parameter '+schema.key);
  // Even for a single eligible clip, an agent must name it, never infer human selection.
  const replacement=v.replaceClipId?store.project.clips.find(c=>c.id===v.replaceClipId&&c.openDesignMotion?.presetId===p.id):undefined;if(v.replaceClipId&&!replacement)fail('Replacement must identify a saved motion of the same preset'); const target=isTarget(p)?store.project.clips.find(c=>c.id===v.targetId):undefined;
  if(isTarget(p)&&!target)fail('Explicit target_clip_id required for clip effects');
  const placement=p.category==='caption'?'project-style':target?'clip-effect':replacement?'replace-clip':p.category==='background'?'new-bottom':p.category==='sound'?'new-audio':'new-top';
  if((target||replacement)&&store.project.videoTracks.find(t=>t.id===(target??replacement)!.trackID)?.locked)fail('Target track is locked');
  if(args.track!==undefined){
    const track=string(args.track,'track');
    const located=target??replacement;const actual=located&&'V'+(store.project.videoTracks.findIndex(t=>t.id===located.trackID)+1);
    if(located?track!==located.trackID&&track!==actual:track!==placement)fail('Track must match native placement: '+placement+(actual?' ('+actual+')':''));
  }
  if(args.start!==undefined&&replacement&&number(args.start,'start')!==replacement.start)fail('Replacement uses the existing clip start');
  if(args.start!==undefined&&(target||p.category==='caption')&&!preview)fail('start is not applicable to style/effect resources');
  const start=target?.start??replacement?.start??(args.start===undefined?(p.category==='caption'||preview?store.playhead:fail('Explicit start required for insertion')):number(args.start,'start'));
  const previewTime=args.preview_time===undefined?undefined:number(args.preview_time,'preview_time');
  if(v.assetId&&!store.project.assets.some(a=>a.id===v.assetId&&a.kind!=='audio'))fail('Asset missing or nonvisual');
  if(p.id==='comparison'&&v.secondAssetId&&!store.project.assets.some(a=>a.id===v.secondAssetId&&a.kind!=='audio'))fail('Second comparison asset missing or nonvisual');
  if((p.id==='circle'||p.id==='rect'||p.id==='recording_focus')&&!v.assetId)fail('A visual asset must be explicitly selected');
  if(target&&target.kind!=='image'&&target.kind!=='video'&&!(p.category==='transition'&&target.kind==='solid'))fail('Invalid effect target kind');
  if(target&&p.category==='transition'){
    const preceding=store.project.clips.filter(c=>c.trackID===target.trackID&&c.id!==target.id&&c.kind!=='audio'&&c.start<target.start-1e-6).sort((a,b)=>b.start-a.start)[0];
    if(!preceding||Math.abs(clipEnd(preceding)-target.start)>.12)fail('Transition requires an adjacent preceding clip on same track');
  }
  if(target&&p.category==='motion'&&target.transform?.keyframes?.length)fail('Target already has keyframes');
  return {p,v,target,start:snapFrame(start,store.project.fps),placement,previewTime};
}
// Render/import into a detached project without exposing a change or undo entry in the actual editor.
// Disable auxiliary warmups in temporary projects: preview must not queue permanent media work.
class ResourceDraft extends ProjectStore {
  constructor(){ super(true); }
  override async warmAsset(_asset: MediaAsset):Promise<void>{}
}
function detached(store:ProjectStore,start:number){
  const draft=new ResourceDraft(); draft.project=cloneProject(store.project);
  draft.playhead=start;draft.transcripts=structuredClone(store.transcripts);
  return draft;
}
function odSettings(p:ResourcePreset,v:ResourceValues):OpenDesignClipSettings{return {presetId:p.id,title:v.title,subtitle:v.subtitle,accentColor:v.primary,duration:v.duration,themeId:v.themeId,imageAssetId:v.assetId||undefined};}
async function run(d:ProjectStore,p:ResourcePreset,v:ResourceValues,targetId?:string,zh=false):Promise<string|undefined>{
  const at=d.playhead,assetId=v.assetId||undefined,duration=v.duration;
  if(getOpenDesignPreset(p.id))return (await placeOpenDesignMotion(d,odSettings(p,v),{start:at,replaceClipId:v.replaceClipId})).clipId;
  const grid=REFERENCE_GRIDS.find(g=>g.id===p.id)?.grid;
  if(grid)return (await placeReferenceGrid(d,normalizeReferenceGrid({...grid,background:v.primary,line:v.secondary,speed:v.speed}),duration,zh?p.titleZh:p.titleEn)).clipId;
  if(p.id==='chapter'&&(v.subtitle.trim()||assetId)){const next=appendChapterAvatarRail(d.project,{title:v.title,starts:v.subtitle,duration:v.duration,start:at,avatarId:assetId});d.replaceProject(next.project);return next.firstClipId;}
  if(ZHOU_BACKDROPS.some(z=>z.id===p.id)||p.id==='chapter'||p.id==='recording_focus')return (await applyZhouReference(d,normalizeZhouReference({kind:p.id as ZhouReferenceKind,duration,a:v.primary,b:v.secondary,labels:v.title.trim()||undefined,startOffset:p.id==='recording_focus'?.65:undefined,assetId}))).clipId;
  if(p.id==='solid'){let id='';d.mutate(project=>{const bg=addTrack(project,'video');project.videoTracks=[bg,...project.videoTracks.filter(t=>t.id!==bg.id)];id=createSolidClip(project,v.primary,at,duration,bg.id).id;});return id;}
  if(p.category==='caption'){
    const keyword=p.id==='keyword';
    const words=[...new Set(v.title.split(/[，,、；;\n]+/u).map(w=>w.trim()).filter(Boolean))];
    if(keyword&&(!words.length||!buildCaptionBlocks(d.project,d.transcripts).some(b=>b.words.length)))fail('Enable word-timed captions and provide keywords first');
    d.mutate(project=>{project.captions={...(project.captions??defaultCaptionStyle()),preset:keyword?'referenceKeywordOutline':p.id as CaptionPreset,hidden:false,size:v.size,...(keyword?{highlight:true,emphasisWords:words}:{})};});
    return undefined;
  }
  if(p.category==='sound')return (await applyReferenceTool(d,{mode:'sound',sound:p.id as ReferenceSound,gain:v.gain})).clipId;
  if(p.category==='transition')return (await applyReferenceTool(d,{mode:'transition',transition:p.id as TransitionKind,duration,clipId:targetId})).clipId;
  if(p.id===DATA_EXPLAINER_ID){const next=appendDataExplainer(d.project,{title:v.title,duration,labels:[v.subtitle,v.unit],values:[v.leftValue,v.rightValue],colors:[v.primary,v.secondary],presenterAssetId:assetId,start:at},zh);d.replaceProject(next.project);return next.firstClipId;}
  if(p.id==='jack_split_bars'||p.id==='jack_flow'){const next=appendJackTemplate(d.project,{kind:p.id==='jack_flow'?'flow':'split-bars',duration,start:at,title:v.title,leftLabel:v.subtitle,rightLabel:v.unit,thirdLabel:v.secondAssetId,leftValue:v.leftValue,rightValue:v.rightValue,presenterAssetId:assetId},zh);d.replaceProject(next.project);return next.firstClipId;}
  if(p.id===PIKA_ID){const next=appendPikaGallery(d.project,{mode:v.unit==='lighting'?'lighting':'camera',duration,start:at,title:v.title,keyword:v.subtitle,assetId});d.replaceProject(next.project);return next.firstClipId;}
  if(getTalkingHeadLayout(p.id)){const next=appendTalkingHeadLayout(d.project,{id:p.id,start:at,duration,title:v.title,subtitle:v.subtitle,unit:v.unit,primary:v.primary,secondary:v.secondary,presenterAssetId:assetId,visualAssetId:v.secondAssetId||undefined,backgroundAssetId:v.thirdAssetId||undefined},zh);d.replaceProject(next.project);return next.firstClipId;}
  if(p.id===PROOF_BOARD_ID){const next=appendProofBoard(d.project,{title:v.title,duration,start:at,beforeAssetId:assetId,afterAssetId:v.secondAssetId||undefined,timelineAssetId:v.thirdAssetId||undefined,primary:v.primary},zh);d.replaceProject(next.project);return next.firstClipId;}
  if(p.id==='comparison'||p.id==='paragraph'){const next=appendSuperDouTemplate(d.project,{kind:p.id,title:v.title,duration,start:at,leftAssetId:assetId,rightAssetId:v.secondAssetId||undefined,leftLabel:p.id==='comparison'?(zh?'原片':'Original'):(zh?'段落卡片':'Paragraph card'),rightLabel:zh?'加好特效':'With effects'},zh);d.replaceProject(next.project);return next.firstClipId;}
  if(p.category==='pip')return (await applyReferenceTool(d,{mode:'pip',shape:p.id as 'circle'|'rect',assetId,duration,x:v.x,y:v.y,size:v.size,border:v.primary})).clipId;
  if(p.id==='pointer')return (await applyReferencePointer(d,normalizeReferencePointer({duration,label:v.title,value:v.subtitle,accent:v.primary}))).clipId;
  if(p.category==='motion')return (await applyReferenceTool(d,{mode:'keyframe',motion:p.id as ReferenceToolInput['motion'],duration,clipId:targetId})).clipId;
  if(p.category==='graphic'&&['version','price','short'].includes(p.id))return (await applyReferenceTitle(d,normalizeReferenceTitle({variant:p.id as ReferenceTitleVariant,title:v.title,unit:v.unit,duration,face:v.primary,extrusion:v.secondary,foregroundId:assetId}))).clipId;
  return fail('Unsupported resource route: '+p.id);
}
type ResourceResult={ok:true;resource_id:string;clip_id?:string;affected_clips:Array<{clip_id:string;track_id:string;start:number;duration:number;kind:string}>;assets:Array<{asset_id:string;name:string;kind:string}>;placement:string;applied_parameters:ResourceValues;project_changed:boolean};
function summarize(before:Project,after:Project,p:ResourcePreset,v:ResourceValues,placement:string,clipId?:string):ResourceResult{
  const changed=after.clips.filter(c=>JSON.stringify(c)!==JSON.stringify(before.clips.find(b=>b.id===c.id)));
  const assets=after.assets.filter(c=>!before.assets.some(b=>b.id===c.id));
  if(clipId&&!after.clips.some(c=>c.id===clipId))fail('Resource returned missing clip');
  if(p.category!=='caption'&&!changed.length&&!clipId)fail('Resource produced no timeline changes');
  return {ok:true,resource_id:p.id,clip_id:clipId,affected_clips:changed.map(c=>({clip_id:c.id,track_id:c.trackID,start:c.start,duration:c.duration,kind:c.kind})),assets:assets.map(a=>({asset_id:a.id,name:a.name,kind:a.kind})),placement,applied_parameters:v,project_changed:JSON.stringify(before)!==JSON.stringify(after)};
}
/** Agent tool boundary only: manual UI preview/application retains its separate contract. */
export async function applyAgentEditingResource(store:ProjectStore,args:Args){
  const {evidence,toolArgs}=guardAgentResource(preset(args),args,store);
  const result=await applyEditingResource(store,toolArgs);
  return {...result,...(evidence.length?{declared_evidence_refs:evidence,evidence_status:'declared; not independently verified'}:{})};
}
export async function applyEditingResource(store:ProjectStore,args:Args,localeZh=false):Promise<ResourceResult>{
  const {p,v,target,start,placement}=options(store,args,false);
  const original=store.project,identity=store.filePath,before=cloneProject(original),signature=JSON.stringify(original);
  const draft=detached(store,start);
  try {
    const clipId=await run(draft,p,v,target?.id,localeZh);
    const result=summarize(before,draft.project,p,v,placement,clipId);
    if(store.project!==original||store.filePath!==identity||JSON.stringify(store.project)!==signature)fail('Project changed during resource preparation; retry');
    if(result.project_changed){
      store.replaceProject(draft.project,true,{role:'Motion',label:'Apply resource: '+p.titleEn,toolName:'apply_editing_resource'});
      // Warm the actual newly inserted assets only after atomic commit; preview never queues them.
      result.assets.forEach(a=>{const asset=store.project.assets.find(x=>x.id===a.asset_id);if(asset)void store.warmAsset(asset).catch(()=>{});});
    }
    return result;
  } finally { draft.dispose(); }
}
type Block = {type:'text';text:string}|{type:'image';data:string;mimeType:string};
export async function previewEditingResource(store:ProjectStore,args:Args):Promise<Block[]>{
  const {p,v,target,start,placement,previewTime}=options(store,args,true);
  const text=(v:unknown):Block=>({type:'text',text:JSON.stringify(v)});
  if(previewTime!==undefined&&(p.category==='sound'||getOpenDesignPreset(p.id)))fail('preview_time is not supported for standalone audio or motion strips; omit it');
  if(p.category==='sound')return [text({ok:true,resource_id:p.id,preview_type:'raw-wav-base64',audio_base64:previewReferenceSound(p.id as ReferenceSound),mimeType:'audio/wav',gain_applied:false,requested_gain:v.gain,project_changed:false})];
  if(getOpenDesignPreset(p.id)){
    const output=await previewOpenDesignMotion(store,odSettings(p,v));
    return [{type:'image',data:output.base64,mimeType:'image/jpeg'},text({ok:true,resource_id:p.id,preview_type:'actual-rendered-motion-strip',content_status:'Preview only; input/sample content not verified evidence.',times:output.times,project_changed:false})];
  }
  if(p.category==='caption'&&!buildCaptionBlocks(store.project,store.transcripts).length)fail('Caption preview requires timeline captions');
  const draft=detached(store,start),before=cloneProject(draft.project);
  try {
    const clipId=await run(draft,p,v,target?.id);
    const result=summarize(before,draft.project,p,v,placement,clipId);
    const clip=draft.project.clips.find(c=>c.id===clipId);
    const time=previewTime??(p.category==='caption'?start:clip?clip.start+Math.min(clip.duration*.5,.5):start);
    const img=await renderTimelineFrameJpeg(draft.project,time,draft.transcripts,640);
    if(!img)fail('No rendered frame at preview_time; choose a visible timeline time');
    return [{type:'image',data:img!.toString('base64'),mimeType:'image/jpeg'},text({ok:true,resource_id:p.id,preview_type:'actual-timeline-frame',content_status:'Preview only; input/sample content not verified evidence.',preview_time:time,staged_clips:result.affected_clips.length,project_changed:false})];
  } finally { draft.dispose(); }
}

/** Native visual grant route only. No raw WAV/base64 audio is sent to a text or
 * image model. A preview is not a validated factual input or committed edit. */
export async function previewAgentEditingResource(store:ProjectStore,args:Args):Promise<Block[]>{
  const p=getResourcePreset(typeof args.resource_id==='string'?args.resource_id:'');
  if(p?.category==='sound')return [{type:'text',text:JSON.stringify({ok:true,status:'preview_unavailable',resource_id:p.id,project_changed:false,guidance:'Audio preview is not available through the image-granted Agent; no sound bytes were sent. Use exact SFX ID and gain, then inspect actual timeline audio metrics or user-approved audio workflow.'})}];
  return previewEditingResource(store,args);
}
