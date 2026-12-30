import type { ODProductPreset, ODProductSpec } from './openDesignProductMotion';

/**
 * Vibe Motion-inspired original visuals built from general design concepts:
 * generic prompt UI; optical barrel curvature; chapter ruler; selective focus;
 * layered workflow. No reference UI captures, fonts, logos, code or audio included.
 */
const defs = [
  ['od_vibe_prompt_composer','AI 输入框 · 打字与提交','AI prompt composer','主标题为场景标题；副标题为输入内容，打字后展示模拟提交；不连接任何模型','Title: scene heading; subtitle: typed prompt; clearly marked simulated submission'],
  ['od_vibe_fisheye_keywords','曲面鱼眼 · 黄色重点扫描','Curved focal scan','主标题为黄色重点词，副标题为解释；曲面光学、逐条扫显','Title: highlighted words; subtitle: context; barrel curvature and scanning emphasis'],
  ['od_vibe_chapter_ruler','章节标尺 · 进度定位','Chapter ruler','副标题以 | 分隔 2–5 个章节；均匀示意进度，非真实项目时序','Subtitle: 2–5 chapters separated by |; uniform illustrative progress, not measured timing'],
  ['od_vibe_focus_spotlight','暗景聚光 · 局部解说','Spotlight focus','主标题为重点词，副标题以 | 分隔至多三条上下文，将中心结论聚光突出','Title: focus phrase; subtitle: up to 3 context lines separated by |; local focus'],
  ['od_vibe_continuous_world','连续舞台 · 语义空间漫游','Continuous semantic world','2–5 个短语，按 | 分隔；同一背景、同一方向的镜头移动和共享导航持续推进；示意','2–5 short phrases separated by |; one persistent stage, camera path and navigator; illustration'],
  ['od_vibe_halftone_chapter','金色网点 · 章节开幕','Halftone chapter opening','深色颗粒网点波纹，章节编号与大字依次出现；短章节转场','Dark moving halftone wave, editable chapter number and headline'],
  ['od_vibe_review_grid','素材筛选 · 十二格审片','Twelve-tile footage selection','可选导入4列3行等分联系表；副标题输入排除序号，按次序标红；无图片时明确示意','Optional 4-by-3 contact sheet, subtitle lists rejected tile numbers; placeholder demo when absent'],
  ['od_vibe_cascade_steps','立体卡片 · 步骤递进','Depth cascade steps','副标题以 | 分隔 2–4 步；前景依次切换焦点，无虚构数据','Subtitle: 2–4 steps separated by |; foreground focus cascades, no fabricated metrics'],
] as const;

export const vibeOriginalDefaults: Record<string, {title:string; subtitle:string; themeId:string; duration:number}> = {
  od_vibe_prompt_composer:{title:'一个新的想法',subtitle:'帮我做一个能实时预览、可反复修改的剪辑软件。',themeId:'studio-violet',duration:5},
  od_vibe_fisheye_keywords:{title:'内容决定分镜',subtitle:'先理解表达意图，再决定画面、素材与剪辑节奏。',themeId:'acid-stage',duration:4},
  od_vibe_chapter_ruler:{title:'剪辑进程',subtitle:'构思|素材|分镜|剪辑|验收',themeId:'white-editorial',duration:5},
  od_vibe_focus_spotlight:{title:'关键判断',subtitle:'现象与问题|选择与验证|回到核心结论',themeId:'telemetry',duration:4},
  od_vibe_continuous_world:{title:'从意图到成片',subtitle:'理解内容|选择素材|编排分镜|实时审片',themeId:'telemetry',duration:12},
  od_vibe_halftone_chapter:{title:'差距在哪里？',subtitle:'PART 02',themeId:'editorial-ember',duration:2.2},
  od_vibe_review_grid:{title:'从素材中挑出废镜头',subtitle:'2|8',themeId:'paper-editorial',duration:4.5},
  od_vibe_cascade_steps:{title:'从想法到成片',subtitle:'理解内容|挑选素材|编排镜头|预览修订',themeId:'modular-mint',duration:5},
};
const color = (s: string|undefined, fallback:string) => /^#[\da-f]{6}$/i.test(s??'') ? s! : fallback;
const bounded = (n:number, f:number, lo:number, hi:number) => Number.isFinite(n) ? Math.max(lo,Math.min(hi,n)) : f;
const safeJson = (v:unknown) => JSON.stringify(v).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');

function makeHTML(id:string, spec:ODProductSpec):string {
  const d=vibeOriginalDefaults[id], t=spec.themeTokens;
  const S={
    id,width:Math.round(bounded(spec.width,1920,16,8192)),height:Math.round(bounded(spec.height,1080,16,8192)),
    duration:bounded(spec.duration,d.duration,.1,360),
    title:Array.from(String(spec.title??'').trim() || d.title).slice(0,120).join(''),
    subtitle:Array.from(String(spec.subtitle??'').trim() || d.subtitle).slice(0,160).join(''),
    palette:{bg:color(t?.background,'#211C29'),panel:color(t?.surface,'#342E43'),fg:color(t?.text,'#F4F0FF'),muted:color(t?.muted,'#BEB3D5'),
      accent:color(spec.accentColor,'#C5ACFF'),secondary:color(t?.accentSecondary,'#7ADECF'),border:color(t?.border,'#49415F')},
  };
  const img=id==='od_vibe_review_grid' && typeof spec.imageDataUrl==='string' && spec.imageDataUrl.length<=8*1024*1024 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(spec.imageDataUrl)?spec.imageDataUrl:'';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}canvas{display:block;width:100%;height:100%}</style></head><body><canvas id="stage"></canvas>'+(img?'<img id="contact-sheet" style="display:none" alt="" src="'+img+'">':'')+'<script>(function(){const S='+safeJson(S)+';\n'+RUNTIME+'\n})();</script></body></html>';
}

const RUNTIME=String.raw`
const cv=document.getElementById('stage'),ctx=cv.getContext('2d');
cv.width=S.width;cv.height=S.height;
const sh=1000,W=1000*S.width/Math.min(S.width,S.height),H=1000*S.height/Math.min(S.width,S.height),V=H>W,M=sh*.085;
const {bg,panel,fg,muted,accent,secondary,border}=S.palette;
const font='"Microsoft YaHei","Segoe UI",Arial,sans-serif', mono='Consolas,"Microsoft YaHei",monospace';
let p=0;
const clamp=(v,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v)), ease=v=>1-Math.pow(1-clamp(v),3), smooth=v=>{let x=clamp(v);return x*x*(3-2*x)};
const phase=(a,b)=>ease((p-a)/(b-a)), lin=(a,b)=>clamp((p-a)/(b-a));
const mix=(a,b,t)=>'#'+[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t).toString(16).padStart(2,'0')).join('');
const lum=x=>[1,3,5].map(i=>parseInt(x.slice(i,i+2),16)).reduce((r,v,i)=>r+v*[.2126,.7152,.0722][i],0);
const ink=x=>lum(x)>145?'#141821':'#FFFFFF';
function box(c,x,y,w,h,col,r=0){if(w<=0||h<=0)return;c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.fillStyle=col;c.fill()}
function outline(c,x,y,w,h,col,r=0,lw=1.5){if(w<=0||h<=0)return;c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.strokeStyle=col;c.lineWidth=lw;c.stroke()}
function line(c,x,y,X,Y,col,w=2){c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.lineWidth=w;c.strokeStyle=col;c.stroke()}
function dot(c,x,y,r,col){if(r<=0)return;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=col;c.fill()}
function alpha(c,a,f){c.save();c.globalAlpha=clamp(a);f();c.restore()}
function type(c,s,x,y,size,col=fg,weight=700,align='left',maxW=W-2*M,family=font){
 c.font=weight+' '+Math.max(12,size)+'px '+family;c.textBaseline='middle';c.textAlign=align;c.fillStyle=col;c.fillText(String(s),x,y,Math.max(1,maxW));
}
function fitLines(c,s,maxW,size,weight=650,maxLines=3){
 c.font=weight+' '+size+'px '+font;const chars=Array.from(String(s));let rows=[],r='',used=0;
 for(const ch of chars){
  if(ch==='\n'||(r&&c.measureText(r+ch).width>maxW)){rows.push(r.trim());r=ch==='\n'?'':ch;if(rows.length===maxLines)break}else r+=ch;
  used++;
 }
 if(r&&rows.length<maxLines)rows.push(r.trim());
 if(used<chars.length&&rows.length){let q=rows[rows.length-1];while(q&&c.measureText(q+'…').width>maxW)q=q.slice(0,-1);rows[rows.length-1]=q+'…'}
 return rows;
}
function wrap(c,s,x,y,maxW,size,col=fg,weight=650,maxLines=3,align='left',gap=1.24){
 const rows=fitLines(c,s,maxW,size,weight,maxLines);rows.forEach((r,i)=>type(c,r,x,y+i*size*gap,size,col,weight,align,maxW));return rows.length;
}
function radial(c,x,y,r,col,alphaValue=.55){const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,col+'00');alpha(c,alphaValue,()=>{c.fillStyle=g;c.fillRect(0,0,W,H)})}
function grit(c,y0=0,y1=H){alpha(c,.085,()=>{for(let i=0;i<850;i++){const x=((i*71.327)%1)*W,y=y0+((i*31.791)%1)*(y1-y0);box(c,x,y,1.6,1.6,i%2?'#ffffff':'#000000')}})}
function arrow(c,x,y,s,col,w=4){line(c,x,y+s*.32,x,y-s*.32,col,w);line(c,x,y-s*.32,x-s*.23,y-s*.08,col,w);line(c,x,y-s*.32,x+s*.23,y-s*.08,col,w)}
function check(c,x,y,s,col,w=4){line(c,x-s*.3,y,x-s*.06,y+s*.24,col,w);line(c,x-s*.06,y+s*.24,x+s*.36,y-s*.23,col,w)}
function shadow(c,op=.3){c.shadowColor='rgba(0,0,0,'+op+')';c.shadowBlur=35;c.shadowOffsetY=16}
function label(c,s,x,y,col=muted){type(c,s,x,y,20,col,650,'left',W-2*M,mono)}
function centerHeader(c,title,y,sz=70,col=fg){wrap(c,title,W/2,y,W-2*M,sz,col,800,2,'center',1.16)}
function split(defaults,max){let a=S.subtitle.split(/[|｜\n]/).map(x=>x.trim()).filter(Boolean).slice(0,max);return a.length>=2?a:defaults}

function prompt(){
 const c=ctx,dark=mix('#20171C',bg,.46),hot=mix('#896047',accent,.30);
 box(c,0,0,W,H,dark);radial(c,W*.2,H*.72,Math.max(W,H)*.75,hot,.55);radial(c,W*.81,H*.22,sh*.73,mix('#5C4451',secondary,.22),.55);grit(c);
 const headY=V?H*.20:H*.17;
 label(c,'VISUAL DEMO / 01',M,M,'#E4D9D7');centerHeader(c,S.title,headY,V?72:78,'#FAF7F2');
 const entered=phase(.02,.25),CW=Math.min(W-M*2,sh*1.18),CH=V?sh*.56:sh*.46,x=(W-CW)/2,y=H*(V?.47:.48)-CH*.28+(1-entered)*55;
 const paper=mix('#FCFAF7',accent,.045),darkInk='#252126',quiet='#6E6970',pad=42,bY=y+CH-58,bX=x+CW-66;
 const sent=p>=.78,len=Array.from(S.subtitle).length,typed=Array.from(S.subtitle).slice(0,Math.floor(len*lin(.12,.65))).join('');
 c.save();shadow(c,.38);box(c,x,y,CW,CH,paper,36);c.restore();
 outline(c,x,y,CW,CH,mix('#FFFFFF',accent,.24),36,2);
 // No platform branding: invented neutral application chrome.
 dot(c,x+pad,y+49,11,accent);type(c,'创作指令 / PROMPT',x+pad+25,y+49,24,darkInk,750,'left',CW-pad*2-25);
 line(c,x+pad,y+84,x+CW-pad,y+84,'#E0DDE0',1.5);
 const fSize=V?40:38,textW=CW-pad*2,rows=fitLines(c,typed,textW,fSize,600,V?6:4);
 rows.forEach((r,i)=>type(c,r,x+pad,y+127+i*fSize*1.34,fSize,darkInk,600,'left',textW));
 if(!sent&&Math.floor(p*20)%2===0){c.font='600 '+fSize+'px '+font;const r=rows[rows.length-1]||'',cx=x+pad+Math.min(textW-4,c.measureText(r).width)+4,cy=y+127+(Math.max(rows.length,1)-1)*fSize*1.34;line(c,cx,cy-fSize*.46,cx,cy+fSize*.46,'#403845',3)}
 const chipX=x+pad,chipY=bY-19;
 box(c,chipX,chipY,140,40,'#E8E4E7',20);type(c,'仅画面示意',chipX+70,chipY+20,19,quiet,650,'center',130);
 const btn=sent?'#287D5E':mix('#2B2732',accent,.13);dot(c,bX,bY,32,btn);
 const press=Math.sin(Math.PI*lin(.68,.78));c.save();c.translate(bX,bY);c.scale(1-.18*press,1-.18*press);
 if(sent)check(c,0,0,40,'#FFFFFF',4.5);else arrow(c,0,0,41,'#FFFFFF',4.5);c.restore();
 const status=sent?'演示：指令已显示 · 不调用模型':'输入中 · 画面示意，无真实请求';
 box(c,(W-Math.min(CW,680))/2,y+CH+36,Math.min(CW,680),56,'#00000055',28);
 type(c,status,W/2,y+CH+64,25,'#F0E8EB',650,'center',Math.min(CW,680)-22);
 line(c,M,H-M,W-M,H-M,'#FFFFFF40',2);line(c,M,H-M,M+(W-2*M)*p,H-M,'#D4B59B',4);
}
function fisheye(){
 const c=ctx,dark=mix('#080A0D',bg,.13),glow=mix('#283B36',accent,.12),yellow=mix('#FFE451',accent,.18);
 box(c,0,0,W,H,dark);radial(c,W*.5,H*.48,sh*.90,glow,.65);
 const sw=1000,hh=V?820:505,op=document.createElement('canvas');op.width=sw;op.height=hh;const g=op.getContext('2d');
 const board='#151A1B';box(g,0,0,sw,hh,board,30);outline(g,2,2,sw-4,hh-4,'#71867C',27,2);
 for(let i=1;i<11;i++)line(g,i*sw/11,0,i*sw/11,hh,'#212B2A',1);
 for(let i=1;i<9;i++)line(g,0,i*hh/9,sw,i*hh/9,'#212B2A',1);
 box(g,18,18,sw-36,63,'#222C2B',14);
 for(let i=0;i<3;i++)dot(g,48+i*19,49,4,i===1?yellow:'#71867C');
 type(g,'FOCUS / 重点扫描',112,49,26,'#D7E2DC',700,'left',500,mono);
 const q=phase(.05,.32);
 const titleRows=fitLines(g,S.title,sw-164,V?74:74,850,2);
 const top=V?hh*.30:hh*.32,base=V?74:74;
 titleRows.forEach((r,i)=>{
  g.font='850 '+base+'px '+font;const tw=Math.min(sw-140,g.measureText(r).width+38),y=top+i*base*1.13;
  box(g,(sw-tw)/2,y-base*.55,tw,base*1.08,'#33362A',8);
  type(g,r,sw/2,y,base,'#F5F4D7',850,'center',tw-18);
  g.save();g.beginPath();g.rect((sw-tw)/2,y-base*.55,tw*phase(.08+i*.07,.35+i*.07),base*1.08);g.clip();box(g,(sw-tw)/2,y-base*.55,tw,base*1.08,yellow,8);
  type(g,r,sw/2,y,base,'#15190F',850,'center',tw-18);g.restore();
 });
 const subY=top+(titleRows.length-1)*base*1.13+base*.96;
 alpha(g,phase(.2,.56),()=>wrap(g,S.subtitle,sw/2,subY,sw-150,V?35:32,'#C6D7CE',550,V?4:3,'center',1.35));
 const bottom=hh-46;
 line(g,60,bottom,sw-60,bottom,'#34433D',2);line(g,60,bottom,60+(sw-120)*p,bottom,yellow,3);
 type(g,'TEXT / ILLUSTRATION',62,bottom-22,17,'#79958A',650,'left',sw*.60,mono);
 type(g,String(Math.round(p*100)).padStart(2,'0')+'%',sw-63,bottom-22,18,yellow,700,'right',100,mono);
 // Strip-wise cylindrical warp: center expanded, edge vertically compressed.
 const BW=Math.min(W-2*M,sh*(V?.88:1.49)),BH=Math.min(H*.58,BW*hh/sw*1.10);
 const X=(W-BW)/2,Y=H*.50-BH/2;
 const strips=140, sz=sw/strips, target=BW/strips;
 c.save();c.shadowColor='#000000';c.shadowBlur=50;c.shadowOffsetY=20;box(c,X+7,Y+BH*.07,BW-14,BH*.86,'#090B0C',35);c.restore();
 for(let j=0;j<strips;j++){
  const norm=(j+.5)/strips*2-1,curv=1-.23*norm*norm,dx=X+j*target,dy=Y+(BH-BH*curv)/2;
  c.drawImage(op,j*sz,0,sz+.9,hh,dx,dy,target+1,BH*curv);
 }
 // Fine optical scanline texture and vignette limited to the display.
 c.save();c.beginPath();c.roundRect(X,Y+BH*.05,BW,BH*.9,35);c.clip();
 alpha(c,.12,()=>{for(let y=Y+BH*.05;y<Y+BH*.95;y+=9)line(c,X,y,X+BW,y,'#000000',2.4)});
 const scan=Y+BH*(.12+.76*lin(.05,.8)),sg=c.createLinearGradient(0,scan-22,0,scan+22);sg.addColorStop(0,yellow+'00');sg.addColorStop(.5,yellow+'65');sg.addColorStop(1,yellow+'00');c.fillStyle=sg;c.fillRect(X,scan-22,BW,44);c.restore();
 label(c,'CURVED DISPLAY / SIMULATION',M,M,'#9FB7AB');
 type(c,'SCAN  /  视觉聚焦',W-M,H-M*.63,21,'#9CB7AA',650,'right',W-2*M,mono);
}
function ruler(){
 const c=ctx,steps=split(['起点','推进','高潮','收束'],5),k=steps.length,seg=k-1,progress=lin(.02,.94),active=Math.min(seg,Math.floor(progress*seg+1e-6));
 box(c,0,0,W,H,bg);grit(c);label(c,'CHAPTER / 进度示意',M,M);
 const titleY=V?H*.165:H*.19;wrap(c,S.title,M,titleY,W-2*M,V?70:86,fg,820,2,'left',1.1);
 if(V){
  const x=M+58,y=H*.32,h=H*.51;line(c,x,y,x,y+h,border,3);line(c,x,y,x,y+h*progress,accent,5);
  for(let i=0;i<=40;i++){const yy=y+h*i/40,len=i%10===0?29:i%5===0?20:9;line(c,x-len,yy,x,yy,i/40<=progress?accent:border,2)}
  steps.forEach((s,i)=>{const yy=y+h*i/seg,on=i===active,done=i<active;
   if(on){box(c,x+42,yy-32,W-x-M-42,64,panel,12);outline(c,x+42,yy-32,W-x-M-42,64,accent,12,2)}
   dot(c,x,yy,on?17:12,on?accent:done?secondary:muted);type(c,String(i+1).padStart(2,'0'),x+65,yy,23,on?accent:muted,700,'left',80,mono);type(c,s,x+145,yy,34,fg,on?800:600,'left',W-x-M-158);
  });
  const py=y+h*progress;dot(c,x,py,9,accent);
 }else{
  const x=M+22,y=H*.54,w=W-2*M-44;
  line(c,x,y,x+w,y,border,3);line(c,x,y,x+w*progress,y,accent,5);
  for(let i=0;i<=56;i++){const xx=x+w*i/56,len=i%14===0?31:i%7===0?20:8;line(c,xx,y-len,xx,y,i/56<=progress?accent:border,2)}
  steps.forEach((s,i)=>{const xx=x+w*i/seg,on=i===active,done=i<active,align=i===0?'left':i===k-1?'right':'center';
   dot(c,xx,y,on?17:12,on?accent:done?secondary:muted);type(c,String(i+1).padStart(2,'0'),xx,y-82,25,on?accent:muted,700,align,100,mono);type(c,s,xx,y+61,36,fg,on?820:650,align,w/(k-1)*.77);
  });
  dot(c,x+w*progress,y,10,accent);
  const cw=Math.min(w,sh*.43),cx=W/2-cw/2;box(c,cx,H*.73,cw,68,panel,17);outline(c,cx,H*.73,cw,68,accent,17,2);
  type(c,steps[active],W/2,H*.73+34,34,fg,760,'center',cw-32);
 }
 line(c,M,H-M,W-M,H-M,border,2);
 type(c,'均分示意 · 非实际时码',M,H-M*.56,20,muted,600,'left',W*.60);
 type(c,'0'+(active+1)+' / 0'+k,W-M,H-M*.56,23,accent,750,'right',W*.30,mono);
}
function spotlight(){
 const c=ctx,words=split(['问题与证据','选择与表达','反馈与验证'],3),dark=mix('#0B1219',bg,.19),soft=mix(dark,accent,.18);
 box(c,0,0,W,H,dark);radial(c,W*.5,H*.50,sh*.72,soft,.85);
 label(c,'STUDIO / 视觉重点',M,M,'#ACBCCB');
 const PW=Math.min(W-2*M,sh*1.1),PH=V?sh*.76:sh*.60,X=(W-PW)/2,Y=H*.51-PH/2;
 c.save();shadow(c,.38);box(c,X,Y,PW,PH,'#101A23',24);c.restore();outline(c,X,Y,PW,PH,'#344755',24,2);
 const center=Y+PH*.51;const n=words.length;
 for(let i=0;i<n;i++){
  const yy=Y+PH*.17+i*PH*.13;type(c,String(i+1).padStart(2,'0'),X+38,yy,23,'#607583',650,'left',70,mono);
  type(c,words[i],X+108,yy,31,'#8495A2',550,'left',PW-145);line(c,X+34,yy+28,X+PW-34,yy+28,'#2A3745',1.5);
 }
 // A soft optical spotlight dims surrounding rows; focus plate grows into one readable phrase.
 const q=phase(.12,.45),focusC=mix('#A9ECFA',accent,.55),fx=X+PW/2,fy=Y+PH*.72,fw=(PW-70)*(.2+.8*q),fh=V?sh*.20:sh*.16;
 radial(c,fx,fy,Math.max(PW,PH)*.50,focusC,.14*q);
 c.save();c.shadowColor=focusC+'6A';c.shadowBlur=40*q;box(c,fx-fw/2,fy-fh/2,fw,fh,'#172B3B',16);c.restore();outline(c,fx-fw/2,fy-fh/2,fw,fh,focusC,16,3);
 alpha(c,phase(.20,.50),()=>{const lines=fitLines(c,S.title,fw-48,V?57:61,790,2);lines.forEach((r,i)=>type(c,r,fx,fy+(i-(lines.length-1)/2)*68,V?57:61,'#F2FAFF',790,'center',fw-48))});
 const rad=Math.min(PW,PH)*(.15+.15*q);
 alpha(c,.22*q,()=>{outline(c,fx-rad,fy-rad,rad*2,rad*2,focusC,rad,1.5);outline(c,fx-rad*1.16,fy-rad*1.16,rad*2.32,rad*2.32,focusC,rad*1.16,1)});
 // A stable eyebrow communicates this is an illustrative focus graphic instead of real UI.
 type(c,'一个重点 / ONE FOCUS',W/2,Y+PH+53,23,'#92AFBD',650,'center',PW);
}
function cascade(){
 const c=ctx,steps=split(['理解','素材','剪辑','验收'],4),n=steps.length;
 box(c,0,0,W,H,bg);radial(c,W*.7,H*.64,sh*.72,mix(bg,secondary,.48),.26);grit(c);label(c,'WORKFLOW / 步骤递进',M,M);
 wrap(c,S.title,M,V?H*.18:H*.22,V?W-2*M:W*.84,V?68:84,fg,820,2,'left',1.12);
 const stage=lin(.1,.88)*(n-1),active=Math.min(n-1,Math.floor(stage+.001));
 const gap=24,CW=V?W*.70:Math.min(sh*.52,(W-2*M-(n-1)*gap)/n),CH=V?sh*.115:sh*.19,X=V?M+40:(W-(n*CW+(n-1)*gap))/2,Y=V?H*.36:H*.45;
 for(let i=0;i<n;i++){
  const reveal=phase(.025+i*.1,.23+i*.1),dx=V?i*22:i*(CW+gap),dy=V?i*CH*1.38:(i%2)*55;
  const isActive=i===active,done=i<active,scale=1+(isActive?.05*Math.sin(Math.PI*clamp(stage-i)):0),cx=X+dx+CW*.5,cy=Y+dy+CH*.5+(1-reveal)*80;
  c.save();c.translate(cx,cy);c.scale(scale,scale);c.globalAlpha=reveal;
  // Offset shadow panels are graphic depth, not dashboard screenshots.
  for(let k=3;k>=1;k--)box(c,-CW/2+k*7,-CH/2+k*9,CW,CH,mix(panel,border,.15*k),18);
  c.save();shadow(c,isActive?.23:.10);box(c,-CW/2,-CH/2,CW,CH,isActive?accent:panel,18);c.restore();outline(c,-CW/2,-CH/2,CW,CH,isActive?ink(accent):border,18,isActive?2.5:1.5);
  const mainInk=isActive?ink(accent):fg,minor=isActive?ink(accent):muted;
  type(c,String(i+1).padStart(2,'0'),-CW/2+28,-CH*.18,26,minor,700,'left',CW*.24,mono);
  type(c,steps[i],-CW/2+28,CH*.21,V?40:44,mainInk,isActive?850:690,'left',CW-68);
  if(done)check(c,CW/2-35,-CH*.20,25,secondary,3);
  else if(isActive)dot(c,CW/2-35,-CH*.20,7,mainInk);
  c.restore();
 }
 const x=M,y=H-M*.95,w=W-2*M;box(c,x,y,w,7,border,3);box(c,x,y,w*p,7,accent,3);
 type(c,'当前步骤  '+String(active+1).padStart(2,'0')+' / '+String(n).padStart(2,'0'),M,y-29,23,fg,650,'left',w,mono);
}
function worldGlyph(c,labelText,sz,col){
 const t=String(labelText),u=sz*.25,w=sz*.56,h=sz*.43,x=-w/2,y=-h/2,lw=Math.max(2,sz*.018);
 if(/脚本|文案|内容|提示|需求|script|prompt/i.test(t)){
   outline(c,x,y,w,h,col,sz*.025,lw);for(let j=0;j<3;j++)line(c,x+w*.14,y+h*(.25+j*.24),x+w*(j===2?.62:.86),y+h*(.25+j*.24),col,lw);
 }else if(/实拍|照片|素材|图像|拍摄|photo|asset|image/i.test(t)){
   outline(c,x,y,w,h,col,sz*.025,lw);dot(c,x+w*.76,y+h*.23,sz*.035,col);
   line(c,x+w*.08,y+h*.80,x+w*.37,y+h*.38,col,lw);line(c,x+w*.37,y+h*.38,x+w*.61,y+h*.73,col,lw);line(c,x+w*.61,y+h*.73,x+w*.90,y+h*.52,col,lw);
 }else if(/录屏|预览|审片|界面|screen|review|preview/i.test(t)){
   outline(c,x,y,w,h,col,sz*.025,lw);c.beginPath();c.moveTo(-u*.30,-u*.60);c.lineTo(u*.48,0);c.lineTo(-u*.30,u*.60);c.closePath();c.fillStyle=col;c.fill();
 }else if(/分镜|工程|工作台|剪辑|成片|时间线|timeline|edit/i.test(t)){
   for(let j=0;j<3;j++){line(c,x,y+h*(.15+j*.33),x+w,y+h*(.15+j*.33),col,lw);box(c,x+w*.14+j*w*.13,y+h*(.15+j*.33)-sz*.027,w*(.34-j*.05),sz*.054,col,sz*.008)}
 }else{
   dot(c,0,0,sz*.075,col);outline(c,-u*.55,-u*.55,u*1.1,u*1.1,col,u*.55,lw);
 }
}
function continuousWorld(){
 const c=ctx,steps=split(['理解内容','选择素材','编排分镜','实时审片'],5),n=steps.length;
 // One persistent world-space path. A piecewise smooth camera moves without resetting background or swapping slides.
 const travel=p*(n-1),i=Math.min(n-2,Math.floor(travel)),q=clamp(travel-i),move=smooth(q),unit=V?W*.72:W*.63;
 const camera=(i+move)*unit,center=W*.5,baseY=H*.49;
 const dark=mix(bg,'#08090B',.52),grid=mix(dark,muted,.15),path=mix(dark,secondary,.5);
 box(c,0,0,W,H,dark);
 const spacing=sh*.062,back=camera*.28;
 for(let x=-((back%spacing)+spacing);x<W+spacing;x+=spacing)line(c,x,0,x,H,grid,1.5);
 for(let y=0;y<H+spacing;y+=spacing)line(c,0,y,W,y,grid,1.5);
 c.save();c.beginPath();c.rect(0,H*.23,W,H*.50);c.clip();
 // Shared baseline and moving entity are never destroyed between stages.
 line(c,center-camera-unit*.5,baseY,center-camera+unit*(n-.5),baseY,path,4);
 for(let k=0;k<n;k++){
   const x=center+k*unit-camera,dist=Math.abs(k-(i+move)),focus=clamp(1-dist),size=sh*(.14+.11*focus),y=baseY;
   if(x<-unit||x>W+unit)continue;
   c.save();c.translate(x,y);c.globalAlpha=.24+.76*focus;
   outline(c,-size/2,-size/2,size,size,k%2?secondary:accent,size*.5,2+focus*3);
   outline(c,-size*.66,-size*.66,size*1.32,size*1.32,path,size*.66,1.6);
   for(let a=0;a<4;a++){const th=a*Math.PI/2+(k%2?Math.PI/4:0);line(c,Math.cos(th)*size*.54,Math.sin(th)*size*.54,Math.cos(th)*size*.66,Math.sin(th)*size*.66,accent,2)}
   worldGlyph(c,steps[k],size,fg);
   type(c,String(k+1).padStart(2,'0'),0,-size*.83,sh*.028,muted,700,'center',size*.72,mono);
   type(c,steps[k],0,size*.96,sh*(.036+.046*focus),fg,focus>.6?800:550,'center',Math.min(unit*.82,W*.83));
   c.restore();
 }
 c.restore();
 label(c,'MAKUR / CONTINUOUS MOTION',M,M,muted);
 wrap(c,S.title,M,H*.17,W-2*M,V?67:83,fg,820,2,'left',1.11);
 const x0=M,x1=W-M,y=H*.84;line(c,x0,y,x1,y,path,3);
 for(let k=0;k<n;k++){
   const x=x0+(x1-x0)*k/(n-1),active=k<=i+move;
   dot(c,x,y,active?7:5,active?accent:muted);
 }
 const px=x0+(x1-x0)*(i+move)/(n-1);dot(c,px,y,12,accent);outline(c,px-18,y-18,36,36,fg,18,1.4);
 type(c,'连续场景示意',M,H*.925,sh*.028,muted,600,'left',W*.50);
 type(c,String(Math.min(n,Math.round(i+move)+1)).padStart(2,'0')+' / '+String(n).padStart(2,'0'),W-M,H*.925,sh*.03,fg,700,'right',W*.30,mono);
}
function halftoneChapter(){
 const c=ctx,ground='#0B0C0E',gold=mix('#E9A23C',accent,.3),warm=mix('#F7D9A0',accent,.16);
 box(c,0,0,W,H,ground);
 const step=sh*.019; const band1=H*(.32+.075*Math.sin(p*2.8)),band2=H*(.73-.055*Math.cos(p*3.1));
 for(let y=0;y<H;y+=step)for(let x=0;x<W;x+=step){
  const u=x/W,v=y/H;
  const a=Math.exp(-Math.pow((y-band1-Math.sin(u*7.2+p*3)*H*.09)/(H*.115),2));
  const b=Math.exp(-Math.pow((y-band2-Math.sin(u*6-p*3.7)*H*.08)/(H*.101),2));
  const f=clamp((a+b)*(.65+.35*Math.sin(u*6+v*4+p*4.2)))*(1-.78*Math.exp(-Math.pow((v-.50)/.17,2)));
  const r=step*(.08+.36*f);dot(c,x,y,r,mix('#181416',gold,f));
 }
 const k=phase(.03,.30),q=phase(.18,.52); 
 alpha(c,k,()=>type(c,S.subtitle,W/2,H*.415+(1-k)*25,sh*.045,warm,650,'center',W*.76,'Georgia, serif'));
 alpha(c,q,()=>wrap(c,S.title,W/2,H*.51+(1-q)*40,W*.83,V?83:100,'#FFF8E9',850,2,'center',1.09));
}
function reviewGrid(){
 const c=ctx,n=12,exclude=Array.from(new Set(S.subtitle.split(/[|,，\s]+/).map(Number).filter(v=>Number.isInteger(v)&&v>=1&&v<=12)));
 const src=document.getElementById('contact-sheet'),real=!!(src&&src.complete&&src.naturalWidth&&src.naturalHeight);
 const paper=mix('#F7F2E5',bg,.18),dark='#252621',soft='#C6C0B2',red='#D74141',green='#36694C';box(c,0,0,W,H,paper);
 for(let x=0;x<W;x+=sh*.075)line(c,x,0,x,H,'#D8D2C4',1);
 for(let y=0;y<H;y+=sh*.075)line(c,0,y,W,y,'#D8D2C4',1);
 const gridW=Math.min(W*.83,sh*1.32),gap=sh*.019,cw=(gridW-gap*3)/4,ch=Math.min(cw*.89,H*.16),gridH=ch*3+gap*2;
 const X=(W-gridW)/2,Y=H*.48-gridH/2+sh*.04,head=Y-sh*.11;
 type(c,S.title,W/2,head,V?58:65,dark,850,'center',W*.88);
 const hits=exclude.filter((_,i)=>p>=.43+.35*i/Math.max(1,exclude.length-1));
 const colors=['#8D9B85','#C8B38F','#6A848D','#AB8D78','#637B6F','#C8B7A2','#798C8D','#9EAB87','#A99575','#657B84','#B5A59A','#979A83'];
 for(let i=0;i<n;i++){
  const reveal=phase(.02+i*.018,.18+i*.018);if(reveal<=0)continue;
  const x=X+(i%4)*(cw+gap),y=Y+Math.floor(i/4)*(ch+gap)+(1-reveal)*sh*.035,cross=hits.includes(i+1);
  c.save();c.globalAlpha=reveal;c.beginPath();c.roundRect(x,y,cw,ch,sh*.008);c.clip();
  if(real){const sw=src.naturalWidth/4,hh=src.naturalHeight/3;c.drawImage(src,(i%4)*sw,Math.floor(i/4)*hh,sw,hh,x,y,cw,ch);}
  else{box(c,x,y,cw,ch,colors[i]);box(c,x,y+ch*.62,cw,ch*.38,mix(colors[i],'#232B2F',.45));dot(c,x+cw*.67,y+ch*.32,cw*.09,'#F3E7D3');line(c,x+cw*.1,y+ch*.7,x+cw*.65,y+ch*.3,'#EBE1CE',3);type(c,String(i+1).padStart(2,'0'),x+cw*.08,y+ch*.83,sh*.025,'#FFFFFF',600);}
  if(cross)box(c,x,y,cw,ch,'#6A1A1A44');c.restore();
  outline(c,x,y,cw,ch,cross?red:'#FDFBF5',sh*.008,cross?6:3);
  if(cross){dot(c,x+cw-sh*.027,y+sh*.027,sh*.025,red);line(c,x+cw-sh*.038,y+sh*.016,x+cw-sh*.016,y+sh*.038,'#FFFFFF',3);line(c,x+cw-sh*.016,y+sh*.016,x+cw-sh*.038,y+sh*.038,'#FFFFFF',3);}
 }
 const fy=Y+gridH+sh*.067;
 type(c,'保留 '+String(n-hits.length)+'   /   排除 '+String(hits.length),W/2,fy,sh*.036,green,760,'center',W*.78);
 type(c,real?'用户提供联系表 · 人工选定序号':'布局示意 · 请导入真实联系表',W/2,fy+sh*.06,sh*.026,dark,550,'center',W*.86);
}
const renderers={od_vibe_halftone_chapter:halftoneChapter,od_vibe_review_grid:reviewGrid,od_vibe_continuous_world:continuousWorld,od_vibe_prompt_composer:prompt,od_vibe_fisheye_keywords:fisheye,od_vibe_chapter_ruler:ruler,od_vibe_focus_spotlight:spotlight,od_vibe_cascade_steps:cascade};
window.__vectrailSeek=function(sec){p=clamp((Number.isFinite(sec)?sec:0)/S.duration);ctx.setTransform(S.width/W,0,0,S.height/H,0,0);ctx.clearRect(0,0,W,H);renderers[S.id]()};
window.__vectrailSeek(0);const contact=document.getElementById('contact-sheet');if(contact&&!contact.complete)contact.addEventListener('load',()=>window.__vectrailSeek(p*S.duration),{once:true});
`;

export const vibeOriginalMotionPresets: ODProductPreset[] = defs.map(([id,titleZh,titleEn,descriptionZh,descriptionEn])=>({id,titleZh,titleEn,descriptionZh,descriptionEn,build:spec=>makeHTML(id,spec)}));




