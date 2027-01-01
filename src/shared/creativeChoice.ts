/** Local, optional preference sheet. These values are editorial choices, never
 * provider authorization, approvals, or automatically generated media. */
export type CreativeChoiceField='format'|'duration'|'style'|'visual';
export type CreativeChoiceSelection=Partial<Record<CreativeChoiceField,string>>;
type Bilingual=readonly [string,string];
export interface CreativeChoiceOption {id:string;label:Bilingual;brief:string;}
export interface CreativeChoiceQuestion {id:CreativeChoiceField;title:Bilingual;recommended:string;options:readonly CreativeChoiceOption[];}
export interface CreativeChoiceContext {emptyTimeline:boolean;initialConversation:boolean;internalDirector:boolean;width:number;height:number;assetCount:number;hasAttachments:boolean;settingsLocked?:boolean;}
const option=(id:string,zh:string,en:string,brief:string):CreativeChoiceOption=>({id,label:[zh,en],brief});
const fields={
 format:{id:'format',title:['画幅','Aspect ratio'],options:[option('wide','16:9 横屏','16:9 Landscape','16:9'),option('vertical','9:16 竖屏','9:16 Portrait','9:16'),option('square','1:1 方屏','1:1 Square','1:1')]},
 duration:{id:'duration',title:['时长','Duration'],options:[option('10','10 秒','10 sec','约10秒'),option('15','15 秒','15 sec','约15秒'),option('30','30 秒','30 sec','约30秒'),option('45','45 秒','45 sec','约45秒')]},
 style:{id:'style',title:['视觉调性','Style'],options:[option('editorial','现代简约','Modern editorial','现代简约，清晰层级与留白'),option('cinematic','电影感','Cinematic','电影感，克制用色与光影'),option('kinetic','节奏动效','Kinetic motion','鲜明节奏动效，高对比视觉层级'),option('warm','温暖叙事','Warm storytelling','温暖自然叙事')]},
 visual:{id:'visual',title:['画面来源','Visual approach'],options:[option('existing','优先已有素材','Prefer existing media','优先当前合法项目素材与自然剪辑'),option('motion','MG / 本地动效','Local motion graphics','MG、本地可声明动效与原生图层'),option('mixed','素材 + 动效','Media + motion','现有素材与本地动效结合；缺少素材时明确说明'),option('generated','按需生成素材','Generated if authorized','仅在用户已有明确模型与费用授权时选择生成图像/视频；否则先明确缺口，不自动外部调用')]},
} satisfies Record<CreativeChoiceField,Omit<CreativeChoiceQuestion,'recommended'>>;
const delegated=/(?:自己(?:来|决定|设计|安排|发挥|创作)|自行(?:决定|设计|安排|发挥|创作)|自由发挥|交给你|都听你的|你(?:来|看着办|决定|设计)|自动(?:选择|设计|安排|决定|模式|吧|即可|就行|[。！!，,\s]|$)|不用问|不必问|惊艳到我|\b(?:surprise me|your choice|you decide|choose for me|take creative control|design it yourself)\b)/iu;
const creation=/(?:制作|创作|做(?:一个|一条|一部|个)|剪(?:辑|一个|一条)|设计|\b(?:create|make|produce|design|edit)\b)/iu;
const artifact=/(?:短片|视频|迎新|欢迎片|宣传片|广告片|片头|预告片|口播片|成片|\b(?:video|film|trailer|promo|intro)\b)/iu;
/** Only a genuinely open first production request, not an edit/QA/ask.
 * Unknown details stay unspecified if the user never opens the sheet. */
export function suggestCreativeChoices(prompt:string,ctx:CreativeChoiceContext):CreativeChoiceQuestion[]{
 if(!ctx.emptyTimeline||!ctx.initialConversation||!ctx.internalDirector||prompt.trim().length<4||prompt.length>2000||delegated.test(prompt)||!creation.test(prompt)||!artifact.test(prompt)||/[?？]|(?:怎么|如何|是否|能不能|可以吗|先看看|仅汇报|不要剪|不修改|\b(?:how|whether|what is)\b)/iu.test(prompt)||/(?:只|仅|only)\s*(?:加|删|改|替换|调整|add|trim|change)/iu.test(prompt))return [];
 const p=prompt.toLowerCase(),out:CreativeChoiceQuestion[]=[];
 const format=/(?:抖音|小红书|shorts|tiktok|reels)/iu.test(p)?'vertical':ctx.height>ctx.width?'vertical':ctx.height===ctx.width?'square':'wide';
 if(!ctx.settingsLocked&&!/(?:16\s*[:：/]\s*9|9\s*[:：/]\s*16|1\s*[:：/]\s*1|横屏|竖屏|方屏|portrait|landscape|square|保持(?:原|现有)画幅)/iu.test(p))out.push({...fields.format,recommended:format});
 if(!/(?:\d+(?:\.\d+)?\s*(?:秒|分钟|分半|s\b|min\b|seconds?\b|minutes?\b)|[一二三四五六七八九十百两半]+\s*(?:秒|分钟)|保持原时长)/iu.test(p))out.push({...fields.duration,recommended:/(?:片头|intro)/iu.test(p)?'10':/(?:宣传片|广告片|promo|广告|trailer)/iu.test(p)?'30':'15'});
 if(!/(?:电影感|纪录片|纪实|复古|极简|简约|现代|高级感|卡通|动漫|科幻|赛博|黑金|红金|暖色|冷色|科技感|清新|风格|调性|cinematic|documentary|minimal|editorial|style|retro|cartoon|warm|kinetic)/iu.test(p))out.push({...fields.style,recommended:/(?:欢迎|迎新|新年|祝福)/iu.test(p)?'warm':/(?:口播|科技|产品|介绍)/iu.test(p)?'editorial':'kinetic'});
 if(!/(?:使用|用)(?:我(?:的|上传的)|现有|已有|实拍|代码|动画|素材|图片|照片)|不要(?:代码|生成|动画)|(?:实拍|生图|生视频|文生视频|图生视频|mg\b|motion graphics|animation|footage|generated media)/iu.test(p))out.push({...fields.visual,recommended:ctx.assetCount||ctx.hasAttachments?'mixed':'motion'});
 // One missing dimension is not enough reason for another UI surface.
 return out.length>=2?out:[];
}
/** Recompute from the current questions so stale, unknown or forged choices
 * cannot add unrelated instructions. Only fixed option text enters the prompt. */
export function applyCreativeChoices(prompt:string,questions:readonly CreativeChoiceQuestion[],selection:CreativeChoiceSelection):string{
 const selected=questions.flatMap(q=>{const chosen=q.options.find(x=>x.id===selection[q.id]);return chosen?[q.title[0]+'：'+chosen.brief]:[];});
 return selected.length?prompt+'\n\n[用户选择的创意偏好，仅约束本次创作简报，不是权限或费用授权]\n'+selected.join('\n')+'\n未选择的项由导演自行判断。除已明确授权范围，不得外发素材、购买或调用额外付费模型。':prompt;
}
/** Local transient scope identity; raw files and preview bytes are not retained. */
export function creativeChoiceScope(input:{prompt:string;projectIdentity:string;sessionIdentity:string;modelIdentity:string;revisionIdentity:string;attachmentIds:readonly string[]}):string{
 return JSON.stringify([input.prompt,input.projectIdentity,input.sessionIdentity,input.modelIdentity,input.revisionIdentity,[...input.attachmentIds]]);
}
