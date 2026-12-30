import type { ODProductPreset, ODProductSpec } from './openDesignProductMotion';

/** Original visual interpretations after observing semantic motion design in the
 * public ADu sample. No third-party runtime, assets, brand or audio is included.
 * See docs/ADU_ORIGINAL_MOTION_PRESETS.md for input/claim boundaries. */
const definitions = [
  ['od_adu_spatial_data_city','空间数据 · 生长建筑','Spatial data city','副标题输入 阶段:数值|阶段:数值（2–5组非负数）；空或非法值只展示例','Subtitle: 2–5 label:value non-negative data pairs; invalid input stays explicitly illustrative'],
  ['od_adu_decision_balance','纸面天平 · 选择比较','Decision balance','副标题输入 方案A:3|方案B:7；天平倾斜随数值变化，缺省标为示例','Subtitle: two label:value pairs; physical tilt follows values, with explicitly marked example fallback'],
  ['od_adu_card_assembly','纸卡聚合 · 资料归整','Semantic card assembly','副标题以 | 分隔 2–6 项真实标签，散落卡片逐张归入网格','Subtitle: 2–6 labels separated by |; dispersed cards settle into a grid'],
  ['od_adu_semantic_portal','环形揭幕 · 状态交接','Semantic portal','副标题输入 现状|目标；同心圆打开并揭示目标状态（抽象图文，不是素材间转场）','Subtitle: from|to; a concentric aperture reveals a destination state (graphic, not a clip transition)'],
] as const;

export type AduOriginalMotionId = typeof definitions[number][0];
export type AduDataPoint = Readonly<{ label:string; value:number }>;
const labelLimit=28;
const cleanLabel=(s:string) => s.trim().slice(0,labelLimit);
const parseLabels = (s:string, max:number) => {const parts=s.split('|').map(cleanLabel);return parts.length>=2&&parts.length<=max&&parts.every(Boolean)?parts:[];};
/** Strict all-or-nothing parsing: partial malformed numbers do not silently
 * disappear or create a fake chart. Limit avoids overcrowding either layout. */
export function parseAduDataPairs(input:string,min=2,max=5):AduDataPoint[]|undefined {
  const entries=input.trim().split('|');
  if(entries.length<min||entries.length>max)return undefined;
  const pairs:AduDataPoint[]=[];
  for(const entry of entries){
    const match=entry.match(/^(.+?)\s*[:：]\s*(\d+(?:\.\d{1,3})?)\s*$/u);
    if(!match)return undefined;
    const label=cleanLabel(match[1]),value=Number(match[2]);
    if(!label||!Number.isFinite(value)||value<0||value>1_000_000_000||pairs.some(p=>p.label===label))return undefined;
    pairs.push({label,value});
  }
  return pairs;
}
const colors=(s:string|undefined,fallback:string)=>/^#[\da-f]{6}$/i.test(s??'')?s!:fallback;
const n=(v:number,f:number,min:number,max:number)=>Number.isFinite(v)?Math.min(max,Math.max(min,v)):f;
const safeJson=(v:unknown)=>JSON.stringify(v).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');

function makeHTML(id:AduOriginalMotionId,s:ODProductSpec){
  const dark=s.dark!==false;
  const raw=String(s.subtitle??'').slice(0,240);
  const city=id==='od_adu_spatial_data_city';
  const balance=id==='od_adu_decision_balance';
  const values=city?parseAduDataPairs(raw):balance?parseAduDataPairs(raw,2,2):undefined;
  const labels=(!city&&!balance)?parseLabels(raw,id==='od_adu_card_assembly'?6:2):[];
  const sample=city||balance?!values:labels.length<2;
  const defaults=city?[{label:'起步',value:1},{label:'扩展',value:3},{label:'成长',value:5},{label:'成熟',value:8}]:[{label:'方案 A',value:3},{label:'方案 B',value:7}];
  const S={id,width:Math.round(n(s.width,1920,16,8192)),height:Math.round(n(s.height,1080,16,8192)),duration:n(s.duration,5,.1,360),
    title:String(s.title??'').slice(0,120),sample,
    values:values??defaults,labels:sample?(id==='od_adu_card_assembly'?['需求','脚本','素材','成果']:['现状','目标']):labels,
    theme:{bg:colors(s.themeTokens?.background,dark?'#1B222C':'#F1ECE2'),surface:colors(s.themeTokens?.surface,dark?'#263645':'#FFFBF3'),ink:colors(s.themeTokens?.text,dark?'#F4F0E8':'#252C34'),muted:colors(s.themeTokens?.muted,dark?'#AAB7C5':'#66706B'),accent:colors(s.accentColor,dark?'#87D9D0':'#156C50'),secondary:colors(s.themeTokens?.accentSecondary,dark?'#EAB97A':'#AB4736'),border:colors(s.themeTokens?.border,dark?'#485B6A':'#C9C5B9')}};
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}canvas{display:block;width:100%;height:100%}</style></head><body><canvas id="stage"></canvas><script>(function(){const S='+safeJson(S)+';\n'+RUNTIME+'\n})();</script></body></html>';
}

// Only normalized absolute time determines every frame. No wall clock, randomness,
// network activity, external graphics or audio. Visuals remain editable by parameters.
const RUNTIME=String.raw`
const cv=document.getElementById('stage'), c=cv.getContext('2d');
cv.width=S.width;cv.height=S.height;
const U=1000,W=U*S.width/Math.min(S.width,S.height),H=U*S.height/Math.min(S.width,S.height),V=H>W,M=U*.07;
const {bg,surface,ink,muted,accent,secondary,border}=S.theme;
const cl=x=>Math.max(0,Math.min(1,x)),smooth=x=>{x=cl(x);return x*x*(3-2*x)},ease=x=>1-Math.pow(1-cl(x),3),mix=(a,b,t)=>a+(b-a)*t;
let p=0;const ramp=(a,b)=>ease((p-a)/(b-a));
function rr(x,y,w,h,fill,r=0){if(w<=0||h<=0)return;c.fillStyle=fill;c.beginPath();c.roundRect(x,y,w,h,Math.max(0,Math.min(r,w/2,h/2)));c.fill()}
function box(x,y,w,h,col,r=0,l=2){if(w<=0||h<=0)return;c.strokeStyle=col;c.lineWidth=l;c.beginPath();c.roundRect(x,y,w,h,Math.max(0,Math.min(r,w/2,h/2)));c.stroke()}
function line(x,y,X,Y,col,l=2){c.strokeStyle=col;c.lineWidth=l;c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.stroke()}
function dot(x,y,r,col){if(r<=0)return;c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()}
function poly(points,col){c.beginPath();points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fillStyle=col;c.fill()}
function a(op,fn){c.save();c.globalAlpha=cl(op);fn();c.restore()}
function text(t,x,y,size,col=ink,weight=650,align='left',width=W-2*M){
 c.font=weight+' '+Math.max(14,size)+'px "Microsoft YaHei","Segoe UI",sans-serif';c.textBaseline='middle';c.textAlign=align;c.fillStyle=col;
 c.fillText(String(t),x,y,Math.max(1,width));
}
function rad(x,y,r,col){const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col+'22');g.addColorStop(1,col+'00');c.fillStyle=g;c.fillRect(0,0,W,H)}
function format(v){return (Math.round(v*1000)/1000).toLocaleString('en-US',{maximumFractionDigits:3})}
function header(k){
 const f=ramp(0,.24);text(k,M,H*.058,27,muted,650);
 rr(W-M-108,H*.047,108,7,border,4);rr(W-M-108,H*.047,108*f,7,accent,4);
 a(.4+.6*f,()=>text(S.title||'视觉讲解',M,H*.136-(1-f)*21, V?70:83,ink,850,'left',W-2*M));
 line(M,H*.205,M+(W-2*M)*(.15+.85*f),H*.205,border,2);
}
function footer(label){
 const y=H*.925;line(M,y,W-M,y,border,2);
 text(S.sample?'示例 / '+label:label,M,y+25,27,muted,650,'left',W-2*M-80);
 text(String(Math.round(p*100)).padStart(2,'0')+'%',W-M,y+25,24,muted,650,'right',92);
 rr(M,y-1,(W-2*M)*p,3,accent,2);
}
function groundGrid(x,y,w){
 for(let i=0;i<=8;i++){const xx=x+w*i/8;a(.35,()=>line(xx,y,xx+55,y+40,border,2))}
 for(let j=0;j<5;j++){const yy=y+10*j;a(.32,()=>line(x+14*j,yy,x+w+14*j,yy,border,2))}
}
function tower(cx,y,w,h,d,color){
 if(h<=1){poly([[cx-w/2,y],[cx+w/2,y],[cx+w/2+d,y-d*.46],[cx-w/2+d,y-d*.46]],surface);line(cx-w/2,y,cx+w/2,y,border,2);return}
 const x=cx-w/2,top=y-h;
 const face=c.createLinearGradient(x,top,x+w,y);face.addColorStop(0,color+'DE');face.addColorStop(1,color+'69');
 rr(x,top,w,h,face,5);
 poly([[x+w,top],[x+w+d,top-d*.46],[x+w+d,y-d*.46],[x+w,y]],surface);
 poly([[x,top],[x+d,top-d*.46],[x+w+d,top-d*.46],[x+w,top]],color);
 line(x,top,x+w,top,ink+'88',2);
 a(.4,()=>line(x+w,top,x+w,y,ink,2));
 const floors=Math.max(1,Math.min(16,Math.floor(h/25))),cols=Math.max(2,Math.min(5,Math.floor(w/26)));
 for(let j=0;j<floors;j++){const yy=top+(j+.6)*h/(floors+1);for(let i=0;i<cols;i++){const xx=x+(i+1)*w/(cols+1);rr(xx-3,yy,7,Math.min(8,h/(floors+1)*.38),(i+j)%3===0?ink+'9C':bg+'42',2)}}
}
function dataCity(){
 header('01 / SPATIAL DATA');const arr=S.values,N=arr.length,max=Math.max(1,...arr.map(o=>o.value));
 const baseY=H*(V?.76:.76),height=H*(V?.37:.37),span=W-2*M-24,step=span/N,tw=step*.51,d=step*.15;
 rad(W*.73,baseY-height*.62,U*.6,accent);
 for(let k=1;k<=3;k++){const y=baseY-height*k/3;a(.36,()=>line(M,y,W-M,y,border,2))}
 groundGrid(M,baseY,span);
 arr.forEach((o,i)=>{
   const q=ramp(.11+i*.055,.60+i*.055),cx=M+(i+.5)*step;
   const precision=Math.min(3,(String(o.value).split('.')[1]||'').length),scale=Math.pow(10,precision); const current=Math.round(o.value*q*scale)/scale; const hh=height*current/max, color=i===N-1?accent:secondary;
   const shadowW=tw+d*.65; a(.30*q,()=>rr(cx-shadowW*.48,baseY+8,shadowW,7,bg,4));
   tower(cx,baseY,tw,hh,d,color);
   a(.3+.7*q,()=>{text(format(current),cx+4,baseY-hh-d*.46-33,V?38:45,ink,800,'center',step*.9);text(o.label,cx+3,baseY+52,V?26:30,ink,650,'center',step*.92)});
 });
 footer('输入数据 / 相对高度');
}
function seat(x,y,w,value,color,label,q,max){
 const r=28+55*Math.sqrt(value/Math.max(1,max));
 line(x,y-84,x-w*.42,y+1,border,3);line(x,y-84,x+w*.42,y+1,border,3);
 rr(x-w*.47,y,w*.94,10,color,5);
 poly([[x-w*.45,y+9],[x+w*.45,y+9],[x+w*.32,y+30],[x-w*.32,y+30]],surface);
 box(x-w*.47,y-1,w*.94,11,border,6);
 if(value>0){dot(x,y-r-4,r,color+'34');box(x-r,y-r*2-4,r*2,r*2,color,r,3)}
 text(format(value),x,value>0?y-r-4:y-34,45,ink,850,'center',w*.85);
 text(label,x,y+61,30,ink,700,'center',w*.93);
}
function balance(){
 header('02 / MEASURE & CHOOSE');
 const [A,B]=S.values,total=A.value+B.value, ratio=total?(B.value-A.value)/total:0;
 const q=ramp(.1,.70), angle=ratio*.27*smooth(q);
 const cx=W*.5,cy=H*(V?.45:.45),half=(W-2*M)*.30, beamY=cy;
 rad(cx,cy,U*.58,accent);
 const lx=cx-half*Math.cos(angle),rx=cx+half*Math.cos(angle),ly=beamY-half*Math.sin(angle),ry=beamY+half*Math.sin(angle);
 const footY=H*.735;poly([[cx,cy+10],[cx-100,footY],[cx+100,footY]],surface);line(cx,cy+18,cx,footY,border,4);
 rr(cx-144,footY,288,20,border,8);rr(cx-116,footY,232,8,accent,4);
 line(lx,ly,rx,ry,border,15);line(lx,ly,rx,ry,ink,6);dot(cx,beamY,22,surface);dot(cx,beamY,12,accent);
 const drop=V?154:116, panW=Math.min(half*.73,252),largest=Math.max(A.value,B.value);
 line(lx,ly,lx,ly+drop-83,border,3);line(rx,ry,rx,ry+drop-83,border,3);
 seat(lx,ly+drop,panW,A.value,secondary,A.label,q,largest);
 seat(rx,ry+drop,panW,B.value,accent,B.label,q,largest);
 const decision=A.value===B.value?'输入值相同':(A.value>B.value?A.label:B.label)+' 的输入值更高';
 const end=ramp(.58,.86);a(end,()=>{const y=H*.84,w=Math.min(W-2*M,520);rr(cx-w/2,y-32,w,64,surface,32);box(cx-w/2,y-32,w,64,border,32,2);text(decision,cx,y,30,ink,700,'center',w-36)});
 footer('仅比较输入数值 / 不替代决策');
}
function paper(x,y,w,h,idx,label,alpha,rot){
 c.save();c.translate(x+w/2,y+h/2);c.rotate(rot);a(alpha,()=>{
   rr(-w/2+9,-h/2+13,w,h,bg+'77',15);
   rr(-w/2,-h/2,w,h,surface,16);box(-w/2,-h/2,w,h,border,16,2);
   const fold=Math.min(w,h)*.15;
   poly([[w/2-fold,-h/2],[w/2,-h/2+fold],[w/2,-h/2]],idx%2?secondary:accent);
   const icon=Math.min(w,h)*.19,ix=-w/2+32,iy=-h/2+32;
   box(ix,iy,icon,icon,idx%2?secondary:accent,9,4);
   line(ix+icon*.22,iy+icon*.47,ix+icon*.76,iy+icon*.47,idx%2?secondary:accent,3);
   line(ix+icon*.22,iy+icon*.69,ix+icon*.58,iy+icon*.69,border,3);
   text(String(idx+1).padStart(2,'0'),w/2-27,-h/2+50,27,muted,700,'right',w*.32);
   text(label,-w/2+30,h*.12,Math.min(43,h*.19),ink,750,'left',w-60);
   rr(-w/2+32,h*.35,(w-64)*.78,3,idx%2?secondary:accent,2);
 });c.restore();
}
function cardAssembly(){
 header('03 / ORGANIZE');
 const N=S.labels.length, cols=V?2:Math.min(3,N),rows=Math.ceil(N/cols);
 const x=M+14,y=H*(V?.275:.29),A=W-2*(M+14),B=H*(V?.51:.46),g=24;
 const w=(A-g*(cols-1))/cols,h=(B-g*(rows-1))/rows;
 rr(x-17,y-17,A+34,B+34,bg,22);box(x-17,y-17,A+34,B+34,border,22,2);
 for(let i=0;i<N;i++){const xx=x+(i%cols)*(w+g),yy=y+Math.floor(i/cols)*(h+g);c.save();c.setLineDash([12,9]);box(xx,yy,w,h,border,16,3);c.restore()}
 S.labels.forEach((label,i)=>{
   const q=smooth((p-(.05+i*.055))/.48),xx=x+(i%cols)*(w+g),yy=y+Math.floor(i/cols)*(h+g),offsetX= (i%2===0? -1:1)*Math.min(w*.105,40),offsetY=(i%3-1)*Math.min(h*.19,60),rot=(i%2===0?-.085:.085)*(1-q);
   const fromX=xx+offsetX*(1-q),fromY=yy+offsetY*(1-q)-24*Math.sin(q*Math.PI);
   paper(fromX,fromY,w,h,i,label,.58+.42*q,rot);
 });
 const q=ramp(.56,.88);a(q,()=>{const yy=H*.835;dot(W/2-124,yy,19,accent);line(W/2-132,yy,W/2-125,yy+7,bg,4);line(W/2-125,yy+7,W/2-112,yy-8,bg,4);text(N+' 项归整完成',W/2-88,yy,30,ink,750,'left',W*.60)});
 footer('标签对应素材类型 / 归整示意');
}
function stateCard(label,x,y,w,h,which){
 const col=which?accent:secondary;
 rr(x,y,w,h,surface,26);box(x,y,w,h,border,26,2);
 const cx=x+w/2,cy=y+h*.43,R=Math.min(w,h)*.27;
 box(cx-R,cy-R,R*2,R*2,col,R*.4,5);
 if(which){
  for(let i=0;i<3;i++){rr(cx-R*.55,cy-R*.42+i*R*.48,R*1.1,R*.18,col,5)}
  a(.35,()=>dot(cx+R*.6,cy-R*.66,R*.25,col));
 }else{
  for(let i=0;i<3;i++){const xx=cx+(i-1)*R*.58,yy=cy+(i%2?-.25:.16)*R;c.save();c.translate(xx,yy);c.rotate((i-1)*.28);rr(-R*.24,-R*.30,R*.48,R*.60,col+'A0',5);c.restore()}
 }
 text(which?'02 / DESTINATION':'01 / ORIGIN',cx,y+h*.76,24,muted,650,'center',w-30);
 text(label,cx,y+h*.88,44,ink,800,'center',w-44);
}
function portal(){
 header('04 / SEMANTIC HANDOFF');const [from,to]=S.labels;
 const cx=W*.5,cy=H*(V?.525:.52),w=Math.min(W-2*M, V?720:W*.49),h=Math.min(H*.52, w*.67);
 rad(cx,cy,U*.70,secondary);stateCard(from,cx-w/2,cy-h/2,w,h,false);
 const m=smooth((p-.12)/.68),startR=Math.min(w,h)*.035,endR=Math.hypot(w/2,h/2)*1.08,r=mix(startR,endR,m);
 if(m>0){
   c.save();c.beginPath();c.arc(cx,cy,r,0,Math.PI*2);c.clip();rr(cx-w/2-4,cy-h/2-4,w+8,h+8,bg,28);
   stateCard(to,cx-w/2,cy-h/2,w,h,true);c.restore();
   a(1-smooth((m-.80)/.2),()=>{c.save();c.beginPath();c.rect(M,H*.225,W-2*M,H*.58);c.clip();c.strokeStyle=accent;c.lineWidth=8;c.beginPath();c.arc(cx,cy,r,0,Math.PI*2);c.stroke();c.strokeStyle=secondary+'88';c.lineWidth=2;c.beginPath();c.arc(cx,cy,r+14,0,Math.PI*2);c.stroke();c.restore()});
 }
 const yy=H*.83,tx=W/2,span=Math.min(W-2*M,540);
 line(tx-span/2,yy,tx+span/2,yy,border,3);line(tx-span/2,yy,tx-span/2+span*m,yy,accent,5);
 text(from,tx-span/2,yy-28,25,muted,600,'left',span*.4);text(to,tx+span/2,yy-28,25,ink,750,'right',span*.4);
 dot(tx-span/2+span*m,yy,10,accent);footer('同一构图 / 不同语义状态');
}
const renderers={od_adu_spatial_data_city:dataCity,od_adu_decision_balance:balance,od_adu_card_assembly:cardAssembly,od_adu_semantic_portal:portal};
window.__vectrailSeek=function(sec){p=cl((Number.isFinite(sec)?sec:0)/S.duration);c.setTransform(S.width/W,0,0,S.height/H,0,0);c.clearRect(0,0,W,H);rr(0,0,W,H,bg);renderers[S.id]()};
window.__vectrailSeek(0);
`;

export const aduOriginalMotionPresets:ODProductPreset[]=definitions.map(([id,titleZh,titleEn,descriptionZh,descriptionEn])=>({
  id,titleZh,titleEn,descriptionZh,descriptionEn,build:s=>makeHTML(id,s),
}));


