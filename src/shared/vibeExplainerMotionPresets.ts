import type { ODProductPreset, ODProductSpec } from './openDesignProductMotion';

/** Original deterministic Vectrail scenes. Conceptual reference metadata:
 * https://github.com/vibe-motion/remotion-code-motion-explainer (MIT shot catalog).
 * No upstream rendering code, imagery, audio, fonts, or examples imported.
 */
export const vibeExplainerDefinitions = [
  ['od_vibe_relation_topology','拓扑关系 · 路径聚焦','Topology · Focus path','副标题输入 输入>规划|规划>素材|规划>剪辑，2–5条有向边、6节点、4层以内、无环；空值示例','Subtitle: Input>Plan|Plan>Assets|Plan>Edit; 2–5 edges, DAG with up to 6 nodes and 4 levels; blank is example'],
  ['od_vibe_time_compression','剪辑时长 · 平行时间线','Edit length · Parallel timelines','副标题 102|87|原素材|精简版：两组秒数及可选标签，共用时长尺度；空值示例','Subtitle: 102|87|Source|Edit; durations in seconds, optional names, shared scale; blank is example'],
  ['od_vibe_semantic_reorder','表达重排 · 词序动效','Semantic reorder','副标题 素材|节奏|表达=>表达|素材|节奏：2–5个词，两边词集合一致且顺序变化；空值示例','Subtitle: Assets|Rhythm|Meaning=>Meaning|Assets|Rhythm; 2–5 distinct labels, reordered; blank is example'],
  ['od_vibe_document_evidence','文档引文 · 原文与解读','Document excerpt · Interpretation','副标题 来源名称|提供的原文摘录|解读说明；只呈现提供文字，不声称来源已核验；空值示例','Subtitle: source name|supplied excerpt|interpretation; no independently verified source claim; blank is example'],
] as const;
export type VibeExplainerId = typeof vibeExplainerDefinitions[number][0];

interface Base { sample: boolean }
interface TopologyInput extends Base { kind:'topology'; nodes: string[]; edges: [string,string][]; levels: number[] }
interface TimingInput extends Base { kind:'timing'; before: number; after: number; labels: [string,string] }
interface ReorderInput extends Base { kind:'reorder'; before: string[]; after: string[] }
interface EvidenceInput extends Base { kind:'evidence'; source: string; excerpt: string; note: string }
export type VibeExplainerInput = TopologyInput | TimingInput | ReorderInput | EvidenceInput;

const parts = (s: string) => s.split('|').map(x=>x.trim());
const bounded = (x:string,max:number) => Array.from(x).slice(0,max).join('');
const label = (x:string) => bounded(x,18);
function topology(s:string,sample:boolean):TopologyInput | undefined {
  const raw=parts(s);
  if(raw.length<2||raw.length>5) return;
  const edges:[string,string][]=[];
  for(const item of raw) {
    const pair=item.split('>').map(x=>x.trim());
    if(pair.length!==2||!pair[0]||!pair[1]||pair[0]===pair[1]||pair.some(x=>Array.from(x).length>18)) return;
    const edge:[string,string]=[pair[0],pair[1]];
    if(edges.some(x=>x[0]===edge[0]&&x[1]===edge[1])) return;
    edges.push(edge);
  }
  const nodes=Array.from(new Set(edges.flat()));
  if(nodes.length>6) return;
  const remaining=new Set(nodes);const assigned=new Map<string,number>();
  while(remaining.size) {
    const leaves=[...remaining].filter(n=>edges.filter(e=>e[1]===n).every(e=>assigned.has(e[0])));
    if(!leaves.length) return; // reject cycles, do not pretend they are acyclic.
    for(const leaf of leaves) {
      const incoming=edges.filter(e=>e[1]===leaf);
      const level=incoming.length?Math.max(...incoming.map(e=>assigned.get(e[0])!))+1:0;
      if(level>3) return;
      assigned.set(leaf,level);remaining.delete(leaf);
    }
  }
  return {kind:'topology',sample,nodes,edges,levels:nodes.map(n=>assigned.get(n)!)};
}
function timing(s:string,sample:boolean):TimingInput|undefined {
 const p=parts(s);
 if(p.length<2||p.length>4||!p[0]||!p[1]||!/^\d+(?:\.\d+)?$/.test(p[0])||!/^\d+(?:\.\d+)?$/.test(p[1])) return;
 const before=Number(p[0]),after=Number(p[1]);
 if(![before,after].every(x=>Number.isFinite(x)&&x>=.1&&x<=36000)) return;
 return {kind:'timing',sample,before,after,labels:[label(p[2]||'原素材'),label(p[3]||'剪后版')]};
}
function reorder(s:string,sample:boolean):ReorderInput|undefined {
 const split=s.split('=>');if(split.length!==2)return;
 const [before,after]=split.map(parts);
 if(before.length<2||before.length>5||after.length!==before.length||before.some(x=>!x||Array.from(x).length>18)||new Set(before).size!==before.length||new Set(after).size!==after.length||!after.every(x=>before.includes(x))||before.every((x,i)=>x===after[i]))return;
 return {kind:'reorder',sample,before,after};
}
function evidence(s:string,sample:boolean):EvidenceInput|undefined {
 const p=parts(s);if(p.length!==3||p.some(x=>!x))return;
 return {kind:'evidence',sample,source:bounded(p[0],60),excerpt:bounded(p[1],120),note:bounded(p[2],100)};
}
/** Malformed / absent content always falls back to clearly marked example data. */
export function parseVibeExplainerInput(id:VibeExplainerId,subtitle:string):VibeExplainerInput {
 const s=String(subtitle??'').trim().slice(0,160);
 if(id==='od_vibe_relation_topology') return topology(s,false)??topology('输入>规划|规划>素材|规划>剪辑|剪辑>审片',true)!;
 if(id==='od_vibe_time_compression') return timing(s,false)??timing('102|87|原素材|精简版',true)!;
 if(id==='od_vibe_semantic_reorder') return reorder(s,false)??reorder('素材|节奏|表达=>表达|素材|节奏',true)!;
 return evidence(s,false)??evidence('示例文档|局部调整不应改变邻接画面。|此文字仅为示例，非真实产品记录。',true)!;
}

const hex=(s:string|undefined,f:string)=>/^#[\da-f]{6}$/i.test(s??'')?s!:f;
const num=(x:number,f:number,l:number,h:number)=>Number.isFinite(x)?Math.max(l,Math.min(h,x)):f;
const secure=(v:unknown)=>JSON.stringify(v).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');

function makeHtml(id:VibeExplainerId,s:ODProductSpec):string {
 const dark=s.dark!==false, t=s.themeTokens;
 const p={width:Math.round(num(s.width,1920,16,8192)),height:Math.round(num(s.height,1080,16,8192)),duration:num(s.duration,5,.1,360),
 title:bounded(String(s.title||vibeExplainerDefinitions.find(d=>d[0]===id)![1]),120),input:parseVibeExplainerInput(id,s.subtitle),
 theme:{bg:hex(t?.background,dark?'#172022':'#F6F0E8'),surface:hex(t?.surface,dark?'#253132':'#FFFFFF'),fg:hex(t?.text,dark?'#F2F8F5':'#203431'),
 muted:hex(t?.muted,dark?'#A9B9BA':'#536966'),accent:hex(s.accentColor,dark?'#75D9B3':'#17785F'),secondary:hex(t?.accentSecondary,dark?'#F2BD77':'#AD502F'),border:hex(t?.border,dark?'#3D4C4E':'#D9E1DA')}};
 // Text comes through serialized data, never executable source/template HTML.
 return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{width:100%;height:100%;margin:0;overflow:hidden}canvas{display:block;width:100%;height:100%}</style></head><body><canvas id="stage"></canvas><script>(function(){const S='+secure(p)+';\n'+RUNTIME+'\n})();</script></body></html>';
}

const RUNTIME=String.raw`
const cv=document.getElementById('stage'),c=cv.getContext('2d');cv.width=S.width;cv.height=S.height;
const W=1000,H=1000*S.height/S.width,U=Math.min(W,H),V=H>W,M=.072*U;
const {bg,surface,fg,muted,accent,secondary,border}=S.theme,D=S.input;
let p=0;
const clamp=x=>Math.max(0,Math.min(1,x)),ease=x=>1-Math.pow(1-clamp(x),3),E=(a,b)=>ease((p-a)/(b-a)),mix=(a,b,q)=>a+(b-a)*q;
function box(x,y,w,h,col,r=0){if(w<=0||h<=0)return;c.fillStyle=col;c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.fill()}
function outline(x,y,w,h,col,r=0){if(w<=0||h<=0)return;c.strokeStyle=col;c.lineWidth=U*.0025;c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.stroke()}
function line(x,y,X,Y,col,w=U*.003){c.strokeStyle=col;c.lineWidth=w;c.lineCap='round';c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.stroke()}
function circle(x,y,r,col){if(r<=0)return;c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()}
function text(t,x,y,size,col=fg,weight=650,align='left',w=W-2*M){let fs=size;const set=()=>c.font=weight+' '+fs+'px "Microsoft YaHei","Segoe UI",Arial,sans-serif';set();for(let i=0;i<24&&c.measureText(String(t)).width>w&&fs>U*.023;i++){fs*=.93;set()}c.fillStyle=col;c.textBaseline='middle';c.textAlign=align;c.fillText(String(t),x,y,Math.max(1,w))}
function wrap(t,w,sz,maxLines){c.font='600 '+sz+'px "Microsoft YaHei","Segoe UI",Arial,sans-serif'; const out=[];let row='';for(const ch of Array.from(String(t))){if(ch==='\n'||(row&&c.measureText(row+ch).width>w)){out.push(row);row=ch==='\n'?'':ch;}else row+=ch;}if(row)out.push(row);if(out.length>maxLines){const r=out.slice(0,maxLines);let end=r[maxLines-1];while(end&&c.measureText(end+'…').width>w)end=end.slice(0,-1);r[maxLines-1]=end+'…';return r;}return out}
function faded(q,fn){c.save();c.globalAlpha=clamp(q);fn();c.restore()}
function heading(label){text(label,M,H*.08,U*.032,muted,750);text(S.title,M,H*.156,U*.082,fg,850);line(M,H*.219,W-M,H*.219,border,U*.002);if(D.sample)text('示例数据 / SAMPLE',W-M,H*.08,U*.026,secondary,750,'right',W*.45)}
function foot(t){line(M,H*.9,W-M,H*.9,border,U*.002);text(t,M,H*.947,U*.029,muted,550,'left',W-2*M);box(M,H*.893,(W-2*M)*p,U*.004,accent)}
function arrow(x,y,X,Y,col,w,q){const dx=X-x,dy=Y-y, xx=x+q*dx,yy=y+q*dy;line(x,y,xx,yy,col,w);if(q>.92){const a=Math.atan2(dy,dx),l=U*.018;line(X,Y,X-l*Math.cos(a-.55),Y-l*Math.sin(a-.55),col,w);line(X,Y,X-l*Math.cos(a+.55),Y-l*Math.sin(a+.55),col,w)}}
function topology(){
 heading('RELATION / 有向关系');const n=D.nodes.length,L=1+Math.max(...D.levels),band=(V?H*.57:W-2*M)/Math.max(1,L);const counts=D.levels.map(k=>D.levels.filter(x=>x===k).length);
 const points=D.nodes.map((name,i)=>{const level=D.levels[i],j=D.levels.slice(0,i).filter(x=>x===level).length,spread=(V?W-2*M:H*.56)/counts[i];return V?{x:M+(j+.5)*spread,y:H*.265+(level+.5)*band,w:Math.min(U*.34,spread*.79),h:Math.min(U*.10,band*.54)}:{x:M+(level+.5)*band,y:H*.27+(j+.5)*spread,w:Math.min(U*.33,band*.73),h:Math.min(U*.125,spread*.65)}});
 const active=Math.min(D.edges.length-1,Math.max(0,Math.floor((p-.10)/.10)));
 D.edges.forEach((edge,i)=>{const a=points[D.nodes.indexOf(edge[0])],b=points[D.nodes.indexOf(edge[1])],sx=V?a.x:a.x+a.w/2,sy=V?a.y+a.h/2:a.y,X=V?b.x:b.x-b.w/2,Y=V?b.y-b.h/2:b.y;const q=E(.10+i*.10,.32+i*.10);if(q>0)arrow(sx,sy,X,Y,i===active?accent:muted,U*(i===active?.009:.004),q)});
 points.forEach((v,i)=>{const e=E(.04+i*.035,.20+i*.035),focus=D.edges[active].includes(D.nodes[i]);faded(e,()=>{const x=v.x-v.w/2,y=v.y-v.h/2;box(x,y,v.w,v.h,surface,U*.012);outline(x,y,v.w,v.h,focus?accent:border,U*.012);circle(x+U*.016,y+U*.016,U*.005,focus?accent:muted);text(D.nodes[i],v.x,v.y,U*.040,fg,720,'center',v.w-U*.02)})});
 foot('聚焦 '+D.edges[active][0]+' → '+D.edges[active][1]+'  /  关系示意');
}
function lengthLabel(s){return (Math.round(s*10)/10).toLocaleString('en-US',{maximumFractionDigits:1})+'s'}
function timing(){
 heading('EDIT / 平行时间线');const max=Math.max(D.before,D.after),L=W-2*M,rows=[D.before,D.after],top=H*.33,step=H*.225,bar=U*.075;
 rows.forEach((v,i)=>{const y=top+i*step,q=E(.08+i*.13,.46+i*.13);text(D.labels[i],M,y-U*.048,U*.035,muted,650);text(lengthLabel(v),W-M,y-U*.048,U*.047,fg,820,'right',W*.4);box(M,y,L,bar,surface,U*.008);const actual=L*v/max;box(M,y,actual*q,bar,i?accent:secondary,U*.008);for(let j=0;j<=10;j++){let x=M+j*L/10;line(x,y+bar+U*.012,x,y+bar+U*(j%5===0?.036:.023),muted,U*.002)}text('0',M,y+bar+U*.057,U*.025,muted,550);text(lengthLabel(max),W-M,y+bar+U*.057,U*.025,muted,550,'right')});
 const diff=D.after-D.before,ratio=Math.abs(diff/D.before)*100;
 faded(E(.48,.72),()=>{const label=diff===0?'时长不变':diff<0?'缩短':'延长';text(label+'  '+(Math.round(ratio*10)/10)+'%',M,H*.78,U*.066,fg,850,'left',W-2*M)});
 foot('同一时长尺度 / '+(D.sample?'示例数值':'提供数值 · 未独立核验'));
}
function reorder(){
 heading('ORDER / 表达次序');const n=D.before.length,g=U*.018,top=H*.37,bottom=H*.70;
 const phase=clamp((p-.10)/.72)*n,active=Math.min(n-1,Math.floor(phase)),q=ease(phase-active);
 const source=[],target=[];
 if(V){
   const w=W*.43-M,h=Math.min(U*.12,H*.46/n*.72),gap=Math.max(U*.012,Math.min(U*.13,(H*.46-n*h)/Math.max(n-1,1))),yh=H*.30;
   text('原顺序',M,yh-U*.054,U*.033,muted);text('重排后',W*.55,yh-U*.054,U*.033,muted);
   for(let i=0;i<n;i++){source.push({x:M,y:yh+i*(h+gap),w,h});target.push({x:W*.55,y:yh+i*(h+gap),w,h});}
 } else {
   const h=U*.135,w=(W-2*M-(n-1)*g)/n;
   text('原顺序',M,top-U*.065,U*.031,muted);text('重排后',M,bottom-U*.065,U*.031,muted);
   for(let i=0;i<n;i++){source.push({x:M+i*(w+g),y:top,w,h});target.push({x:M+i*(w+g),y:bottom,w,h});}
 }
 const center=v=>[v.x+v.w/2,v.y+v.h/2];
 D.before.forEach((word,i)=>{
   const a=source[i],b=target[D.after.indexOf(word)],isDone=i<active||phase>=n;
   const [x,y]=center(a),[X,Y]=center(b);
   if(isDone||i===active){const sx=V?a.x+a.w:x,sy=V?y:a.y+a.h,ex=V?b.x:X,ey=V?Y:b.y;
     faded(isDone?.28:.68,()=>line(sx,sy,ex,ey,secondary,U*(i===active?.004:.002)))}
 });
 target.forEach((v,j)=>{const i=D.before.indexOf(D.after[j]),done=i<active||phase>=n;box(v.x,v.y,v.w,v.h,surface,U*.012);outline(v.x,v.y,v.w,v.h,done?accent:border,U*.012);if(done)text(D.after[j],v.x+v.w/2,v.y+v.h/2,U*.042,fg,740,'center',v.w-U*.025);else text('—',v.x+v.w/2,v.y+v.h/2,U*.035,muted,500,'center',v.w-U*.025)});
 source.forEach((v,i)=>{box(v.x,v.y,v.w,v.h,surface,U*.012);outline(v.x,v.y,v.w,v.h,i===active&&phase<n?accent:border,U*.012);text(D.before[i],v.x+v.w/2,v.y+v.h/2,U*.042,fg,700,'center',v.w-U*.025)});
 if(phase<n&&phase>0){const a=source[active],b=target[D.after.indexOf(D.before[active])],ac=center(a),bc=center(b);
   const x=mix(ac[0],bc[0],q),y=mix(ac[1],bc[1],q),scale=1-.42*Math.sin(Math.PI*q),w=a.w*scale,h=a.h*scale;
   box(x-w/2,y-h/2,w,h,bg,U*.014);outline(x-w/2,y-h/2,w,h,accent,U*.014);text(D.before[active],x,y,U*.042*scale,fg,800,'center',w-U*.02);
 }
 foot('仅改变叙事排列，不增加或删除项目');
}
function documentExcerpt(){
 heading('EXCERPT / 原文与解读');const gap=U*.042, x=M,y=H*.27,w=V?W-2*M:(W-2*M-gap)*.57,h=V?H*.30:H*.58;
 const x2=V?M:x+w+gap,y2=V?H*.62:y,w2=V?w:W-M-x2,h2=V?H*.23:h;
 box(x,y,w,h,surface,U*.012);outline(x,y,w,h,border,U*.012);box(x,y,U*.007,h,secondary);
 text('来源标签 · '+D.source,x+U*.032,y+U*.05,U*.033,muted,700,'left',w-U*.064);
 line(x+U*.032,y+U*.093,x+w-U*.032,y+U*.093,border,U*.002);
 const font=U*.054,rows=wrap(D.excerpt,w-U*.064,font,Math.max(2,Math.floor((h-U*.14)/(font*1.43))));
 rows.forEach((row,i)=>{const yy=y+U*.138+i*font*1.43,q=E(.09+i*.045,.34+i*.045);faded(q,()=>{if(i===0)box(x+U*.032,yy-font*.46,(w-U*.064)*q,font*.92,bg,U*.004);text(row,x+U*.032,yy,font,fg,650,'left',w-U*.064)})});
 faded(E(.35,.62),()=>{box(x2,y2,w2,h2,surface,U*.012);outline(x2,y2,w2,h2,accent,U*.012);text('解读说明 / NOTES',x2+U*.032,y2+U*.05,U*.032,accent,800,'left',w2-U*.064);
 const f=U*.045,lines=wrap(D.note,w2-U*.064,f,Math.max(2,Math.floor((h2-U*.11)/(f*1.44))));lines.forEach((row,i)=>text(row,x2+U*.032,y2+U*.12+i*f*1.44,f,fg,650,'left',w2-U*.064))});
 foot(D.sample?'示例文字 · 非真实证据':'提供文字 · 未独立核验 · 非原始文档截图');
}
window.__vectrailSeek=function(sec){p=clamp((Number.isFinite(sec)?sec:0)/S.duration);c.setTransform(S.width/W,0,0,S.height/H,0,0);c.clearRect(0,0,W,H);box(0,0,W,H,bg);({topology,timing,reorder,evidence:documentExcerpt}[D.kind])()};
window.__vectrailSeek(0);
`;

export const vibeExplainerMotionPresets:ODProductPreset[]=vibeExplainerDefinitions.map(([id,titleZh,titleEn,descriptionZh,descriptionEn])=>({id,titleZh,titleEn,descriptionZh,descriptionEn,build:spec=>makeHtml(id,spec)}));
