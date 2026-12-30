import type { ODProductPreset, ODProductSpec } from './openDesignProductMotion';

// Original, silent, alpha-channel typography; inspired by visual techniques in the
// 剪入佳境 and 阿哲 references, not copied media, original preset files, fonts or soundtrack.
const definitions = [
  ['od_caption_orbit','立体环绕关键词','Orbit headline','前景核心词与环绕的辅助文字；适合短促概念强调','Central headline with orbiting secondary text'],
  ['od_caption_layered_hit','错层撞色关键词','Layered accent hit','背景大字与前景重点词错层进入；适合反转、结论','Oversized backdrop phrase with a contrasting foreground accent'],
  ['od_caption_flip_stagger','逐字翻转入场','Staggered flip','逐字快速翻转后稳定停留；适合短标题','Staggered character rotation and a readable settled hold'],
  ['od_caption_cylinder_roll','圆柱滚动关键词','Cylinder roll','文字层层滚动后定格，适合寻找线索、流程关键词','Layered cylinder roll into one readable keyword'],
  ['od_caption_zoom_shake','放大震动关键词','Zoom shake','短促的放大和衰减震动，强调意外或反差','Damped zoom hit for a surprise or contrast'],
  ['od_caption_drop_reveal','向下显露关键词','Downward reveal','垂直遮罩显露，适合揭晓问题或新结论','Vertical matte reveal for a question or answer'],
  ['od_caption_ice_drift','冰晶轻飘关键词','Ice drift','轻微起伏与微粒，突出冷静知识点','Light floating text and restrained particles for a calm takeaway'],
  ['od_caption_serif_duotone','双色宋体强调','Duotone editorial serif','正文与强调词渐进揭示；适合观点或高阶讲解','Editorial serif phrase with a contrasting final emphasis'],
] as const;
export const captionMotionIds = definitions.map(d=>d[0]) as readonly string[];
const safeJson = (value:unknown) => JSON.stringify(value).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const color = (s:string|undefined, fallback:string)=>/^#[0-9a-f]{6}$/i.test(s||'')?s:fallback;
function html(id:string,s:ODProductSpec) {
 const data={id,w:Math.max(16,Math.round(s.width)),h:Math.max(16,Math.round(s.height)),d:Math.max(.5,s.duration),title:Array.from(s.title.trim()).slice(0,24).join(''),subtitle:Array.from(s.subtitle.trim()).slice(0,24).join(''),ink:'#FFFFFF',accent:color(s.accentColor,'#FFD45A')};
 return '<!doctype html><html><head><meta charset="utf-8"><style>html,body{background:transparent;margin:0;width:100%;height:100%;overflow:hidden}canvas{display:block;width:100%;height:100%}</style></head><body><canvas id="stage"></canvas><script>(function(){const S='+safeJson(data)+';'+RUNTIME+'})();</script></body></html>';
}
const RUNTIME=String.raw`
const cv=document.getElementById('stage'),c=cv.getContext('2d');cv.width=S.w;cv.height=S.h;
const W=S.w,H=S.h,U=Math.min(W,H),X=W/2,Y=H/2,cl=x=>Math.max(0,Math.min(1,x)),ease=x=>1-(1-cl(x))**3,smooth=x=>{x=cl(x);return x*x*(3-2*x)};
const A=S.accent,F='"Microsoft YaHei UI","Microsoft YaHei","Arial",sans-serif',SER='"SimSun","Georgia",serif';
function font(sz,f=F){c.font='800 '+sz+'px '+f;c.textAlign='center';c.textBaseline='middle'}
function measure(t,sz,f=F){font(sz,f);return c.measureText(t).width}
function fit(t,sz,f=F){return Math.min(sz,sz*W*.82/Math.max(1,measure(t,sz,f)))}
function words(t,x,y,sz,ink,op=1,angle=0,sx=1,sy=1,f=F){if(!t||op<=0)return;c.save();c.translate(x,y);c.rotate(angle);c.scale(sx,sy);c.globalAlpha=cl(op);font(sz,f);c.lineJoin='round';c.strokeStyle='#05070B';c.lineWidth=Math.max(1.5,sz*.055);c.strokeText(t,0,0);c.fillStyle=ink;c.fillText(t,0,0);c.restore()}
function draw(t){
 const p=cl(t/S.d),entry=ease(p/.22),out=1-smooth((p-.90)/.10),a=S.title,b=S.subtitle,sz=fit(a,U*.15),sub=fit(b,U*.095);
 c.clearRect(0,0,W,H);
 if(S.id==='od_caption_orbit'){
   const r=Math.min(W*.35,U*.36),phase=(1-entry)*-1.2+p*1.65,n=6;
   for(let i=0;i<n;i++){const k=phase+i*2*Math.PI/n,z=Math.sin(k),x=X+Math.cos(k)*r*entry,y=Y+z*U*.18;
     words(b,x,y,Math.min(sub*.90,U*.092),A,(.52+.42*Math.max(0,z))*entry*out,Math.cos(k)*.28,.83+.12*z,.64+.32*z);
   }
   words(a,X,Y,sz,'#FFFFFF',entry*out,0,.86+.14*entry,.86+.14*entry);
 } else if(S.id==='od_caption_layered_hit'){
   const z=ease((p-.05)/.23),k=ease((p-.16)/.21),back=fit(b,U*.22);
   words(b,X-(1-z)*U*.22,Y-U*.028,back,'#B7BDC9',.48*z*out,0,1,1);
   words(a,X+(1-k)*U*.18,Y+U*.034,sz,A,k*out,0,.88+.12*k,.88+.12*k);
 } else if(S.id==='od_caption_flip_stagger'){
   const chars=Array.from(a),s=fit(a,U*.16);font(s);const widths=chars.map(ch=>c.measureText(ch).width),total=widths.reduce((u,v)=>u+v,0),step=.19/Math.max(chars.length-1,1);let x=X-total/2;
   chars.forEach((ch,i)=>{const k=ease((p-i*step)/.22),d=widths[i];words(ch,x+d/2,Y-(1-k)*U*.065,s,i===chars.length-1?A:'#FFFFFF',k*out,(1-k)*-.34,1,Math.max(.05,k));x+=d});
   words(b,X,Y+U*.14,sub,'#FFFFFF',ease((p-.3)/.14)*out);
 } else if(S.id==='od_caption_cylinder_roll'){
   const k=smooth(p/.35),r=U*.15, a0=(1-k)*1.34;
   const labels=[b||' ',a,b||' '];
   for(let i=0;i<3;i++){const phi=(i-1)*1.05+a0,z=Math.cos(phi),y=Y+Math.sin(phi)*r; if(z<=0)continue;
     words(labels[i],X,y, i===1?sz: Math.min(sz*.75,fit(labels[i],sz*.75)),i===1?A:'#FFFFFF',entry*out*(i===1?1:.38)*z,0,1,.26+.74*z);
   }
 } else if(S.id==='od_caption_zoom_shake'){
   const q=cl(p/.36),amp=(1-q),sh=Math.sin(q*Math.PI*7)*amp*U*.026,k=1-.38*Math.exp(-q*7)*Math.cos(q*Math.PI*4);
   words(a,X+sh,Y+sh*.35,sz,A,ease(p/.095)*out,sh/U*.45,k,k);
   words(b,X,Y+U*.13,sub,'#FFFFFF',ease((p-.18)/.15)*out);
 } else if(S.id==='od_caption_drop_reveal'){
   const k=smooth(p/.30),h=U*.22;
   c.save();c.beginPath();c.rect(W*.04,Y-h/2,W*.92,h*k);c.clip();
   words(a,X,Y-U*.045*(1-k),sz,A,out);c.restore();
   words(b,X,Y+U*.13,sub,'#FFFFFF',ease((p-.24)/.18)*out);
 } else if(S.id==='od_caption_ice_drift'){
   const k=ease(p/.26),y=Y+(1-k)*U*.065+Math.sin(p*4.8)*U*.006;
   c.save();c.fillStyle='#D4F4FF';for(let i=0;i<11;i++){const fx=X+Math.sin((i+1)*2.39)*U*.37,fy=y+Math.cos((i+1)*1.77)*U*.13+p*U*.025;c.globalAlpha=k*out*(.36+.25*Math.sin(p*3+i)**2);c.beginPath();c.arc(fx,fy,Math.max(1.1,U*.0047),0,Math.PI*2);c.fill()}c.restore();
   words(a,X,y,sz,'#FFFFFF',k*out);words(b,X,y+U*.13,sub,A,ease((p-.16)/.26)*out);
 } else {
   const f=SER,joined=a+(b?'  '+b:''),s=fit(joined,U*.145,f),wa=measure(a,s,f),gap=b?s*.30:0,wb=measure(b,s,f),start=X-(wa+gap+wb)/2;
   words(a,start+wa/2,Y+(1-entry)*U*.035,s,'#FFFFFF',entry*out,0,1,1,f);
   const k=ease((p-.13)/.25);words(b,start+wa+gap+wb/2,Y+(1-k)*U*.035,s,A,k*out,0,1,1,f);
 }
}
window.__vectrailSeek=(s)=>draw(Number.isFinite(s)?s:0);window.__vectrailSeek(0);
`;
export const captionMotionPresets:ODProductPreset[]=definitions.map(([id,titleZh,titleEn,descriptionZh,descriptionEn])=>({id,titleZh,titleEn,descriptionZh,descriptionEn,build:s=>html(id,s)}));
