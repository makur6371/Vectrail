import type { ODProductPreset, ODProductSpec } from './openDesignProductMotion';
import type { OriginalMotionInput } from './originalMotionInputs';

// Original alpha overlays inspired by the six observed opening techniques.
// They reveal the actual underlying footage; they do NOT segment a person.
const specs = [
  ['od_hook_dim_mask','口播开场 · 暗场蒙版揭示','Dimmed mask reveal','暗化现场，圆窗扩张并露出人物；可另叠真实透明前景。','Darkened scene with a growing reveal window; optional actual cutout above.'],
  ['od_hook_backdrop_wipe','口播开场 · 背景蒙版渐开','Backdrop mask sweep','背景大块渐开，底部重点字渐进出现；保留真实人物。','Background wipe with a lower headline, preserving real footage.'],
  ['od_hook_cinematic_spot','口播开场 · 聚光灯推入','Cinematic spotlight','柔边聚光从小到大，重点字进入后解除压暗。','Soft spotlight widens into the underlying footage.'],
  ['od_hook_type_window','口播开场 · 大小字与人物窗','Type and presenter window','黑色细网格、大小字排版、圆角蒙版揭示真人；不复制原片布局。','Fine dark grid, typographic hierarchy and a rounded footage window.'],
  ['od_hook_flash_focus','口播开场 · 瞬闪聚焦','Brief flash focus','一次短促柔闪转为圆形人物聚焦与重点字；无反复爆闪。','One soft pulse followed by a circular focus and headline.'],
  ['od_hook_crt_type','口播开场 · 电视纹理竖排字','CRT texture and vertical type','低强度扫描纹理、轻微边缘退晕和纵向重点字。','Subtle scanlines, vignette and vertically arranged key text.'],
] as const;
export const talkingHeadOpeningIds: readonly string[] = specs.map(s=>s[0]);
const safeJson=(s:unknown)=>JSON.stringify(s).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
function build(id:string,s:ODProductSpec){
 const data={id,w:Math.max(16,Math.round(s.width)),h:Math.max(16,Math.round(s.height)),d:Math.max(.5,s.duration),title:Array.from(String(s.title??'')).slice(0,28).join(''),subtitle:Array.from(String(s.subtitle??'')).slice(0,32).join(''),accent:/^#[0-9a-f]{6}$/i.test(s.accentColor)?s.accentColor:'#FF555C'};
 return '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent;width:100%;height:100%;overflow:hidden}canvas{display:block;width:100%;height:100%}</style></head><body><canvas id="stage"></canvas><script>(function(){const S='+safeJson(data)+';'+RUNTIME+'})();</script></body></html>';
}
const RUNTIME=String.raw`
const cv=document.getElementById('stage'),c=cv.getContext('2d');cv.width=S.w;cv.height=S.h;
const W=S.w,H=S.h,U=Math.min(W,H),V=H>W,CX=W/2,CY=H*(V?.34:.46);
const cl=x=>Math.max(0,Math.min(1,x)),ease=x=>1-(1-cl(x))**3,smooth=x=>{x=cl(x);return x*x*(3-2*x)},A=S.accent;
const fontFamily='"Microsoft YaHei UI","Microsoft YaHei","Arial",sans-serif',serif='"SimSun","Georgia",serif';
function txt(t,x,y,s,col,alpha=1,font=fontFamily,align='center',limit=W*.84){
 if(!t||alpha<=0)return;c.save();c.globalAlpha=cl(alpha);c.font='800 '+s+'px '+font;c.textBaseline='middle';c.textAlign=align;
 let m=c.measureText(t).width;if(m>limit)c.font='800 '+s*limit/m+'px '+font;
 c.lineJoin='round';c.lineWidth=Math.max(1.5,U*.003);c.strokeStyle='rgba(0,0,0,.81)';c.strokeText(t,x,y);c.fillStyle=col;c.fillText(t,x,y);c.restore();
}
function veil(alpha){c.fillStyle='rgba(5,7,11,'+cl(alpha)+')';c.fillRect(0,0,W,H)}
function hole(x,y,rx,ry,soft=0.23){
 c.save();c.translate(x,y);c.scale(rx,ry);c.globalCompositeOperation='destination-out';const g=c.createRadialGradient(0,0,0,0,0,1);
 g.addColorStop(0,'rgba(0,0,0,1)');g.addColorStop(Math.max(0,1-soft),'rgba(0,0,0,1)');g.addColorStop(1,'rgba(0,0,0,0)');
 c.fillStyle=g;c.fillRect(-1,-1,2,2);c.restore();
}
function grid(alpha){
 c.save();c.strokeStyle='rgba(255,255,255,'+cl(alpha)+')';c.lineWidth=Math.max(.7,U*.0008);let s=U/28;
 c.beginPath();for(let x=0;x<W;x+=s){c.moveTo(x,0);c.lineTo(x,H)}for(let y=0;y<H;y+=s){c.moveTo(0,y);c.lineTo(W,y)}c.stroke();c.restore()
}
function heading(p,hold,top=false){
 const a=ease((p-.07)/.18)*hold,b=ease((p-.18)/.17)*hold,y=top?H*.14:H*(V?.67:.76);
 txt(S.title,CX,y+(1-a)*U*.04,U*.079,'#FFFFFF',a);
 txt(S.subtitle,CX,y+U*.118+(1-b)*U*.035,U*.112,A,b,serif);
}
function draw(t){
 const p=cl(t/S.d),q=ease(p/.26),hold=smooth(p/.045)*(1-smooth((p-.81)/.19)),reveal=ease((p-.08)/.38);
 c.clearRect(0,0,W,H);
 switch(S.id){
 case 'od_hook_dim_mask':{
  veil((.74-.18*q)*hold);const rx=U*(.12+.32*reveal),ry=U*(.18+.53*reveal);hole(CX,H*(V?.40:.50),rx,ry,.13);
  const left=W*.09,y=H*(V?.66:.75),a=ease((p-.05)/.19)*hold,b=ease((p-.15)/.23)*hold;
  txt(S.title,left,y,U*.071,'#FFFFFF',a,fontFamily,'left',W*.80);
  txt(S.subtitle,left,y+U*.11,U*.129,A,b,serif,'left',W*.82);break;
 }
 case 'od_hook_backdrop_wipe':{
  veil(.52*hold);c.save();c.globalCompositeOperation='destination-out';const x=W*.5-wipe(q)*W*.5;
  c.fillStyle='#000';c.fillRect(x,0,Math.max(0,W-2*x),H*.70);c.restore();
  const g=c.createLinearGradient(0,H*.56,0,H);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,'+(.6*hold)+')');c.fillStyle=g;c.fillRect(0,H*.56,W,H*.44);
  heading(p,hold);break;
 }
 case 'od_hook_cinematic_spot':{
  veil((.68-.24*reveal)*hold);hole(CX,CY,U*(.17+.67*reveal),U*(.20+.65*reveal),.52);
  heading(p,hold);break;
 }
 case 'od_hook_type_window':{
  // Fully opaque design only outside the explicitly transparent rounded footage window.
  veil(.98*hold);grid(.12*hold);
  const w=V?W*.86:W*.63,h=V?H*.53:H*.66,top=V?H*.38:H*.27,x=(W-w)/2,y=top+(1-q)*U*.08;
  c.save();c.globalCompositeOperation='destination-out';c.fillStyle='#000';c.beginPath();c.roundRect(x,y,w,h,Math.min(U*.044,w/3,h/3));c.fill();c.restore();
  c.save();c.globalAlpha=q*hold;c.strokeStyle='rgba(255,255,255,.58)';c.lineWidth=U*.0025;c.beginPath();c.roundRect(x,y,w,h,U*.044);c.stroke();c.restore();
  heading(p,hold,true);break;
 }
 case 'od_hook_flash_focus':{
  // One limited-strength pulse; never a strobe.
  veil(.63*hold);hole(CX,CY,U*(.10+.37*reveal),U*(.10+.37*reveal),.28);
  const flash=.26*Math.max(0,1-Math.abs(p-.10)/.08)*hold;c.fillStyle='rgba(255,255,255,'+flash+')';c.fillRect(0,0,W,H);
  heading(p,hold);break;
 }
 case 'od_hook_crt_type':{
  veil(.18*hold);hole(CX,CY,U*.88,U*.72,.54);
  c.save();c.fillStyle='rgba(4,7,13,'+(.19*hold)+')';const step=Math.max(3,Math.round(U/150));
  for(let y=0;y<H;y+=step)c.fillRect(0,y,W,Math.max(1,step*.29));c.restore();
  const chars=Array.from(S.title).slice(0,10),size=Math.min(U*.074,H*.50/Math.max(1,chars.length));
  chars.forEach((ch,i)=>txt(ch,W*.13,H*.14+size*(i+.5),size,'#FFFFFF',ease((p-i*.017)/.19)*hold,serif));
  txt(S.subtitle,CX,H*.78,U*.098,A,ease((p-.16)/.26)*hold,serif);break;
 }
 }
}
const wipe=x=>Math.max(.05,x);
window.__vectrailSeek=t=>draw(Number.isFinite(t)?t:0);window.__vectrailSeek(0);
`;
export const talkingHeadOpeningPresets:ODProductPreset[]=specs.map(([id,titleZh,titleEn,descriptionZh,descriptionEn])=>({id,titleZh,titleEn,descriptionZh,descriptionEn,build:s=>build(id,s)}));
export const talkingHeadOpeningInputs: Record<string,OriginalMotionInput> = Object.fromEntries(specs.map(([id])=>[id,{
 title:'别急着开讲',subtitle:'先看结果',subtitleZh:'开场重点短语，可留空；不填写无依据数据',subtitleEn:'Short hook phrase; leave empty if no emphasis; no invented figures',theme:'editorial-ember',duration:3.8,
 use:'Opening 0–5s transparent overlay for actual talking-head footage. Match text and reveal to the first spoken idea, use source reframing or real alpha cutout if needed; the overlay is not segmentation.'
}]));
