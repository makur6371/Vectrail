import type {ODProductPreset,ODProductSpec} from './openDesignProductMotion';
export const TALKING_HEAD_METRIC_ID='od_baicai_metric_ring_overlay';
export type Metric={label:string;value:number|null};
/** Only percentages with explicit numeric input; unknown stays unknown, never invented. */
export function parseMetricRings(s:string):Metric[]|undefined{
 const parts=s.trim().split('|');if(parts.length<1||parts.length>3)return undefined;
 const ret:Metric[]=[];
 for(const item of parts){
  const m=item.match(/^([^:：|]{1,10})\s*[:：]\s*(\?|(?:\d{1,3}(?:\.\d{1,2})?)\s*%?)$/u);
  if(!m)return undefined;
  const label=m[1].trim(),num=m[2]==='?'?null:Number(m[2].replace('%','').trim());
  if(!label||ret.some(a=>a.label===label)||(num!==null&&(!Number.isFinite(num)||num<0||num>100)))return undefined;
  ret.push({label,value:num});
 }
 return ret;
}
const safeJson=(v:unknown)=>JSON.stringify(v).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
function build(s:ODProductSpec){
 const raw=parseMetricRings(String(s.subtitle??''));
 const data={w:Math.max(16,Math.round(s.width)),h:Math.max(16,Math.round(s.height)),d:Math.max(.5,s.duration),title:Array.from(String(s.title??'')).slice(0,24).join(''),metrics:raw??[{label:'指标 A',value:null},{label:'指标 B',value:null}],placeholder:!raw,accent:/^#[0-9a-f]{6}$/i.test(s.accentColor)?s.accentColor:'#78D7EE'};
 return '<!doctype html><html><head><meta charset="utf-8"><style>html,body{background:transparent;margin:0;width:100%;height:100%;overflow:hidden}canvas{display:block;width:100%;height:100%}</style></head><body><canvas id="stage"></canvas><script>(function(){const S='+safeJson(data)+';'+RUNTIME+'})();</script></body></html>';
}
const RUNTIME=String.raw`
const cv=document.getElementById('stage'),c=cv.getContext('2d');cv.width=S.w;cv.height=S.h;
const W=S.w,H=S.h,U=Math.min(W,H),V=H>W,cl=x=>Math.max(0,Math.min(1,x)),ease=x=>1-(1-cl(x))**3,smooth=x=>{x=cl(x);return x*x*(3-2*x)};
function text(s,x,y,z,col,align='center',weight=700,max=W){c.font=weight+' '+z+'px "Microsoft YaHei UI","Arial",sans-serif';c.textBaseline='middle';c.textAlign=align;c.fillStyle=col;c.fillText(s,x,y,max)}
function draw(t){
 let p=cl(t/S.d),a=ease(p/.22),out=1-smooth((p-.91)/.09),n=S.metrics.length;
 const w=Math.min(W*.88,U*(V?.88:1.35)),h=Math.min(H*.34,U*.45),x=(W-w)/2,y=H*.74-h/2+(1-a)*U*.045,rad=Math.min(w/(n*3.0),h*.22);
 c.clearRect(0,0,W,H);c.save();c.globalAlpha=a*out;
 c.beginPath();c.roundRect(x,y,w,h,U*.025);c.fillStyle='rgba(12,16,23,0.88)';c.fill();c.strokeStyle='rgba(255,255,255,0.36)';c.lineWidth=Math.max(1,U*.002);c.stroke();
 text(S.title||'指标概览',x+w*.055,y+h*.16,Math.min(U*.049,h*.14),'#F9FAFB','left',700,w*.72);
 if(S.placeholder)text('待填数据',x+w*.945,y+h*.16,U*.024,'#FFD38A','right',600,w*.30);
 c.strokeStyle='rgba(255,255,255,0.15)';c.beginPath();c.moveTo(x+w*.055,y+h*.31);c.lineTo(x+w*.945,y+h*.31);c.stroke();
 let centerY=y+h*.59;
 S.metrics.forEach((m,i)=>{
  const cx=x+w*(i+.5)/n,k=ease((p-.13-i*.035)/.50);
  c.lineWidth=Math.max(4,rad*.15);c.lineCap='round';c.strokeStyle='rgba(255,255,255,.20)';c.beginPath();c.arc(cx,centerY,rad,0,Math.PI*2);c.stroke();
  if(m.value!==null&&m.value>0){c.strokeStyle=S.accent;c.beginPath();c.arc(cx,centerY,rad,-Math.PI/2,-Math.PI/2+Math.PI*2*(m.value/100)*k);c.stroke()}
  const precision=m.value===null?0:(String(m.value).split('.')[1]||'').length;
  const val=m.value===null?'?':(Math.round(m.value*k*10**precision)/10**precision).toFixed(precision)+'%';
  text(val,cx,centerY,Math.min(rad*.55,U*.05),'#FFFFFF','center',800,rad*1.75);
  text(m.label,cx,y+h*.88,Math.min(h*.11,U*.032),'#E5E7EB','center',500,w/n*.85);
 });
 c.restore();
}
window.__vectrailSeek=(t)=>draw(Number.isFinite(t)?t:0);window.__vectrailSeek(0);
`;
export const talkingHeadMetricPresets:ODProductPreset[]=[{id:TALKING_HEAD_METRIC_ID,titleZh:'口播浮层 · 真实百分比环形图',titleEn:'Talking head metric ring overlay',descriptionZh:'1–3个透明百分比环形图，真实值或未知？；叠放在讲述者下方',descriptionEn:'1–3 percentage rings over footage; unknown remains unknown; transparent overlay',build}];
