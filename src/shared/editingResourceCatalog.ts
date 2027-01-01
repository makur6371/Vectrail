import { normalizeReferenceTitle, type ReferenceTitleVariant } from './referenceLaunchEffects';
import { DATA_COLORS, DATA_EXPLAINER_ID } from './referenceDataExplainer';
import { TALKING_HEAD_LAYOUTS, getTalkingHeadLayout, TALKING_HEAD_LAYOUT_COLORS } from './talkingHeadLayoutPresets';
import { PIKA_ID } from './referencePika';
import { openDesignMotionThemes } from './openDesignMotionThemes';
import { openDesignPresets, getOpenDesignPreset, defaultOpenDesignTheme, supportsOpenDesignImage } from './openDesignPresets';
import { REFERENCE_GRIDS } from './referenceGrid';
import { RESOURCE_SOUNDS, RESOURCE_TRANSITIONS } from './referenceTools';
import { ZHOU_BACKDROPS } from './referenceZhou';
import { getVisualIntent, intentsForResource, type VisualIntentId } from './visualIntentCatalog';
export { visualIntents } from './visualIntentCatalog';

export const resourceCategories = [
  ['sound', '音效', 'Sounds'],
  ['background', '背景', 'Backgrounds'],
  ['caption', '字幕', 'Captions'],
  ['transition', '转场', 'Transitions'],
  ['pip', '画中画', 'Picture-in-picture'],
  ['motion', '关键帧与特效', 'Motion & effects'],
  ['graphic', '图文组件', 'Graphic elements'],
] as const;
export type ResourceCategory = typeof resourceCategories[number][0];
export type ResourcePreset = { id: string; category: ResourceCategory; titleZh: string; titleEn: string; tags?: string };

function group(category: ResourceCategory, entries: readonly (readonly [string, string, string, string?])[]): ResourcePreset[] {
  return entries.map(([id, titleZh, titleEn, tags]) => ({ id, category, titleZh, titleEn, tags }));
}

const soundNames = [['掠过','Whoosh'],['回闪','Flashback'],['提示','Ding'],['弹出','Pop'],['点击','Click'],['打字','Typing'],['重击','Impact'],['电波','Radio']] as const;
const transitionNames = [['溶解','Dissolve'],['过黑场','Dip to black'],['擦除','Wipe'],['左推','Slide left'],['上推','Slide up'],['推进','Zoom in'],['甩镜','Whip pan'],['闪白','White flash'],['圆形揭幕','Circle iris'],['拉远','Zoom out']] as const;

const baseResourcePresets = [
  ...TALKING_HEAD_LAYOUTS.map(p=>({id:p.id,category:'graphic' as const,titleZh:p.titleZh,titleEn:p.titleEn,tags:'口播排版 人物 素材 信息层次 鹿姐 reference layout native editable '+p.descriptionZh+' '+p.descriptionEn})),
  ...openDesignPresets.map(p => ({ id:p.id, category:"graphic" as const, titleZh:p.titleZh, titleEn:p.titleEn, tags:"OpenDesign Code Motion HTML animation 动效 " + (p.id.startsWith('od_vibe_') ? 'Vibe Motion-inspired 原创动效 ' : p.id.startsWith('od_caption_') ? '字幕 重点字幕 typography kinetic text alpha ' : p.id.startsWith('od_adu_') ? 'MotionGit 阿杜-inspired 原创动效 ' : '') + p.descriptionZh + " " + p.descriptionEn })),
  ...group('sound', RESOURCE_SOUNDS.map((id, i) => [id, ...soundNames[i], '音效 sfx'])),
  ...group('background', [
    ...REFERENCE_GRIDS.filter(g => g.id.endsWith('revised') || g.grid.geometry === 'flat').map((g): [string, string, string, string] => [
      g.id, g.grid.geometry === 'flat' ? '平面滚动网格' : g.grid.geometry === 'floor' ? '单透视网格' : '双透视网格', g.label, '点点学剪辑 方格 三维 grid scrolling',
    ]),
    ...ZHOU_BACKDROPS.map((p): [string, string, string, string] => [p.id, p.zh, p.en, '周惊蛰 教程 口播']),
    ['solid', '纯色底板', 'Solid color', '讲题 黑板 纯色'],
  ]),
  ...group('caption', [
    ['classic','经典白字','Classic white','口播 教程'],
    ['viralPill','口播胶囊','Speech pill','口播 黑底'],
    ['varietyYellow','综艺黄字','Variety yellow'],
    ['neonGlow','霓虹发光','Neon glow'],
    ['editorialMix','编辑风混排','Editorial mix'],
    ['layeredSerif','衬线层叠','Layered serif'],
    ['keyword','词级重点字','Timed keyword outline','Super豆 描边'],
  ]),
  ...group('transition', RESOURCE_TRANSITIONS.map((id, i) => [id, ...transitionNames[i], '切点 转场'])),
  ...group('pip', [
    ['circle','人物圆窗','Circle inset','奶盐 圆形'],
    ['rect','矩形录屏窗','Rectangle inset','教程 屏幕'],
    ['comparison','双画面对比','Before / after','Super豆 口播'],
  ]),
  ...group('motion', [
    ['fade_up','淡入上浮','Fade and rise','关键帧'],
    ['fade_in','原位淡入','Fade in place','关键帧'],
    ['slide_in','侧滑淡入','Slide and fade','关键帧'],
    ['pointer','定位环与指标','Pointer & metric','阿杜 追踪 图表'],
    ['recording_focus','录屏聚焦','Recording focus','周惊蛰 教程 放大'],
  ]),
  ...group('graphic', [
    ['data_explainer','数据讲解 · 双柱动效','Data explainer · Rising bars','数据 双柱 指标 对比 讲解 高亮'],
    ['jack_split_bars','双色分段数据对比','Jack split data bars','Jack 双柱 数据 对比'],
    ['jack_flow','三步流程＋圆窗','Jack three-step flow','Jack 流程 三卡 画中画'],
    ['pika_browser_gallery','暖纸 · 滚动浏览器教程','Pika tutorial gallery','Pika 镜头 光照 三列卡片 滚动'],
    ['proof_board','原片精剪 · 时间线对照','Before / after proof board','折光负形 口播剪辑 展示 时间线 真实录屏 对照'],
    ['paragraph','段落动效卡','Paragraph card','Super豆 章节'],
    ['chapter','章节索引','Chapter index','周惊蛰 教程 进度'],
    ['version','立体版本号','3D version','阿杜 3D字幕'],
    ['price','立体价格','3D price','阿杜 3D字幕'],
    ['short','立体短标题','3D headline','阿杜 3D字幕'],
  ]),
];

import { PROOF_BOARD_ID, proofBoardColors } from './referenceProofBoard';
import { originalMotionInput } from './originalMotionInputs';

export interface ResourceValues {
  duration: number; speed: number; primary: string; secondary: string;
  title: string; unit: string; subtitle: string; assetId: string; secondAssetId: string; thirdAssetId?: string;
  leftValue?: number; rightValue?: number;
  targetId: string; gain: number; size: number; x: number; y: number; themeId?: string; replaceClipId?: string;
}
export function createResourceValues(p: ResourcePreset): ResourceValues {
  const od = getOpenDesignPreset(p.id);
  const talkingHead=getTalkingHeadLayout(p.id);
  const reference = originalMotionInput(p.id);
  const theme = defaultOpenDesignTheme(p.id);
  const grid = REFERENCE_GRIDS.find(g => g.id === p.id)?.grid;
  const zhou = ZHOU_BACKDROPS.find(z => z.id === p.id);
  const title = p.category === 'graphic' && ['version','price','short'].includes(p.id)
    ? normalizeReferenceTitle({ variant: p.id as ReferenceTitleVariant }) : undefined;
  return { duration: talkingHead?5:reference?.duration ?? (p.category === 'transition' ? .22 : (p.category === 'motion' && (p.id.startsWith('fade_') || p.id === 'slide_in')) ? .3
      : p.category === 'pip' && p.id !== 'comparison' ? 4 : p.id === 'pointer' ? 3.8 : title ? 2.6 : 5),
    speed: grid?.speed ?? 69,
    primary: talkingHead?TALKING_HEAD_LAYOUT_COLORS.primary:p.id===PROOF_BOARD_ID?proofBoardColors.paper:od ? theme.tokens.accent : grid?.background ?? zhou?.a ?? title?.face ?? (p.id === DATA_EXPLAINER_ID ? DATA_COLORS.mint : p.id === 'solid' ? '#19312c' : p.id === 'pointer' ? '#6cf4a6' : '#ffffff'),
    secondary: talkingHead?TALKING_HEAD_LAYOUT_COLORS.secondary:grid?.line ?? zhou?.b ?? title?.extrusion ?? (p.id === DATA_EXPLAINER_ID ? DATA_COLORS.gold : '#e1fcf0'),
    themeId: od ? theme.id : undefined, title: talkingHead?talkingHead.title:p.id===PROOF_BOARD_ID?'口播 · 前后对照':reference ? reference.title : od ? od.titleZh : title?.title ?? (p.id === 'pointer' ? '指标变化' : ''), unit: talkingHead?talkingHead.unit:p.id === PIKA_ID ? 'camera' : title?.unit ?? '',
    subtitle: talkingHead?talkingHead.subtitle:reference ? reference.subtitle : p.id==='od_editorial_folder_index'?'脚本|素材|参考|工程|预览|成片':p.id==='od_editorial_accordion'?'概念|示例|结果':p.id==='od_editorial_review_pins'?'':od ? od.descriptionZh : p.id === 'pointer' ? '+64%' : '', assetId: '', secondAssetId: '', thirdAssetId:'', targetId: '', gain: -12,
    ...(p.id === DATA_EXPLAINER_ID ? {leftValue:36,rightValue:62} : p.id === 'jack_split_bars' ? {leftValue:64,rightValue:88} : {}),
    size: p.category === 'caption' ? 64 : p.id === 'pointer' ? .13 : .23,
    x: p.id === 'pointer' ? .66 : .85, y: p.id === 'pointer' ? .51 : .38 };
}

export type ResourceParameter = {
  key: keyof ResourceValues;
  type: 'number'|'string'|'color'|'asset-id'|'clip-id'|'enum';
  required?: boolean;
  defaultValue?: string|number;
  min?:number;
  max?:number;
  maxLength?:number;
  options?:string[];
  description:string;
};
export type ResourceApplyMode = 'asset'|'project-style'|'clip-effect'|'timeline-content';
export type ResourcePreviewFidelity = 'rendered'|'illustrative'|'audio';
/** Execution families are independent from the human gallery tab. For example
 * 66 real Code Motion presets currently live in the graphic gallery. */
export const resourceExecutionFamilies=['code_motion','background','caption_style','sound','transition','clip_effect','visual_layout'] as const;
export type ResourceExecutionFamily=typeof resourceExecutionFamilies[number];
function executionFamily(p:ResourcePreset,route:string,mode:ResourceApplyMode):ResourceExecutionFamily{
  if(route==='renderOpenDesignMotion')return 'code_motion';
  if(p.category==='background')return 'background';if(p.category==='caption')return 'caption_style';
  if(p.category==='sound')return 'sound';if(p.category==='transition')return 'transition';
  return mode==='clip-effect'?'clip_effect':'visual_layout';
}
const visualSearchAliases:Readonly<Record<string,readonly string[]>>={
 od_product_light_leak:['光效','漏光','电影片头','电影感','cinematic light','film opening'],
 od_product_liquid:['光效','液态光影','主视觉','流体','fluid light','abstract hero'],
 od_product_logo_outro:['片尾','收束','品牌落版','logo reveal','end card'],
 od_product_glitch_title:['文字动效','动态字幕','动态标题','色散','kinetic title','glitch text'],
 od_edu_kinetic:['文字动效','动态标题','大字','kinetic typography','animated headline'],
 od_editorial_chapter_grain:['颗粒质感','霓彩','渐变','章节开幕','grain texture','gradient chapter'],
 od_vibe_halftone_chapter:['颗粒质感','网点','章节开幕','halftone texture'],
 od_product_warm_grain:['颗粒质感','胶片感','film grain'],
 od_adu_semantic_portal:['环形','同心圆','圆形揭幕','concentric aperture','abstract reveal'],
 od_vibe_focus_spotlight:['光效','聚光','暗景','spotlight','focus light'],
 od_hook_cinematic_spot:['光效','聚光','真人蒙版','spotlight','reveal mask'],
 od_hook_flash_focus:['光效','瞬闪','聚焦','flash focus'],
 od_caption_orbit:['环形文字','环绕','orbiting text'],
 od_caption_ice_drift:['粒子','微粒','轻飘','floating particles','floating words'],
 od_editorial_type_frame:['文字动效','动态标题','双语排版','framed title'],
 od_editorial_triptych:['开场','蒙太奇','分屏','triptych','split panels'],
 od_vibe_continuous_world:['连续动画','空间漫游','continuous scene'],
};
/** Some existing presets contain fixed illustrative chrome. Surface that to
 * the Agent rather than passing stock labels off as a custom-designed scene. */
const creativeNotes:Readonly<Record<string,string>>={
 od_product_light_leak:'Includes a fixed small A NEW PERSPECTIVE label and graphic progress line; not a countdown or fully custom layout.',
 od_product_liquid:'Includes fixed FLUID HERO and DISCOVER MORE decoration; use for a promotional visual, not an unrestricted scene.',
 od_product_promo:'Animated illustrative UI/dashboard, not actual live product interaction or factual metrics.',
 od_product_logo_outro:'Generated geometric mark, not the user’s real logo unless separately provided and composed.',
 od_adu_semantic_portal:'Concentric graphic reveal of two concepts; not a time countdown, real metric, or clip-boundary transition.',
};
function searchAliases(p:ResourcePreset,family:ResourceExecutionFamily):string[]{
 const generic=family==='code_motion'?['动画','代码动效','动态画面','code motion','animation']:
  family==='caption_style'?['字幕样式','静态字幕样式','caption style']:
  family==='clip_effect'?['片段关键帧','clip keyframe']:
  family==='sound'?['音效','sound effect']:
  family==='background'?['背景板','backdrop']:[];
 // These are generated headline overlays, not automatic speech transcription.
 const headline=p.id.startsWith('od_caption_')?['文字动效','动态字幕','重点文字','动态标题','kinetic typography']:[];
 return [...new Set([...generic,...headline,...(visualSearchAliases[p.id]??[])])];
}

export interface ResourceCatalogEntry extends ResourcePreset {
  previewFidelity: ResourcePreviewFidelity;
  executionFamily:ResourceExecutionFamily;
  searchAliases:string[];
  creativeNote?:string;
  route: string;
  applyMode: ResourceApplyMode;
  requires: string[];
  parameters: ResourceParameter[];
  useCases: string[];
  visualIntents: VisualIntentId[];
  mcpReady: boolean;
  mcpTool?:string;
}

function describePreset(p: ResourcePreset): ResourceCatalogEntry {
  const defaults=createResourceValues(p);
  const parameters: ResourceParameter[]=[];
  const requires: string[]=[];
  const param = (key: keyof ResourceValues,type: ResourceParameter['type'],description:string,
      opts:Partial<ResourceParameter>={})=>{
    const v=defaults[key];
    parameters.push({key,type,description,...(v!==undefined?{defaultValue:v}:{}),...opts});
  };
  const number=(key:keyof ResourceValues,min:number,max:number,desc:string,defaultValue?:number)=>param(key,'number',desc,{min,max,...(defaultValue!==undefined?{defaultValue}:{})});
  const color=(key:'primary'|'secondary',desc:string)=>param(key,'color',desc);
  const title=(maxLength:number,description='Editable headline or visible text.')=>param('title','string',description,{maxLength});
  const duration=(min:number,max:number)=>number('duration',min,max,'Requested seconds; actual placement is frame-snapped.');
  const asset=(required=false,key:'assetId'|'secondAssetId'='assetId',description='Existing project image/video asset ID; no filesystem path.')=>param(key,'asset-id',description,{required});
  const isOpenDesign=Boolean(getOpenDesignPreset(p.id));
  const grid=REFERENCE_GRIDS.some(g=>g.id===p.id);
  const zhou=ZHOU_BACKDROPS.some(z=>z.id===p.id);
  const target=p.category==='transition'||p.category==='motion'&&!['pointer','recording_focus'].includes(p.id);
  let route:string;
  let applyMode:ResourceApplyMode='timeline-content';
  let previewFidelity:ResourcePreviewFidelity='illustrative';
  let useCases:string[]=[];
  if(isOpenDesign){
    route='renderOpenDesignMotion';
    previewFidelity='rendered';
    const reference=originalMotionInput(p.id);
    title(120);param('subtitle','string',reference ? reference.subtitleZh+' / '+reference.subtitleEn : 'Editable supporting copy (not a voiceover).',{maxLength:160});
    duration(.5,30);param('themeId','enum','Choose a full supported palette.',{options:openDesignMotionThemes.map(t=>t.id)});
    color('primary','Optional accent hex override. If omitted, selected theme supplies its own accent.');
    if(supportsOpenDesignImage(p.id)) asset(false,'assetId',p.id==='od_vibe_review_grid'?'Optional 4-column × 3-row equal-cell contact sheet, PNG/JPEG/WebP <= 2 MiB.':'Optional existing project still image: PNG/JPEG/WebP no larger than 2 MiB.');
    param('replaceClipId','clip-id','Optional saved OpenDesign clip of the same preset to re-render at its existing timeline position; omit start or match existing start.');
    requires.push('Local motion renderer; optional supplied image must be valid and local. Re-render requires an eligible unlocked saved motion clip and no overlap.');
    if(reference) requires.push('Illustrative animation; replace any example values with verified input. It does not perform an external AI call, scrape sources, or prove a real operation.');
    useCases=reference ? [reference.use,'Reusable original code motion with saved generator parameters'] : ['Product demo / product launch / feature walkthrough','Educational explainer and animated typography','Reusable code motion with saved generator parameters'];
  }else if(grid){
    route='placeReferenceGrid';previewFidelity='rendered';duration(1,30);
    color('primary','Grid background');color('secondary','Grid line color'); number('speed',-280,280,'Scrolling speed, pixels per second.');
    useCases=['Technical or educational scrolling grid backdrop'];
  }else if(zhou||p.id==='chapter'||p.id==='recording_focus'){
    route='applyZhouReference';if(zhou)previewFidelity='rendered';duration(p.id==='chapter'?3:1,p.id==='chapter'?120:30);
    if(zhou){color('primary','Background tone A');color('secondary','Background tone B');}
    if(p.id==='chapter'){title(120,'Chapter labels separated by |; 2–8 labels when provided, max 14 characters per label.');param('subtitle','string','Optional real chapter start seconds, e.g. 0|10|32|53. Uses a compact avatar rail instead of the legacy evenly timed intro.',{maxLength:120});asset(false,'assetId','Optional presenter avatar image; requires explicit chapter start times.');requires.push('When providing chapter labels specify at least two. Avatar rail requires real chapter starts, one per label.');}
    if(p.id==='recording_focus'){asset(true);requires.push('Existing source image/video asset.'); title(14);color('primary','Frame tone.');}
    if(p.id==='warm_room')asset(false);
    useCases=[p.id==='chapter'?'Tutorial section index':p.id==='recording_focus'?'Screen recording focus inset':'Tutorial or talk background'];
  }else if(p.id==='solid'){
    route='createSolidClip';duration(.3,30);color('primary','Solid background fill.');useCases=['Clean full-frame color backdrop'];
  }else if(p.category==='caption'){
    route='setProjectCaptionStyle';applyMode='project-style';number('size',14,160,'Caption font size.');
    requires.push('Changes project-wide style only, not transcript; ordinary styles may be configured before enabling captions.');
    if(p.id==='keyword'){param('title','string','Comma-separated emphasis keywords.',{required:true,maxLength:120});requires.push('Existing enabled word-timed captions on timeline and nonempty keywords.');}
    useCases=['Talking-head or narration captions','Tutorial emphasis'];
  }else if(p.category==='sound'){
    route='applyReferenceTool.sound';applyMode='asset';previewFidelity='audio';number('gain',-36,3,'Audio gain, dB.');
    useCases=['Accent a cut, transition, action or text entrance with generated sound'];
  }else if(p.category==='transition'){
    route='applyReferenceTool.transition';applyMode='clip-effect';duration(.04,1.6);
    param('targetId','clip-id','Incoming clip ID (same-track preceding neighbor within .12 s).',{required:true});
    requires.push('Two adjacent visual clips on the same unlocked track; incoming kind image/video/solid; duration capped at half either clip.');
    useCases=['Apply a transition at a specific existing clip boundary'];
  }else if(p.id===DATA_EXPLAINER_ID){
    route='appendDataExplainer';duration(2,30);title(32);param('subtitle','string','First label.',{maxLength:16});
    param('unit','string','Second label.',{maxLength:16});number('leftValue',0,99999999,'Actual first value.',36);number('rightValue',0,99999999,'Actual second value.',62);
    color('primary','First bar color');color('secondary','Second bar color');asset(false);useCases=['Numeric comparison with editable chart and optional presenter inset'];
  }else if(p.id==='jack_split_bars'||p.id==='jack_flow'){
    route='appendJackTemplate';duration(2,20);title(24);param('subtitle','string','First item name.',{maxLength:16});param('unit','string','Second item name.',{maxLength:16});
    if(p.id==='jack_flow')param('secondAssetId','string','Third item name; legacy field name, not an asset ID here.',{maxLength:16});
    else{number('leftValue',0,99999999,'Actual first value.',64);number('rightValue',0,99999999,'Actual second value.',88);}
    asset(false);useCases=['Process explanation or metric comparison with optional presenter'];
  }else if(p.id===PIKA_ID){
    route='appendPikaGallery';duration(1,30);title(32);param('subtitle','string','Highlighted keyword.',{maxLength:10});param('unit','enum','Example set.',{options:['camera','lighting'],defaultValue:'camera'});asset(false);
    useCases=['Camera or lighting tutorial gallery'];
  }else if(getTalkingHeadLayout(p.id)){
    route='appendTalkingHeadLayout';duration(1,30);title(28);
    param('subtitle','string','Editable supporting subtitle.',{maxLength:42});param('unit','string',p.id==='talking_head_spatial_labels'?'1–3 keywords separated by |.':'Editable supporting label.',{maxLength:50});
    color('primary','Background paper');color('secondary','Accent color');
    if(p.id!=='talking_head_spatial_labels')asset(false,'assetId','Presenter visual, preferably already transparent. Non-alpha footage uses a framed inset; no automatic background removal.');
    asset(false,'secondAssetId','Main real visual asset; missing media is labeled, not fabricated.');param('thirdAssetId','asset-id','Optional background visual.');
    requires.push('Native editable title/media/solid layers; supplied media must be aligned at source start or trimmed manually afterward. No duplicate source audio. Transparent presenter requires prepared alpha asset; otherwise framed fallback.');
    useCases=['Talking-head editorial layout with real media',getTalkingHeadLayout(p.id)!.descriptionZh,getTalkingHeadLayout(p.id)!.descriptionEn];
  }else if(p.id===PROOF_BOARD_ID){
    route='appendProofBoard';previewFidelity='illustrative';duration(1,30);title(36);
    color('primary','Paper backdrop');asset(false,'assetId','Original unedited footage; aligned source starting at zero.');
    asset(false,'secondAssetId','Edited result from same source, manually aligned before import.');
    param('thirdAssetId','asset-id','Optional real timeline screenshot or capture, no invented evidence.');
    requires.push('Uses existing project media; missing slots explicitly marked as placeholders. No duplicated audio; select aligned original and edited media. Short video tails labeled, not frozen for proof.');
    useCases=['Genuine before/after portfolio with timeline capture','Outer case presentation for the same source; no fake evidence'];
  }else if(p.id==='comparison'||p.id==='paragraph'){
    route='appendSuperDouTemplate';duration(1,30);title(32);asset(false,'assetId','Optional existing visual asset (left/primary).');
    if(p.id==='comparison'){asset(false,'secondAssetId','Optional existing visual asset (right).');requires.push('Omitted left/right asset IDs use illustrative placeholders, not real A/B media.');}
    useCases=['Before/after comparison or paragraph explanation'];
  }else if(p.category==='pip'){
    route='applyReferenceTool.pip';duration(.3,30);asset(true);
    requires.push('Existing image/video asset; not an audio asset.');color('primary','Inset border');
    number('x',.05,.95,'Normalized horizontal center');number('y',.05,.95,'Normalized vertical center');number('size',.05,.65,'Normalized inset size');
    useCases=['Speaker or screen insert on an overlay layer'];
  }else if(p.id==='pointer'){
    route='applyReferencePointer';duration(1,15);title(20);param('subtitle','string','Metric label value.',{maxLength:14});color('primary','Pointer accent');
    useCases=['Locate a metric or on-screen detail'];
  }else if(target){
    route='applyReferenceTool.keyframe';applyMode='clip-effect';duration(.05,2);
    param('targetId','clip-id','Existing target clip ID.',{required:true});requires.push('Unlocked image/video clip, no existing transform keyframes.');
    useCases=['Add an entrance animation to a selected clip'];
  }else{
    route='applyReferenceTitle';duration(.7,15);title(p.id==='short'?6:10);if(p.id==='price')param('unit','string','Price unit.',{maxLength:4});color('primary','Foreground face');color('secondary','Extrusion tint');asset(false);
    useCases=['3D text headline, version label, or price annotation'];
  }
  const intentMatches=intentsForResource(p.id);
  const family=executionFamily(p,route,applyMode);
  return {...p,route,applyMode,previewFidelity,executionFamily:family,searchAliases:searchAliases(p,family),...(creativeNotes[p.id]?{creativeNote:creativeNotes[p.id]}:p.id.startsWith('od_caption_')?{creativeNote:'Animated headline/keyword layer; not word-timed transcript generation.'}:{}),requires,parameters,useCases:[...useCases,...intentMatches.map(x=>`${x.zh} / ${x.en}`)],visualIntents:intentMatches.map(x=>x.id),mcpReady:true,mcpTool:'apply_editing_resource'};
}
export const resourcePresets: ResourceCatalogEntry[]=baseResourcePresets.map(describePreset);
export function getResourcePreset(id: string): ResourceCatalogEntry|undefined {
  return resourcePresets.find(p=>p.id===id);
}
export function listResourcePresets(filters:{category?:ResourceCategory;family?:ResourceExecutionFamily;query?:string;mcpReady?:boolean;intent?:VisualIntentId}={}):ResourceCatalogEntry[] {
  const normalize=(v:string)=>v.normalize('NFKC').trim().toLowerCase();
  const query=normalize(filters.query??''),words=query.split(/\s+/).filter(Boolean);
  const matching=resourcePresets.filter(p=>(!filters.category||p.category===filters.category) &&
    (!filters.family||p.executionFamily===filters.family) &&
    (filters.mcpReady===undefined||p.mcpReady===filters.mcpReady) &&
    (!filters.intent||p.visualIntents.includes(filters.intent)) &&
    words.every(word=>normalize([p.titleZh,p.titleEn,p.tags??'',p.id,...p.useCases,...p.searchAliases].join(' ')).includes(word)));
  const ids=getVisualIntent(filters.intent??'')?.ids as readonly string[]|undefined;
  if(ids)return matching.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));
  if(!query)return matching;
  const score=(p:ResourceCatalogEntry)=>{
    const titles=[p.id,p.titleZh,p.titleEn].map(normalize),aliases=p.searchAliases.map(normalize);
    return (titles.includes(query)?200:0)+(titles.some(t=>t.includes(query))?80:0)+(aliases.includes(query)?60:0)+words.reduce((n,w)=>n+(titles.some(t=>t.includes(w))?15:0)+(aliases.some(t=>t.includes(w))?7:0),0);
  };
  return matching.sort((a,b)=>score(b)-score(a));
}
export function searchResourcePresets(category:ResourceCategory,query:string):ResourceCatalogEntry[]{
  return listResourcePresets({category,query});
}
