import type {ResourceCatalogEntry} from '../../shared/editingResourceCatalog';
import {getVisualIntent} from '../../shared/visualIntentCatalog';
import {parseAduDataPairs} from '../../shared/aduOriginalMotionPresets';
import {parseMetricRings} from '../../shared/talkingHeadMetricPresets';
import {parseVibeExplainerInput} from '../../shared/vibeExplainerMotionPresets';
import {buildCaptionBlocks} from '../../shared/captions';
import {clipEnd} from '../../shared/project';
import type {ProjectStore} from '../state';

type Args=Record<string,unknown>;
type Rule={fields:string[];description:string;validate?:(p:Args)=>boolean;assets?:string[]};
const text=(v:unknown)=>typeof v==='string'&&v.trim().length>0;
const parts=(v:unknown)=>typeof v==='string'?v.split('|').map(s=>s.trim()):[];
const decimal=(v:unknown)=>typeof v==='number'&&Number.isFinite(v);
const pair=(s:string)=>/^[^:：]+[:：]\s*-?\d+(?:\.\d+)?$/.test(s);
const strictPairs=(v:unknown,min:number,max:number)=>{const a=parts(v);return a.length>=min&&a.length<=max&&a.every(pair);};
const metricFields=['title','subtitle','unit','leftValue','rightValue'];
const factual:Record<string,Rule>={
 data_explainer:{fields:metricFields,description:'Two verified, same-unit numeric measurements and labels.',validate:p=>decimal(p.leftValue)&&decimal(p.rightValue)},
 jack_split_bars:{fields:metricFields,description:'Two verified comparable values and labels, not 64/88 defaults.',validate:p=>decimal(p.leftValue)&&decimal(p.rightValue)},
 pointer:{fields:['title','subtitle'],description:'Real visible detail/metric label and value; never default +64%.'},
 price:{fields:['title','unit'],description:'Verified amount and currency; never default 299.',validate:p=>typeof p.title==='string'&&/^\d+(?:\.\d+)?$/.test(p.title)},
 comparison:{fields:['title','assetId','secondAssetId'],assets:['assetId','secondAssetId'],description:'Two real visual assets, equivalent comparison; no placeholder proofs.'},
 proof_board:{fields:['title','assetId','secondAssetId'],assets:['assetId','secondAssetId'],description:'Real aligned original and result; optional real timeline capture. No synthetic evidence.'},
 od_edu_editorial_chart:{fields:['title','subtitle'],description:'2–8 verified label:value pairs (same units); no default chart.',validate:p=>strictPairs(p.subtitle,2,8)&&parts(p.subtitle).every(x=>Math.abs(Number(x.split(/[:：]/).at(-1)))<=1e9)},
 od_edu_stat:{fields:['title','subtitle'],description:'Verified 0–100% and label separated by |.',validate:p=>parts(p.subtitle).length===2&&/^(?:\d+(?:\.\d+)?)\s*%$/.test(parts(p.subtitle)[0])&&Number(parts(p.subtitle)[0].replace('%',''))<=100&&!!parts(p.subtitle)[1]},
 od_adu_spatial_data_city:{fields:['title','subtitle'],description:'2–5 verified nonnegative same-unit pairs.',validate:p=>typeof p.subtitle==='string'&&!!parseAduDataPairs(p.subtitle)},
 od_adu_decision_balance:{fields:['title','subtitle'],description:'Two verified comparable values; otherwise use conceptual labels without this chart.',validate:p=>typeof p.subtitle==='string'&&!!parseAduDataPairs(p.subtitle,2,2)},
 od_baicai_metric_ring_overlay:{fields:['title','subtitle'],description:'Actual 1–3 label:percent pairs, unknown represented as ?. No fabricated percent.',validate:p=>typeof p.subtitle==='string'&&!!parseMetricRings(p.subtitle)},
 od_vibe_time_compression:{fields:['title','subtitle'],description:'Actual prior/new durations; same scale and optional labels.',validate:p=>typeof p.subtitle==='string'&&!parseVibeExplainerInput('od_vibe_time_compression',p.subtitle).sample},
 od_vibe_document_evidence:{fields:['title','subtitle'],description:'Source|supplied excerpt|interpretation; never invented quote.',validate:p=>typeof p.subtitle==='string'&&!parseVibeExplainerInput('od_vibe_document_evidence',p.subtitle).sample},
 od_vibe_relation_topology:{fields:['title','subtitle'],description:'Actual supplied directed relationships, not assumed causality.',validate:p=>typeof p.subtitle==='string'&&!parseVibeExplainerInput('od_vibe_relation_topology',p.subtitle).sample},
 od_editorial_review_pins:{fields:['title','subtitle'],description:'Real percent positions and review notes.',validate:p=>strictPairs(parts(p.subtitle).map(s=>{const i=s.indexOf(':')>=0?s.indexOf(':'):s.indexOf('：');return i>0?s.slice(i+1)+':'+s.slice(0,i):''}).join('|'),1,8)&&parts(p.subtitle).every(x=>Number(x.split(/[:：]/)[0])>=0&&Number(x.split(/[:：]/)[0])<=100)},
 od_vibe_review_grid:{fields:['title','subtitle','assetId'],assets:['assetId'],description:'Real contact sheet, supplied selection markings; not autonomous AI review.',validate:p=>parts(p.subtitle).length>0&&parts(p.subtitle).every(x=>/^(?:0|[1-9]|1[0-2])$/.test(x))},
};
// This template paints a fixed illustrative dashboard, without an input contract for real chart values.
// Do not promote it to evidence or auto-apply it to a factual project until it has a verified safe renderer.
const previewOnly:Record<string,string>={od_editorial_metric_wall:'Fixed decorative dashboard; no numeric input contract. Preview/reference only for automated edits.'};
const conceptual:Record<string,string>={
 od_vibe_prompt_composer:'Simulated prompt, not actual AI interaction.',
 od_vibe_continuous_world:'Illustrative camera/semantic journey; not real project progress.',
 od_vibe_chapter_ruler:'Semantic navigation, not measured project state.',
 od_adu_card_assembly:'Illustrative assembly, not actual folder scan.',
 od_adu_semantic_portal:'Conceptual scene change; does not edit a real clip boundary.',
};
const requiredField=(p:Args,k:string)=>typeof p[k]==='number'?decimal(p[k]):text(p[k]);
export type DeclaredEvidence={kind:'asset'|'clip'|'user_statement';ref:string};
function validateEvidence(store:ProjectStore,v:unknown):DeclaredEvidence[]{
 if(!Array.isArray(v)||v.length<1||v.length>8)throw Error('Evidence required: 1–8 existing asset/clip IDs or user-supplied statement excerpts; not independently verified.');
 return v.map(x=>{
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>k!=='kind'&&k!=='ref'))throw Error('Invalid evidence_ref');
  const {kind,ref}=x as DeclaredEvidence;
  if(!['asset','clip','user_statement'].includes(kind)||!text(ref)||ref.length>500)throw Error('Invalid evidence reference');
  if(kind==='asset'&&!store.project.assets.some(a=>a.id===ref))throw Error('Evidence asset ID does not exist');
  if(kind==='clip'&&!store.project.clips.some(c=>c.id===ref))throw Error('Evidence clip ID does not exist');
  return {kind,ref};
 });
}
export function guardAgentResource(p:ResourceCatalogEntry,args:Args,store:ProjectStore):{evidence:DeclaredEvidence[];toolArgs:Args}{
 const {evidence_refs,intent,...toolArgs}=args;
 if(intent!==undefined&&(typeof intent!=='string'||!getVisualIntent(intent)))throw Error('Unknown resource intent');
 if(previewOnly[p.id])throw Error(previewOnly[p.id]);
 if(intent==='evidence'&&conceptual[p.id])throw Error(conceptual[p.id]+' Select actual evidence instead.');
 const parameters=(toolArgs.parameters??{}) as Args,rule=factual[p.id];
 const evidence=(rule||evidence_refs!==undefined)?validateEvidence(store,evidence_refs):[];
 if(rule){
   if(!parameters||typeof parameters!=='object'||Array.isArray(parameters))throw Error('Parameters must be an object');
   const missing=rule.fields.filter(k=>!Object.hasOwn(parameters,k)||!requiredField(parameters,k));
   if(missing.length)throw Error('Explicit factual parameters required: '+missing.join(', ')+'. '+rule.description);
   if(rule.validate&&!rule.validate(parameters))throw Error('Invalid factual parameters. '+rule.description);
   const assets=rule.assets?.map(k=>parameters[k])??[];
   if(assets.length){
     if(new Set(assets).size!==assets.length)throw Error('Comparison requires distinct visual assets');
     if(assets.some(id=>!store.project.assets.some(a=>a.id===id&&a.kind!=='audio')))throw Error('Required real visual asset missing');
     if(assets.some(id=>!evidence.some(e=>e.kind==='asset'&&e.ref===id)))throw Error('Evidence must reference each required visual asset ID');
   }
 }
 return {evidence,toolArgs};
}
export function resourceAgentReadiness(p:ResourceCatalogEntry,store?:ProjectStore){
 const needs:string[]=[],required=p.parameters.filter(x=>x.required).map(x=>x.key),rule=factual[p.id];
 const project=store?.project,visual=project?.assets.filter(a=>a.kind!=='audio')??[];
 const unlocked=project?.clips.filter(c=>!project.videoTracks.find(t=>t.id===c.trackID)?.locked)??[];
 const targets=unlocked.filter(c=>p.category==='transition'?
   ['image','video','solid'].includes(c.kind)&&unlocked.some(prev=>prev.trackID===c.trackID&&prev.id!==c.id&&prev.start<c.start&&prev.kind!=='audio'&&Math.abs(clipEnd(prev)-c.start)<=.12):
   ['image','video'].includes(c.kind)&&!c.transform?.keyframes?.length);
 if(required.some(k=>p.parameters.find(q=>q.key===k)?.type==='asset-id')&&!visual.length)needs.push('Import a real visual asset.');
 if(p.applyMode==='clip-effect'&&!targets.length)needs.push(p.category==='transition'?'Create adjacent unlocked visual clips.':'Select unlocked visual clip without keyframes.');
 if(p.id==='keyword'&&(!store||!buildCaptionBlocks(store.project,store.transcripts).some(b=>b.words.length)))needs.push('Enable real word-timed captions.');
 if(rule?.assets&&visual.length<rule.assets.length)needs.push('Import distinct real visuals for '+rule.assets.join(', ')+'.');
 const state=!p.mcpReady?'unavailable':previewOnly[p.id]?'illustrative_only':needs.length?'needs_input':rule?'needs_evidence':'ready_to_configure';
 const pacing=p.category==='sound'?'One selective accent at a meaningful cut; leave narration clear.':
 p.category==='transition'?'Use on a meaningful adjacent boundary; prefer continuity over repeated flashy transitions.':
 p.category==='caption'?'Project-wide style; keep readability and avoid duplicate caption layers.':
 p.category==='background'?'Maintain one consistent background anchor across related scenes.':
 p.category==='pip'?'Show real evidence as primary; keep presenter inset secondary and avoid duplicate audio.':
 'Choose one focal visual per semantic beat; duration and legibility must fit actual narration.';
 return {state,route_discovered:p.mcpReady,render_verified:false,requires_input:needs,required_parameters:[...new Set([...required,...rule?.fields??[]])],
  ...(p.applyMode==='clip-effect'?{eligible_target_clip_count:targets.length}:{}),
  ...(rule?{evidence_required:true,factual_contract:rule.description,evidence_status:'not verified by catalog'}:{}),
  ...(previewOnly[p.id]?{limitation:previewOnly[p.id]}:conceptual[p.id]?{limitation:conceptual[p.id]}:{}),pacing,
  scope:'A candidate, not a rendered result. Check exact parameters, selected assets and timeline before application.'};
}
