import { addTrack, cloneProject, hexToRgba, makeClipsForAsset, newId, snapFrame } from './project';
import type { Clip, MediaAsset, Project } from './types';

export const TALKING_HEAD_LAYOUTS = [
  {id:'talking_head_surround',titleZh:'口播排版 · 包围式',titleEn:'Talking head · Surround',descriptionZh:'主素材为焦点，人物圆角窗或透明抠像在右下角，背景包围主体。',descriptionEn:'Hero visual framed by an editorial backdrop, with presenter inset.',title:'一杯咖啡的细节',subtitle:'从真实画面进入讲解',unit:'真实体验'},
  {id:'talking_head_vertical_stack',titleZh:'口播排版 · 上中下',titleEn:'Talking head · Vertical stack',descriptionZh:'顶部圆形人物窗，中间标题，底部大素材窗。',descriptionEn:'Round presenter at the top, headline in the middle, media below.',title:'先讲清一个概念',subtitle:'从例子到结论',unit:'知识讲解'},
  {id:'talking_head_layered_overlap',titleZh:'口播排版 · 叠加空间',titleEn:'Talking head · Layered overlap',descriptionZh:'人物跨越上方标题区和下方实拍区，透明素材更自然。',descriptionEn:'Presenter overlaps the boundary between headline and visual.',title:'让人物连接画面',subtitle:'用画面补充内容',unit:'重点说明'},
  {id:'talking_head_triptych',titleZh:'口播排版 · 三段式',titleEn:'Talking head · Three bands',descriptionZh:'标题区、素材与人物区、字幕区各自占一段。',descriptionEn:'Three distinct editorial bands for title, media and subtitle.',title:'一个有说服力的观点',subtitle:'画面支持这句结论',unit:'核心内容'},
  {id:'talking_head_upper_lower',titleZh:'口播排版 · 上下结构',titleEn:'Talking head · Upper/lower',descriptionZh:'上半部人物与标题气泡，下半部实拍素材，字幕位于交界。',descriptionEn:'Presenter and callout above, supporting scene below; subtitle bridges them.',title:'把例子讲具体',subtitle:'实际使用才有说服力',unit:'看看这里'},
  {id:'talking_head_spatial_labels',titleZh:'口播排版 · 空间关键词',titleEn:'Talking head · Spatial labels',descriptionZh:'真实素材铺成背景，侧边浮出三条空间错层关键词。',descriptionEn:'A genuine visual with three staggered keyword cards.',title:'从细节读懂画面',subtitle:'关键词按讲述顺序揭示',unit:'观察|对照|总结'},
  {id:'talking_head_hero',titleZh:'口播排版 · 主题突出',titleEn:'Talking head · Theme hero',descriptionZh:'大标题、中心人物和多层背景素材突出唯一主题，底部放字幕。',descriptionEn:'One dominant title, centered presenter, supporting backdrop and lower subtitle.',title:'抓住一个核心主题',subtitle:'让画面和讲述相互支持',unit:'今日主题'},
] as const;
export type TalkingHeadLayoutId = typeof TALKING_HEAD_LAYOUTS[number]['id'];
export const getTalkingHeadLayout = (id:string) => TALKING_HEAD_LAYOUTS.find(layout=>layout.id===id);
export const TALKING_HEAD_LAYOUT_COLORS = {primary:'#E6DDD1', secondary:'#A63E52', ink:'#282421', paper:'#FAF6ED', matte:'#27292D', muted:'#675F56'};
type Box = {x:number;y:number;w:number;h:number};
type Geometry = {
  presenter?:Box; visual:Box; title:Box; subtitle:Box; unit?:Box;
  mode:'rect'|'circle'|'overlap'|'none';
};
const B=(x:number,y:number,w:number,h:number):Box=>({x,y,w,h});
/** Normalized center and size. Both aspect ratios preserve text safe areas and distinct visual hierarchy. */
export function talkingHeadLayoutGeometry(id:string,width:number,height:number):Geometry {
  const tall=width<height;
  const circle=(x:number,y:number,d:number)=>{const size=d*Math.min(width,height);return B(x,y,size/width,size/height)};
  switch(id){
    case 'talking_head_surround':return tall
      ?{visual:B(.48,.44,.83,.46),presenter:B(.72,.72,.35,.31),title:B(.5,.125,.86,.11),subtitle:B(.43,.91,.73,.09),unit:B(.26,.76,.35,.07),mode:'overlap'}
      :{visual:B(.43,.48,.72,.62),presenter:B(.78,.72,.32,.42),title:B(.45,.105,.8,.12),subtitle:B(.42,.93,.75,.075),unit:B(.16,.855,.25,.08),mode:'overlap'};
    case 'talking_head_vertical_stack':return tall
      ?{presenter:circle(.5,.20,.3),title:B(.5,.375,.84,.12),unit:B(.5,.30,.55,.06),visual:B(.5,.645,.84,.39),subtitle:B(.5,.90,.85,.10),mode:'circle'}
      :{presenter:circle(.16,.34,.31),title:B(.18,.66,.29,.15),unit:B(.18,.56,.28,.08),visual:B(.67,.47,.57,.69),subtitle:B(.65,.89,.58,.12),mode:'circle'};
    case 'talking_head_layered_overlap':return tall
      ?{title:B(.5,.12,.88,.10),presenter:B(.5,.365,.63,.40),visual:B(.5,.72,.86,.43),unit:B(.5,.547,.42,.065),subtitle:B(.5,.92,.80,.075),mode:'overlap'}
      :{title:B(.5,.12,.84,.13),presenter:B(.29,.50,.45,.60),visual:B(.68,.57,.55,.58),unit:B(.5,.805,.31,.10),subtitle:B(.5,.92,.88,.08),mode:'overlap'};
    case 'talking_head_triptych':return tall
      ?{title:B(.5,.115,.84,.12),unit:B(.5,.196,.78,.06),visual:B(.61,.505,.66,.46),presenter:B(.26,.515,.43,.44),subtitle:B(.5,.847,.82,.13),mode:'overlap'}
      :{title:B(.5,.12,.88,.145),unit:B(.5,.225,.80,.065),visual:B(.64,.54,.64,.51),presenter:B(.24,.54,.40,.49),subtitle:B(.5,.88,.85,.12),mode:'overlap'};
    case 'talking_head_upper_lower':return tall
      ?{presenter:B(.35,.285,.56,.38),title:B(.72,.20,.40,.11),unit:B(.73,.295,.36,.07),visual:B(.5,.73,.9,.39),subtitle:B(.5,.515,.83,.08),mode:'overlap'}
      :{presenter:B(.29,.49,.47,.68),title:B(.76,.135,.41,.11),unit:B(.76,.235,.39,.07),visual:B(.76,.61,.42,.60),subtitle:B(.49,.91,.86,.09),mode:'overlap'};
    case 'talking_head_spatial_labels':return {visual:B(.5,.52,.92,.80),title:B(.5,.08,.86,.115),subtitle:B(.5,.93,.86,.075),unit:B(tall?.76:.78,tall?.38:.40,tall?.38:.36,tall?.085:.12),mode:'none'};
    case 'talking_head_hero':return tall
      ?{title:B(.5,.12,.9,.14),unit:B(.5,.202,.6,.052),visual:B(.5,.5,.9,.77),presenter:B(.5,.535,.78,.62),subtitle:B(.5,.9,.84,.10),mode:'overlap'}
      :{title:B(.5,.12,.88,.13),unit:B(.5,.225,.6,.07),visual:B(.5,.5,.90,.77),presenter:B(.5,.53,.48,.66),subtitle:B(.5,.91,.84,.08),mode:'overlap'};
    default:throw Error('Unknown talking head layout: '+id);
  }
}
export interface TalkingHeadLayoutOptions {
  id:string; start?:number;duration?:number;title?:string;subtitle?:string;unit?:string;primary?:string;secondary?:string;
  presenterAssetId?:string;visualAssetId?:string;backgroundAssetId?:string;
}
const clean=(s:string|undefined,fallback:string,max=32)=>Array.from(s?.replace(/\s+/g,' ').trim()||fallback).slice(0,max).join('');
const hue=(s:string|undefined,fallback:string)=>s&&/^#[a-f0-9]{6}$/i.test(s)?s:fallback;
function contrastText(hex:string) {
  const c=hex.slice(1).match(/../g)!.map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*c[0]+.7152*c[1]+.0722*c[2]>.179?'#171719':'#FFFFFF';
}
export function appendTalkingHeadLayout(input:Project,o:TalkingHeadLayoutOptions,zh=true) {
  const def=getTalkingHeadLayout(o.id);if(!def)throw Error('Unknown talking head layout: '+o.id);
  if(!(input.width>0&&input.height>0&&input.fps>0))throw Error('Invalid project dimensions');
  const p=cloneProject(input),snap=(n:number)=>snapFrame(n,p.fps),start=snap(Math.max(0,Number.isFinite(o.start)?o.start!:0)),duration=snap(Math.min(30,Math.max(1,Number.isFinite(o.duration)?o.duration!:5)));
  const g=talkingHeadLayoutGeometry(def.id,p.width,p.height),c=TALKING_HEAD_LAYOUT_COLORS,base=hue(o.primary,c.primary),accent=hue(o.secondary,c.secondary),ink=contrastText(base),accentInk=contrastText(accent);
  const lookup=(id?:string):MediaAsset|undefined=>{
    if(!id)return undefined;
    const a=p.assets.find(v=>v.id===id&&v.kind!=='audio'&&v.width>0&&v.height>0);
    if(!a)throw Error('Invalid layout visual asset');
    return a;
  };
  const person=lookup(o.presenterAssetId),visual=lookup(o.visualAssetId),background=lookup(o.backgroundAssetId);
  const layer=(kind:Clip['kind'],from=0,dur=duration-from):Clip=>{
    const x:Clip={id:newId(),trackID:addTrack(p,'video').id,kind,start:snap(start+from),duration:snap(dur)};
    p.clips.push(x);return x;
  };
  const box=(b:Box,color:string,r=0,opacity=1,from=0)=>{
    const x=layer('solid',from);x.color=hexToRgba(color)!;x.transform={x:b.x-.5,y:b.y-.5,scale:1,scaleX:b.w,scaleY:b.h,cornerRadius:r,opacity,rotation:0};return x;
  };
  const label=(str:string,b:Box,nominal:number,color:string,from=0,entrance:'none'|'fade'|'slideUp'|'pop'='none')=>{
    const em=Array.from(str).reduce((n,s)=>n+(/[\u0000-\u00ff]/u.test(s)?.66:1.06),0);
    const x=layer('text',from);x.text={string:str,x:b.x,y:b.y,size:Math.min(nominal,1080*b.h*.70,1080*p.width/p.height*b.w*.91/Math.max(1,em)),fontName:'Microsoft YaHei',bold:true,color:hexToRgba(color)!,entrance};return x;
  };
  const placeholder=(b:Box,text:string)=>{box(b,c.matte,.06);label(text,B(b.x,b.y,b.w*.92,Math.min(b.h*.42,.085)),28,'#FAF6ED')};
  const place=(a:MediaAsset|undefined,b:Box,missing:string,style:'card'|'circle'|'cutout'|'backdrop'='card')=>{
    const isAlpha=style==='cutout'&&a?.hasAlpha===true;
    if(!a){placeholder(b,missing);return;}
    const circle=style==='circle';

    if(circle)box(b,'#FAF6ED',.5);
    const margin=style==='backdrop'||isAlpha?1:style==='circle'?.95:.965;
    const ar=a.width/a.height,fitW=Math.min(p.width,p.height*ar),fitH=fitW/ar;
    const scale=Math.min(b.w*p.width/fitW,b.h*p.height/fitH)*margin;
    const frames=a.kind==='image'?Math.round(duration*p.fps):Math.min(Math.round(duration*p.fps),Math.floor(a.duration*p.fps+1e-6));
    if(frames<1){placeholder(b,missing);return;}
    if(style==='card'||(style==='cutout'&&!isAlpha)){
      // Letterboxing belongs to the surrounding scene, not an oversized empty card.
      const frame={...b,w:Math.min(b.w,fitW*scale/p.width+.015),h:Math.min(b.h,fitH*scale/p.height+.015*p.width/p.height)};
      box({...frame,x:frame.x+.004,y:frame.y+.005},'#111215',.025,.32);
      box(frame,ink==='#171719'?c.paper:'#353941',.025);
    }
    const x=makeClipsForAsset(p,a,start,addTrack(p,'video').id,p.audioTracks[0]?.id??'',0,frames/p.fps).find(v=>v.kind!=='audio')!;
    delete x.linkID;
    x.transform={x:b.x-.5,y:b.y-.5,scale,rotation:0,opacity:style==='backdrop'?.64:1,cornerRadius:isAlpha||style==='backdrop'?0:.055};
    if(circle){
      const diam=Math.min(b.w*p.width,b.h*p.height)*margin;
      x.transform={...x.transform,scale:diam/Math.min(fitW,fitH),cornerRadius:0};
      x.mask={shape:'circle',x:.5,y:.5,width:Math.min(1,1/ar),height:Math.min(1,ar),feather:.002,borderWidth:3,borderColor:c.paper};
    }
    // Input with alpha is already a genuine cutout; never fake automatic background removal.
    p.clips.push(x);
    const remain=snap(duration-frames/p.fps);
    if(remain>=1/p.fps-1e-6&&style!=='backdrop'){
      const note=layer('text',frames/p.fps,remain);note.text={string:zh?'素材已结束':'Source ended',x:b.x,y:b.y,size:Math.min(30,b.w*p.width/p.height*100),fontName:'Microsoft YaHei',bold:true,color:hexToRgba('#FFFFFF')!,bgColor:hexToRgba(c.matte)!,bgPadding:8};
    }
  };
  // Native editable clips, no hidden copy of source audio.
  box(B(.5,.5,1,1),base);
  if(background)place(background,B(.5,.5,1,1),'','backdrop');
  const textMain=clean(o.title,zh?def.title:def.titleEn,28),textSub=clean(o.subtitle,zh?def.subtitle:'Explain with real footage',42),unit=clean(o.unit,zh?def.unit:'KEY IDEA',50);
  const cue=(b:Box,s:string,from=0)=>{box(b,accent,.065,1,from);label(s,b,38,accentInk,from,'fade');};
  const titlePlate=(b:Box)=>box(b,base,.045,.97);
  const primaryMedia=def.id==='talking_head_spatial_labels'?(visual??background??person):visual;
  const mediaMissing=zh?'请选择实拍素材':'SELECT VISUAL',personMissing=zh?'请选择人物素材':'SELECT PRESENTER';
  let first:Clip;
  if(def.id==='talking_head_spatial_labels'){
    place(primaryMedia,g.visual,mediaMissing,'card');titlePlate(g.title);first=label(textMain,g.title,66,ink);
    const labels=unit.split(/[|｜]/).map(s=>s.trim()).filter(Boolean).slice(0,3);
    labels.forEach((s,i)=>{const b={...g.unit!,x:g.unit!.x-i*.025,y:g.unit!.y+i*g.unit!.h*1.05};
      const from=snap(Math.min(duration*.55,.16+i*.25));
      box({...b,x:b.x+.005,y:b.y+.007},'#151519',.06,.38,from);cue(b,s,from);});
  }else if(def.id==='talking_head_vertical_stack'){
    place(person,g.presenter!,personMissing,'circle');
    if(g.unit)cue(g.unit,unit);
    titlePlate(g.title);first=label(textMain,g.title,65,ink,0,'slideUp');
    place(visual,g.visual,mediaMissing);
  }else if(def.id==='talking_head_upper_lower'){
    place(visual,g.visual,mediaMissing);
    place(person,g.presenter!,personMissing,'cutout');
    cue(g.title,textMain);first=label(unit,g.unit!,38,ink);
  }else{
    place(visual,g.visual,mediaMissing,def.id==='talking_head_hero'?'backdrop':'card');
    // Reference establishes purposeful boundary overlap, not arbitrary stacking.
    if(def.id==='talking_head_triptych'){box(B(.5,.135,.94,.245),base,.025);box(B(.5,.88,.94,.19),base,.025);}
    place(person,g.presenter!,personMissing,'cutout');
    titlePlate(g.title);first=label(textMain,g.title,68,ink,0,'slideUp');
    if(g.unit)cue(g.unit,unit);
  }
  box(g.subtitle,ink,.035,.92);label(textSub,g.subtitle,42,contrastText(ink),0,'fade');
  return {project:p,firstClipId:first.id};
}

