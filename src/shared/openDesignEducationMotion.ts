/**
 * Original, dependency-free education motion scenes inspired by the OpenDesign/
 * HyperFrames template catalog. No upstream code, fonts, logos or media copied.
 */
export interface EducationMotionSpec {
  width: number; height: number; duration: number;
  title: string; subtitle: string; accentColor: string; dark?: boolean; transparent?: boolean; theme?: Partial<Record<'background'|'surface'|'text'|'muted'|'accentSecondary'|'border', string>>; themeTokens?: Partial<Record<'background'|'surface'|'text'|'muted'|'accentSecondary'|'border', string>>; imageDataUrl?: string;
}
type Kind = 'decision' | 'editorial' | 'rollup' | 'stat' | 'kinetic' | 'minimal' | 'route' | 'causal' | 'annotatedCode' | 'semantic' | 'story';
const bounded = (n: number, fallback: number, min: number, max: number) =>
  Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
const safeJSON = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
  .replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
function build(kind: Kind, spec: EducationMotionSpec): string {
  const palette = Object.fromEntries(Object.entries(spec.themeTokens ?? spec.theme ?? {}).filter(([k,v]) => ['background','surface','text','muted','accentSecondary','border'].includes(k) && typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)));
  const config = {
    kind, width: Math.round(bounded(spec.width,1280,160,4096)),
    height: Math.round(bounded(spec.height,720,160,4096)),
    duration: bounded(spec.duration,6,.1,360),
    title: String(spec.title || '知识讲解').slice(0,160),
    subtitle: String(spec.subtitle || '').slice(0,360),
    accent: /^#[0-9a-f]{6}$/i.test(spec.accentColor) ? spec.accentColor : '#597E62',
    dark: spec.dark === true, transparent: spec.transparent === true, palette
  };
  return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><style>html,body{margin:0;overflow:hidden}canvas{display:block}</style></head><body><canvas id="stage" width="'+config.width+'" height="'+config.height+'"></canvas><script>const S='+safeJSON(config)+';\n'+runtime+'</script></body></html>';
}
const runtime = String.raw`
const C=document.getElementById('stage'), c=C.getContext('2d');
const scale=Math.min(S.width,S.height)/1000, W=S.width/scale,H=S.height/scale, portrait=H>W;
const pad=72, P=S.palette, ink=P.text||(S.dark?'#f4f2eb':'#222820'), mute=P.muted||(S.dark?'#babfb6':'#58645a'), paper=P.background||(S.dark?'#171c1a':'#f8f5ee'), card=P.surface||(S.dark?'#29302d':'#ebece3'), accent=S.accent, secondary=P.accentSecondary||(S.dark?'#dda977':'#91644b'), border=P.border||mute;
const contrast=h=>{const r=parseInt(h.slice(1,3),16),g=parseInt(h.slice(3,5),16),b=parseInt(h.slice(5,7),16);return (r*299+g*587+b*114)/1000>150?'#17201c':'#ffffff';};
const font='Microsoft YaHei, PingFang SC, Noto Sans CJK SC, system-ui, sans-serif';
const clamp=x=>Math.max(0,Math.min(1,x));const ease=x=>1-Math.pow(1-clamp(x),3);
const chunks=S.subtitle.split(/[|｜\n]/).map(x=>x.trim()).filter(Boolean);
const item=(i,fallback)=>chunks[i]||fallback;
function txt(s,x,y,size,color=ink,weight=600,align='left',family=font){c.font=weight+' '+size+'px '+family;c.fillStyle=color;c.textAlign=align;c.textBaseline='middle';c.fillText(String(s),x,y);}
function wrap(s,x,y,width,size,color=ink,weight=650,maxLines=2,align='left'){
 c.font=weight+' '+size+'px '+font;let lines=[],line='';
 for(const ch of Array.from(String(s))){if(c.measureText(line+ch).width>width&&line){lines.push(line);line=ch;}else line+=ch;}
 if(line)lines.push(line);if(lines.length>maxLines){lines=lines.slice(0,maxLines);let l=lines[maxLines-1];while(l&&c.measureText(l+'…').width>width)l=l.slice(0,-1);lines[maxLines-1]=l+'…';}
 lines.forEach((l,i)=>txt(l,x,y+i*size*1.2,size,color,weight,align));return lines.length;
}
function rect(x,y,w,h,color,r=0){c.beginPath();c.roundRect(x,y,Math.max(0,w),Math.max(0,h),Math.min(r,w/2,h/2));c.fillStyle=color;c.fill();}
function stroke(x,y,a,b,color=ink,width=2){c.beginPath();c.moveTo(x,y);c.lineTo(a,b);c.strokeStyle=color;c.lineWidth=width;c.stroke();}
function dot(x,y,r,color){c.beginPath();c.arc(x,y,Math.max(0,r),0,Math.PI*2);c.fillStyle=color;c.fill();}
function reveal(p,start,span,fn){const v=ease((p-start)/span);if(v===0)return;c.save();c.globalAlpha=v;c.translate(0,24*(1-v));fn(v);c.restore();}
function heading(label){txt(label,pad,70,24,accent,800);stroke(pad,110,W-pad,110,accent,2);wrap(S.title,pad,182,W-2*pad,portrait?65:64,ink,780,2);}
function footer(label){stroke(pad,H-84,W-pad,H-84,border,1);txt(label,pad,H-48,21,mute,500);}
function decision(p){
 heading('EXPLAIN / 01');const y0=H*.37,y1=H*.64,boxW=(W-2*pad-40)/2,h=portrait?155:138, mid=W/2;
 reveal(p,0,.2,()=>{rect(mid-boxW/2,y0-h/2,boxW,h,accent,20);wrap(item(0,'待判断条件'),mid,y0-10,boxW-44,37,contrast(accent),700,2,'center');});
 reveal(p,.20,.24,v=>{stroke(mid,y0+h/2,mid,y0+h/2+(y1-h/2-y0-h/2)*v,mute,3);
 if(v>.65){stroke(mid-boxW/2-20,y1-h/2-30,mid+boxW/2+20,y1-h/2-30,mute,3);}
 });
 [0,1].forEach(i=>reveal(p,.38+i*.17,.2,()=>{const x=pad+i*(boxW+40);stroke(x+boxW/2,y1-h/2-30,x+boxW/2,y1-h/2,mute,3);rect(x,y1-h/2,boxW,h,card,16);txt(i===0?'01':'02',x+24,y1-h/2+27,22,accent,800);wrap(item(i+1,i===0?'路径 A':'路径 B'),x+24,y1+18,boxW-44,35,ink,650,2);}));
 footer('DECISION TREE / 条件与分支');
}
function editorial(p){
 heading('DATA / 02');const raw=chunks.map(s=>{const i=s.lastIndexOf(':')>=0?s.lastIndexOf(':'):s.lastIndexOf('：');return [s.slice(0,i),Number(s.slice(i+1))];}).filter(x=>x[0]&&Number.isFinite(x[1])&&Math.abs(x[1])<=1e9).slice(0,8);
 const supplied=raw.length>=2,d=supplied?raw:[['A',18],['B',34],['C',29],['D',51],['E',65]],min=Math.min(0,...d.map(x=>x[1])),max=Math.max(1,...d.map(x=>x[1])),x0=pad+90,x1=W-pad-24,y0=H*.38,y1=H*.76;
 const Y=n=>y1-(n-min)/(max-min)*(y1-y0), X=i=>x0+(x1-x0)*i/(d.length-1);
 for(let j=0;j<5;j++){const n=min+(max-min)*j/4,y=Y(n);stroke(x0,y,x1,y,mute,1);txt(Math.round(n*10)/10,x0-14,y,20,mute,500,'right');}
 const prog=ease((p-.14)/.7)*(d.length-1);c.beginPath();c.moveTo(X(0),Y(d[0][1]));for(let i=1;i<d.length;i++){const k=clamp(prog-(i-1));if(k>0)c.lineTo(X(i-1)+(X(i)-X(i-1))*k,Y(d[i-1][1])+(Y(d[i][1])-Y(d[i-1][1]))*k);}c.strokeStyle=accent;c.lineWidth=7;c.lineJoin='round';c.stroke();
 d.forEach((a,i)=>{if(prog>=i){dot(X(i),Y(a[1]),9,accent);txt(a[1],X(i),Y(a[1])-28,24,ink,750,'center');}wrap(a[0],X(i),y1+38,Math.max(58,(x1-x0)/(d.length-1)-4),21,mute,500,1,'center');});
 footer(supplied?'DATA / 用户输入':'ILLUSTRATIVE DATA / 示例数据');
}
function rollup(p){
 heading('SUMMARY / 03');const values=chunks.slice(0,4);const rows=values.length?values:['要点一','要点二','要点三'];const y=H*.36,slot=(H*.50)/rows.length;
 rows.forEach((s,i)=>reveal(p,.09+i*.15,.24,v=>{let k=s.indexOf(':'),num=k>0&&Number.isFinite(Number(s.slice(k+1)))?Number(s.slice(k+1)):null,label=num===null?s:s.slice(0,k);const yy=y+i*slot;stroke(pad,yy-21,W-pad,yy-21,mute,1);txt(String(i+1).padStart(2,'0'),pad,yy+slot*.29,40,accent,800);wrap(label,pad+92,yy+slot*.29,W-2*pad-(num===null?100:310),38,ink,650,2);if(num!==null){txt((num*v).toFixed(Number.isInteger(num)?0:1),W-pad,yy+slot*.29,55,accent,760,'right');} }));
 footer('KEY TAKEAWAYS / 重点归纳');
}
function stat(p){
 const raw=chunks[0]||'42%',match=raw.match(/^(-?(?:\d+(?:\.\d+)?))\s*(%)$/),v=ease((p-.12)/.65),num=match?Number(match[1]):null;
 heading('ONE METRIC / 04');const cx=W/2,cy=H*.53,r=Math.min(W*.26,H*.23);c.beginPath();c.arc(cx,cy,r,-Math.PI/2,Math.PI*1.5);c.strokeStyle=card;c.lineWidth=26;c.stroke();if(num!==null){c.beginPath();c.arc(cx,cy,r,-Math.PI/2,-Math.PI/2+Math.PI*2*clamp(num/100)*v);c.strokeStyle=accent;c.lineWidth=26;c.lineCap='round';c.stroke();c.lineCap='butt';}
 reveal(p,.06,.3,()=>wrap(num===null?raw:Math.round(num*v)+'%',cx,cy-8,r*1.8,Math.min(138,r*.66),ink,800,1,'center'));
 reveal(p,.42,.22,()=>wrap(item(1,'指标说明'),cx,cy+r+52,W-2*pad,37,mute,550,2,'center'));
 footer(chunks.length?'KEY FIGURE / 用户输入':'DEMO FIGURE / 示例指标');
}
function kinetic(p){
 const parts=chunks.length?chunks:[S.title,'拆开理解','连接起来'];const count=parts.length, k=Math.min(count-1,Math.floor(clamp(p)*count));const local=clamp(p*count-k); const phase=ease(local/.25);
 rect(pad,H*.17,W-2*pad,8,card);rect(pad,H*.17,(W-2*pad)*p,8,accent);txt('0'+(k+1)+' / 0'+count,pad,H*.10,26,accent,800);c.save();c.globalAlpha=phase;c.translate((1-phase)*-80,0);wrap(parts[k],pad,H*.43,W-2*pad,portrait?112:105,ink,850,3);c.restore();wrap(S.title,pad,H*.78,W-2*pad,32,mute,550,2);footer('KINETIC TYPE / 概念强调');
}
function minimal(p){
 heading('BUILD / 06');const steps=chunks.length?chunks.slice(0,4):['观察问题','构建解释','验证结论'];const n=steps.length, y0=H*.37,y1=H*.75, dx=portrait?0:(W-2*pad)/(Math.max(1,n-1)),dy=portrait?(y1-y0)/Math.max(1,n-1):0, x0=portrait?pad+35:pad+55;
 steps.forEach((s,i)=>reveal(p,.08+i*.17,.25,v=>{const x=x0+dx*i-(portrait?0:(110*i/Math.max(1,n-1))),y=y0+dy*i+(portrait?0:65);if(i>0)stroke(x-(portrait?0:dx-110/Math.max(1,n-1)),y-dy,x,y,mute,3);dot(x,y,26,accent);txt(i+1,x,y,27,contrast(accent),800,'center');if(portrait)wrap(s,x+55,y-6,W-x-pad-55,39,ink,700,2);else wrap(s,x,y+75,Math.max(90,(W-2*pad)/n-14),34,ink,700,2,'center');}));
 footer('SEQUENTIAL BUILD / 分步推演');
}
function route(p){
 heading('JOURNEY / 07');const labels=chunks.length>=2?chunks.slice(0,5):[chunks[0]||'起点','关键节点','目标'];const y0=H*.37,y1=H*.74,x0=pad+64,x1=W-pad-64;const pts=labels.map((_,i)=>[x0+(x1-x0)*i/Math.max(labels.length-1,1),y0+(y1-y0)*(.25+.58*(i%2))]);if(portrait)pts.forEach((v,i)=>{v[0]=i%2?W*.69:W*.25;v[1]=y0+(y1-y0)*i/Math.max(labels.length-1,1);});
 const progress=ease((p-.1)/.76)*(pts.length-1);
 pts.forEach((a,i)=>{if(i&&progress>i-1){const b=pts[i-1],z=clamp(progress-i+1);stroke(b[0],b[1],b[0]+(a[0]-b[0])*z,b[1]+(a[1]-b[1])*z,accent,7);}if(progress>=i){dot(...a,22,accent);txt(i+1,a[0],a[1],24,contrast(accent),800,'center');wrap(labels[i],a[0],a[1]+45,portrait?W*.42:Math.max(100,(W-2*pad)/labels.length),28,ink,680,2,'center');}});
 footer('PATH / 示意路线，非地理地图');
}

function causal(p){
 heading('CAUSE / EFFECT');const top=H*.36,bottom=H*.77, gap=54,bw=portrait?W-2*pad:(W-2*pad-gap)/2,bh=portrait?(bottom-top-gap)/2:bottom-top;
 const positions=portrait?[[pad,top],[pad,top+bh+gap]]:[[pad,top],[pad+bw+gap,top]];
 const labels=[item(0,'原因 / BEFORE'),item(1,'结果 / AFTER')];
 positions.forEach(([x,y],i)=>reveal(p,.05+i*.27,.28,v=>{
  rect(x,y,bw,bh,card,18);stroke(x+24,y+22,x+bw-24,y+22,i?secondary:accent,6);
  txt(i?'02 / EFFECT':'01 / CAUSE',x+26,y+57,24,i?secondary:accent,800);
  wrap(labels[i],x+26,y+112,bw-52,portrait?49:52,ink,800,2);
  if(!portrait)wrap(item(i+2,i?'观察到的变化':'起始条件'),x+26,y+bh*.75,bw-52,29,mute,500,2);
 }));
 reveal(p,.32,.3,v=>{const x=portrait?W/2:pad+bw+gap/2,y=portrait?top+bh+gap/2:top+bh/2;dot(x,y,19,secondary);txt(portrait?'↓':'→',x,y,25,contrast(secondary),800,'center');});
 footer('CAUSAL COMPARISON / 因果对照（由用户定义关联）');
}
function annotatedCode(p){
 heading('CODE / READING');const lines=(chunks.length?chunks:['输入数据','执行规则','返回结果']).slice(0,6);
 const x=pad,y=H*.34,w=W-2*pad,h=H*.46, row=(h-64)/lines.length, active=Math.min(lines.length-1,Math.floor(p*lines.length));
 rect(x,y,w,h,card,17);stroke(x+20,y+44,x+w-20,y+44,border,2);dot(x+29,y+22,6,accent);dot(x+49,y+22,6,secondary);txt('STEP '+String(active+1).padStart(2,'0')+' / '+String(lines.length).padStart(2,'0'),x+76,y+22,19,mute,700);
 for(let i=0;i<lines.length;i++){const yy=y+50+i*row,v=ease((p-i/lines.length+.08)/.16),selected=i===active; if(selected){rect(x+13,yy,w-26,row-5,accent,8);rect(x+18,yy+5,5,row-15,secondary,2);} const fg=selected?contrast(accent):ink;
  txt(String(i+1).padStart(2,'0'),x+36,yy+row/2,Math.min(29,row*.46),selected?fg:mute,600);
  c.save();c.globalAlpha=.45+.55*v;wrap(lines[i],x+96,yy+row/2,w-122,Math.min(37,row*.52),fg,selected?760:580,1);c.restore();
 }
 footer('ANNOTATED LINES / 逐行阅读（文字不会执行）');
}
function semantic(p){
 heading('SEMANTIC / GROUPS');const groups=(chunks.length?chunks:['概念：定义','操作：过程','检验：结论']).slice(0,5);const y0=H*.35,span=H*.45,slot=span/groups.length;
 groups.forEach((value,i)=>reveal(p,.06+i*.13,.24,v=>{
  const sep=value.search(/[:：]/),label=sep>0?value.slice(0,sep):'组 '+(i+1),body=sep>0?value.slice(sep+1):value;
  const y=y0+i*slot,col=i%2?secondary:accent;rect(pad,y,W-2*pad,slot-12,card,12);rect(pad,y,12,slot-12,col,6);
  const lw=portrait?210:290;
  wrap(label,pad+35,y+(slot-12)/2,lw-30,Math.min(36,slot*.30),col,800,1);
  stroke(pad+lw,y+14,pad+lw,y+slot-25,border,2);
  wrap(body,pad+lw+24,y+(slot-12)/2,W-2*pad-lw-58,Math.min(38,slot*.32),ink,650,1);
  txt(String(i+1).padStart(2,'0'),W-pad-20,y+16,15,mute,600,'right');
 }));
 footer('SEMANTIC STRIPES / 色条按类别，不代表数值');
}
function story(p){
 heading('VISUAL LESSON / CHAPTERS');const parts=[item(0,'问题：要理解什么？'),item(1,'转折：关键解释'),item(2,'结论：学到了什么？')];
 const n=Math.min(2,Math.floor(p*3)),frac=clamp(p*3-n), y=H*.38,h=H*.37,w=W-2*pad;
 const colors=[accent,secondary,accent];const activeColor=colors[n], local=ease(frac/.22);
 const tabW=(w-32)/3;
 for(let i=0;i<3;i++){const tx=pad+i*(tabW+16);rect(tx,y-48,tabW,7,border,3);rect(tx,y-48,tabW*clamp(p*3-i),7,colors[i],3);txt(['01 问题','02 转折','03 结论'][i],tx,y-20,25,i===n?colors[i]:mute,700);}
 rect(pad,y,w,h,card,22);rect(pad,y,10,h,activeColor,5);txt(String(n+1).padStart(2,'0'),pad+32,y+h*.23,Math.min(90,h*.23),activeColor,850);
 c.save();c.globalAlpha=.65+.35*local;c.translate(0,(1-local)*38);wrap(parts[n],pad+32,y+h*.57,w-64,portrait?57:62,ink,800,2);c.restore();
 footer('THREE CHAPTERS / 三段故事');
}

const scenes={decision,editorial,rollup,stat,kinetic,minimal,route,causal,annotatedCode,semantic,story};
window.__vectrailSeek=function(t){const p=clamp((Number.isFinite(t)?t:0)/S.duration);c.setTransform(scale,0,0,scale,0,0);c.clearRect(0,0,W,H);if(!S.transparent)rect(0,0,W,H,paper);scenes[S.kind](p);};
window.__vectrailSeek(0);
`;
const descriptor = (kind:Kind,id:string,titleZh:string,titleEn:string,descriptionZh:string,descriptionEn:string) =>
 ({id,titleZh,titleEn,descriptionZh,descriptionEn,build:(spec:EducationMotionSpec)=>build(kind,spec)});
export const openDesignEducationPresets = [
 descriptor('decision','od_edu_decision','条件分支推演','Decision Tree','副标题用 | 分隔：条件|路径A|路径B','Subtitle: condition | path A | path B'),
 descriptor('editorial','od_edu_editorial_chart','编辑部风趋势图','Editorial Trend Chart','副标题输入 A:18|B:34|C:52；无数据时明确标注示例','Subtitle: A:18 | B:34 | C:52; labeled sample defaults'),
 descriptor('rollup','od_edu_rollup','重点清单与数据汇总','Key Takeaways Rollup','副标题用 | 分隔要点，可用 标签:数值 逐项计数','Subtitle: takeaways | label:number for count-up'),
 descriptor('stat','od_edu_stat','焦点比例指标','Focal Percentage','副标题 42%|指标名称；默认明确示例','Subtitle: 42% | metric label; sample defaults marked'),
 descriptor('kinetic','od_edu_kinetic','节奏概念大字','Kinetic Concept Type','副标题以 | 分隔各个概念；逐句切换','Subtitle: concepts separated by |'),
 descriptor('minimal','od_edu_build','极简逐段构建','Sequential Minimal Build','副标题输入最多四项步骤','Subtitle: up to four steps separated by |'),
 descriptor('route','od_edu_route','节点旅程路径','Journey Path','副标题输入最多五个节点，示意图非地理数据','Subtitle: up to five schematic route nodes'),
 descriptor('causal','od_edu_causal','双面板因果对照','Causal Comparison','副标题 原因|结果|原因说明|结果说明','Subtitle: cause | effect | optional notes'),
 descriptor('annotatedCode','od_edu_annotated_code','代码与文字逐行高亮','Annotated Code / Lines','副标题用 | 输入最多六行文字，不执行代码','Subtitle: up to six text lines; no code executed'),
 descriptor('semantic','od_edu_semantic_stripes','语义分类彩条','Semantic Color Stripes','副标题 分类:解释|分类:解释，最多五组','Subtitle: category:meaning | category:meaning'),
 descriptor('story','od_edu_story_chapters','三阶段故事章节','Three Chapter Lesson','副标题 问题|转折|结论','Subtitle: question | turning point | conclusion')
] as const;
