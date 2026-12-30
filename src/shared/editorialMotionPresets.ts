import type { ODProductPreset, ODProductSpec } from './openDesignProductMotion';

/**
 * Original editorial motion presets informed by the observed visual techniques
 * in Vikki's AI editing tutorial. No source footage, logos, or audio is bundled.
 * A supplied image is an optional, verified local project still, not generated footage.
 */
const defs = [
  ['od_editorial_chapter_grain','霓彩颗粒 · 章节卡','Grain gradient chapter','超大标题、颗粒彩云与章节编号','Large title, grain gradient and section index'],
  ['od_editorial_triptych','三屏蒙太奇 · 开场','Triptych hook','三列场景构图、横跨大标题；可用一张素材图','Three scene panels and a spanning title; optional still'],
  ['od_editorial_cover_wall','封面叠片 · 作品展示','Cover collage','错落卡片、数字和封面拼贴','Staggered editorial cover montage'],
  ['od_editorial_type_frame','双语排版 · 线框标题','Framed typography','细线描边、英文字距与双层标题','Editorial rules, spaced subheading and title'],
  ['od_editorial_torn_reveal','纸面撕开 · 画面揭幕','Torn paper reveal','不规则纸边动态打开并揭示素材图','Jagged paper reveal with optional still'],
  ['od_editorial_metric_wall','深色仪表 · 技术动效','Dark metric console','中央重点标题、折线、任务清单和数据卡','Headline with traces, checklist and metric cards'],
  ['od_editorial_case_grid','案例矩阵 · 快闪展墙','Case grid montage','多格案例卡片按节奏出现，横竖屏适配','Staggered cases in responsive grid'],
  ['od_editorial_folder_index','工程目录 · 阶段清单','Project folder index','副标题以 | 分隔至多八个文件夹或阶段；逐个揭示','Subtitle: up to eight folders or steps separated by |'],
  ['od_editorial_accordion','对照折页 · 多角色','Accordion comparison','副标题以 | 分隔三组名称；轮流展开重点面板','Subtitle: three labels separated by |; expanding focus panel'],
  ['od_editorial_review_pins','审片时间线 · 标注针','Review timeline pins','副标题输入 12:构图|48:字幕 等百分比与说明；缺省只展示例','Subtitle: 12:layout|48:captions etc. Percent positions; labeled sample if omitted'],
] as const;

export const editorialImagePresetIds = ['od_editorial_triptych','od_editorial_cover_wall','od_editorial_torn_reveal','od_editorial_case_grid'] as const;
const hex = (s: string|undefined, fallback: string) => /^#[\da-f]{6}$/i.test(s ?? '') ? s! : fallback;
const num = (x:number, fallback:number, min:number, max:number) => Number.isFinite(x) ? Math.min(max,Math.max(min,x)) : fallback;
const safeJson = (v:unknown) => JSON.stringify(v).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');

function makeHTML(id:string, s:ODProductSpec) {
  const input = {id,width:Math.round(num(s.width,1920,16,8192)),height:Math.round(num(s.height,1080,16,8192)),
    duration:num(s.duration,5,.1,360),title:String(s.title??'').slice(0,120),subtitle:String(s.subtitle??'').slice(0,160),
    palette:{bg:hex(s.themeTokens?.background,'#171A20'),panel:hex(s.themeTokens?.surface,'#252932'),fg:hex(s.themeTokens?.text,'#F5EFE4'),muted:hex(s.themeTokens?.muted,'#B3B8C1'),accent:hex(s.accentColor,'#FF853B'),secondary:hex(s.themeTokens?.accentSecondary,'#49D4E8'),border:hex(s.themeTokens?.border,'#414754')}};
  const image = (editorialImagePresetIds as readonly string[]).includes(id) && typeof s.imageDataUrl==='string' && s.imageDataUrl.length<=8*1024*1024 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(s.imageDataUrl) ? s.imageDataUrl : '';
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}canvas{display:block;width:100%;height:100%}img{display:none}</style></head><body><canvas id="stage"></canvas>'+(image?'<img id="photo" alt="" src="'+image+'">':'')+'<script>(function(){const S='+safeJson(input)+';\n'+RUNTIME+'\n})();</script></body></html>';
}

const RUNTIME=String.raw`
const cv=document.getElementById('stage'), c=cv.getContext('2d'), image=document.getElementById('photo');
cv.width=S.width;cv.height=S.height;
const W=1000,H=1000*S.height/S.width,sh=Math.min(W,H),M=sh*.065,V=H>W;
const {bg,panel,fg,muted,accent,secondary,border}=S.palette;
let p=0;
const clamp=x=>Math.max(0,Math.min(1,x)),ease=x=>1-Math.pow(1-clamp(x),3),enter=(a,b)=>ease((p-a)/(b-a));
function rect(x,y,w,h,col,r=0){if(w<=0||h<=0)return;c.fillStyle=col;c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.fill()}
function stroke(x,y,w,h,col,r=0){if(w<=0||h<=0)return;c.strokeStyle=col;c.lineWidth=sh*.003;c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.stroke()}
function line(x,y,X,Y,col,w=sh*.003){c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.strokeStyle=col;c.lineWidth=w;c.stroke()}
function dot(x,y,r,col){if(r<=0)return;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=col;c.fill()}
function a(op,fn){c.save();c.globalAlpha=clamp(op);fn();c.restore()}
function text(t,x,y,s,col=fg,weight=700,align='left',w=W-2*M){c.font=weight+' '+Math.max(8,s)+'px "Microsoft YaHei","Segoe UI",Arial,sans-serif';c.textBaseline='middle';c.textAlign=align;c.fillStyle=col;c.fillText(String(t),x,y,Math.max(1,w))}
function radial(x,y,r,col){const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,col+'00');c.fillStyle=g;c.fillRect(0,0,W,H)}
function grain(){for(let i=0;i<1800;i++){const x=((i*71.327)%1)*W,y=((i*31.791)%1)*H;a(.08+(i%3)*.035,()=>rect(x,y,sh*.002,sh*.002,i%2?'#ffffff':'#000000'))}}
function photo(x,y,w,h,r=0){if(!image||!image.complete||!image.naturalWidth)return false;const z=Math.max(w/image.naturalWidth,h/image.naturalHeight);c.save();c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.clip();c.drawImage(image,x+(w-image.naturalWidth*z)/2,y+(h-image.naturalHeight*z)/2,image.naturalWidth*z,image.naturalHeight*z);c.restore();return true}
function backdrop(x,y,w,h,i){rect(x,y,w,h,i%2?secondary:panel);a(.65,()=>dot(x+w*.74,y+h*.28,Math.min(w,h)*.18,i%2?accent:secondary));for(let j=0;j<5;j++)a(.25,()=>line(x+w*.05,y+h*.69+j*h*.047,x+w*.93,y+h*.52+j*h*.047,fg));rect(x+w*.12,y+h*.14,w*.24,h*.04,fg,2)}
function caseArt(x,y,w,h,i,q=1){
 c.save();c.translate(x,y);c.beginPath();c.rect(0,0,w,h);c.clip();const u=Math.min(w,h);
 if(i===0){rect(0,0,w,h,'#F6ECD8');for(let j=0;j<2;j++){rect(w*(.08+j*.46),h*.12,w*.38,h*.76,j?'#EE7546':'#B83028',u*.065);dot(w*(.27+j*.46),h*.42,u*.13,'#F3BC68');rect(w*(.15+j*.46),h*.56,w*.22,u*.035,'#FFDFA4');text(j?'PLUS':'BASIC',w*(.27+j*.46),h*.75,u*.075,'#FFFFFF',850,'center',w*.3)}}
 else if(i===1){rect(0,0,w,h,'#122A43');rect(0,h*.61,w,h*.39,'#37666D');for(let j=0;j<7;j++){c.beginPath();c.moveTo(w*(j*.15-.15),h*.64);c.lineTo(w*(j*.15+.04),h*(.16+(j%3)*.13));c.lineTo(w*(j*.15+.28),h*.64);c.fillStyle=['#C5D0C9','#607C8A','#365363'][j%3];c.fill()}a(.6,()=>dot(w*.78,h*.18,u*.10,'#FAD4A2'))}
 else if(i===2){rect(0,0,w,h,'#10151A');for(let j=0;j<3;j++)a(.27+j*.14,()=>text('LIGHT',w*.5+(j-1)*u*.035*(1-q),h*.50,u*.25,j===2?'#F2F6F5':'#7DA6D4',850,'center',w*.85));line(w*.18,h*.68,w*(.18+.64*q),h*.68,'#C8D6E6',u*.014)}
 else if(i===3){rect(0,0,w,h,'#0B1727');const r=u*.34;dot(w*.5,h*.5,r,'#244E75');c.save();c.beginPath();c.arc(w*.5,h*.5,r,0,Math.PI*2);c.clip();for(let j=-2;j<=2;j++){stroke(w*.5-r*(1-Math.abs(j)*.15),h*.5-r,r*2*(1-Math.abs(j)*.15),r*2,'#79B4CF',r*.8);line(w*.5-r,h*.5+j*r*.32,w*.5+r,h*.5+j*r*.32,'#79B4CF',u*.004)}for(let j=0;j<6;j++)dot(w*.5+Math.cos(j*2.5+p)*r*.68,h*.5+Math.sin(j*2.5)*r*.64,r*.3,'#4D865F');c.restore();stroke(w*.5-r,h*.5-r,2*r,2*r,'#B9D8EC',r);line(w*.25,h*.65,w*(.25+.5*q),h*.33,'#FDF4D4',u*.012)}
 else if(i===4){rect(0,0,w,h,'#F2EBD9');text('FIELD',w*.08,h*.23,u*.17,'#253C38',850,'left',w*.84);for(let j=0;j<6;j++)rect(w*.08,h*(.38+j*.075),w*(.72-j*.072)*q,u*.022,'#536C68');rect(w*.76,h*.2,w*.14,h*.58,'#B35139')}
 else if(i===5){rect(0,0,w,h,'#1B242B');for(let j=0;j<4;j++)line(w*.08,h*(.23+j*.2),w*.93,h*(.23+j*.2),'#2D414A',u*.003);const vals=[.72,.64,.74,.43,.51,.35,.14];for(let j=0;j<vals.length-1;j++)line(w*(.1+j*.13),h*vals[j],w*(.23+j*.13),h*vals[j+1],accent,u*.014);dot(w*.88,h*.14,u*.026,accent)}
 else if(i===6){rect(0,0,w,h,'#E8EFF0');rect(w*.08,h*.12,w*.84,h*.76,'#FFFFFF',u*.04);rect(w*.08,h*.12,w*.84,h*.12,'#34546A',u*.04);rect(w*.14,h*.30,w*.24,h*.49,'#D9E6E7');for(let j=0;j<3;j++)rect(w*.43,h*(.32+j*.16),w*.38*q,h*.10,j%2?'#A1BEBB':'#4D8392',u*.012)}
 else{rect(0,0,w,h,'#292135');text('TYPE / 08',w*.09,h*.22,u*.12,'#F6D6C9',750,'left',w*.82);for(let j=0;j<4;j++)rect(w*.10,h*(.4+j*.13),w*(.75-j*.13),u*.034,j%2?'#C1A4DA':'#F19A6B')}
 c.restore()
}
const sub=(fallback)=>S.subtitle.trim()||fallback;
function chapter(){rect(0,0,W,H,bg);radial(W*(.25+.12*p),H*.52,sh*.88,accent);radial(W*(.81-.12*p),H*.17,sh*.78,secondary);radial(W*.68,H*.92,sh*.63,accent);grain();
 a(.85,()=>text('CHAPTER / MOTION',M,M*1.25,sh*.042,fg,800));line(M,H*.19,M+(W-2*M)*enter(.04,.45),H*.19,fg,sh*.002);
 a(enter(.02,.35),()=>{text(S.title,W/2,H*.47+(1-enter(.02,.35))*sh*.045,sh*.23,fg,850,'center',W-2*M);text(sub('IDEA / VISUAL / ACTION'),W/2,H*.68,sh*.042,fg,600,'center',W-2*M)});rect(M,H-M,(W-2*M)*p,sh*.007,fg)}
function triptych(){const cols=V?1:3,rows=V?3:1,g=sh*.018,w=(W-g*(cols-1))/cols,h=(H-g*(rows-1))/rows;
 for(let i=0;i<3;i++){const q=enter(i*.075,.35+i*.075),x=i%cols*(w+g),y=Math.floor(i/cols)*(h+g);c.save();c.beginPath();c.rect(x,y,w*q,h);c.clip();backdrop(x,y,w,h,i);if(i===1&&photo(x,y,w,h)){}else{a(.54,()=>rect(x,y,w,h,bg));text(['01 / CONCEPT','02 / SUBJECT','03 / RESULT'][i],x+w*.07,y+h*.14,sh*.026,fg,750,'left',w*.86)}c.restore()}
 a(enter(.20,.50),()=>{rect(0,H*.38,W,H*.22,bg+'D0');text(S.title,W/2,H*.49,sh*.16,fg,850,'center',W-2*M);text(sub('THREE POINTS / ONE STORY'),W/2,H*.76,sh*.034,fg,700,'center',W-2*M)})}
function collage(){const positions=V?[[.08,.19,.74,.24],[.29,.31,.64,.24],[.06,.48,.76,.24],[.29,.62,.64,.21]]:[[.05,.25,.38,.39],[.32,.19,.38,.40],[.63,.27,.32,.38],[.24,.51,.47,.35]];
 text('SELECTED / CASES',M,M,sh*.045,fg,800);for(let i=0;i<positions.length;i++){const [X,Y,A,B]=positions[i],q=enter(.03+i*.08,.34+i*.08),w=W*A,h=H*B;c.save();c.translate(W*(X+A/2),H*(Y+B/2)+(1-q)*sh*.12);c.rotate((i%2?1:-1)*.055*q);a(q,()=>{rect(-w/2+7,-h/2+9,w,h,'#00000060',sh*.016);rect(-w/2,-h/2,w,h,panel,sh*.016);if(!(i===2&&photo(-w*.48,-h*.46,w*.96,h*.84,sh*.014)))caseArt(-w*.48,-h*.46,w*.96,h*.68,i,q);text(['DESIGN','PROCESS','EXAMPLE','RESULT'][i],-w*.42,h*.31,sh*.035,fg,800,'left',w*.84);rect(-w*.43,h*.40,w*.64*q,sh*.006,accent)});c.restore()}
 a(enter(.32,.61),()=>{rect(M,H-M-sh*.07,W-2*M,sh*.11,bg+'E5',sh*.012);text(S.title,M+sh*.02,H-M-sh*.02,sh*.063,fg,800,'left',W-2*M-sh*.04)})}
function typography(){const y=V?H*.34:H*.38,w=W*.82,x=(W-w)/2;a(.16,()=>text(S.title,W/2,H*.24,sh*.18,muted,850,'center',W-2*M));
 const q=enter(.04,.39);line(x,y,x+w*q,y,accent,sh*.003);line(x,y+sh*.26,x+w*q,y+sh*.26,secondary,sh*.003);
 a(enter(.15,.42),()=>{text(S.title,W/2,y+sh*.085,sh*.115,fg,850,'center',w);text(sub('T Y P O G R A P H Y'),W/2,y+sh*.205,sh*.037,muted,500,'center',w)});
 const h=sh*.11;line(x,H*.77,x+w*.30*q,H*.77,accent);line(x,H*.77,x,H*.77+h*q,accent);line(x+w,H*.77+h,x+w-w*.3*q,H*.77+h,accent)}
function tearPath(r){const cx=W*.5,cy=H*.46,rx=W*.42*r,ry=H*(V?.29:.34)*r;c.beginPath();for(let i=0;i<42;i++){const t=i/42*Math.PI*2,j=.86+((i*61)%13)/50,px=cx+Math.cos(t)*rx*j,py=cy+Math.sin(t)*ry*j;i?c.lineTo(px,py):c.moveTo(px,py)}c.closePath()}
function tear(){rect(0,0,W,H,accent);const q=Math.max(.04,enter(.03,.47));c.save();c.shadowColor='#00000066';c.shadowBlur=sh*.025;c.shadowOffsetY=sh*.018;tearPath(q);c.fillStyle='#F9F5EA';c.fill();c.restore();
 c.save();tearPath(q);c.clip();for(let i=0;i<14;i++){const t=i/14*Math.PI*2,xx=W*.5+Math.cos(t)*W*.38*q,yy=H*.46+Math.sin(t)*H*.31*q;c.beginPath();c.moveTo(xx,yy);c.lineTo(xx+Math.cos(t+.4)*sh*.035*q,yy+Math.sin(t+.4)*sh*.035*q);c.lineTo(xx-Math.cos(t)*sh*.032*q,yy-Math.sin(t)*sh*.032*q);c.closePath();c.fillStyle=i%2?'#DAD3C4':'#FFFFFF';c.fill()}c.restore();c.save();tearPath(q*.91);c.clip();if(!photo(0,0,W,H)){backdrop(0,0,W,H,2);text('YOUR IMAGE',W/2,H*.45,sh*.078,fg,800,'center',W*.75)}c.restore();
 a(enter(.43,.78),()=>{rect(M,H*.79,W-2*M,sh*.13,bg,sh*.01);text(S.title,W/2,H*.79+sh*.065,sh*.07,fg,800,'center',W-3*M)})}
function miniChart(x,y,w,h,q,i){rect(x,y,w,h,panel,sh*.012);stroke(x,y,w,h,border,sh*.012);const labels=['BUILD','TASKS','REVIEW','OUTPUT','CHECK','TIMING'];text(labels[i%6],x+w*.09,y+h*.18,sh*.029,muted,700,'left',w*.82);if(i%3===0){for(let j=0;j<4;j++){dot(x+w*.11,y+h*(.43+j*.12),sh*.007,accent);rect(x+w*.20,y+h*(.42+j*.12),w*(.57-j*.08)*q,sh*.005,muted)}}else if(i%3===1){text(String(Math.round((100+i*28)*q)),x+w*.08,y+h*.46,sh*.060,fg,800,'left',w*.84);for(let j=0;j<4;j++)rect(x+w*(.12+j*.2),y+h*.88-h*.12*(j+1)*q,w*.1,h*.12*(j+1)*q,accent)}else{for(let j=0;j<5;j++){const f=Math.min(1,q*5-j);if(f>0){const x1=x+w*(.1+j*.16),y1=y+h*(.83-j*.065+(j%2)*.08),x2=x+w*(.1+(j+1)*.16),y2=y+h*(.83-(j+1)*.065+((j+1)%2)*.08);line(x1,y1,x1+(x2-x1)*f,y1+(y2-y1)*f,accent,sh*.006)}}}}
function consoleWall(){const cols=V?2:3,g=sh*.027,w=(W-2*M-g*(cols-1))/cols,h=V?H*.15:H*.27;const y=H*.17;
 for(let i=0;i<6;i++){let j=Math.floor(i/cols),x=M+(i%cols)*(w+g),Y=y+j*(h+g)+(V&&j>=1?H*.15:!V&&j===1?H*.20:0);a(enter(.02+i*.04,.38+i*.04),()=>miniChart(x,Y,w,h,enter(.1+i*.05,.72+i*.025),i))}
 const Y=V?H*.38:H*.50,q=enter(.12,.49);a(q,()=>{rect(M,Y-sh*.07,(W-2*M)*q,sh*.14,accent,sh*.008);text(S.title,W/2,Y,sh*.10,bg,850,'center',W-3*M)});text(sub('PROCESS / PERFORMANCE / OUTPUT'),W/2,H-M*.7,sh*.029,muted,700,'center',W-2*M)}
function grid(){const cols=V?2:4,rows=V?4:2,g=sh*.015,w=(W-2*M-(cols-1)*g)/cols,h=(H*.70-(rows-1)*g)/rows,Y=H*.20;
 text(S.title,M,M,sh*.09,fg,850,'left',W-2*M);
 for(let i=0;i<8;i++){const q=enter(.03+i*.065,.25+i*.065),x=M+(i%cols)*(w+g),y=Y+Math.floor(i/cols)*(h+g);a(q,()=>{rect(x,y,w,h,panel,sh*.012);c.save();c.beginPath();c.roundRect(x,y,w,h*.77,sh*.012);c.clip();if(!(i===2&&photo(x,y,w,h*.77)))caseArt(x,y,w,h*.77,i,q);c.restore();text(['INTRO','TYPE','PHOTO','GRAPH','LAYOUT','MOTION','DETAIL','END'][i],x+w*.06,y+h*.87,sh*.027,fg,750,'left',w*.88);if(Math.floor(p*8)===i)stroke(x,y,w,h,accent,sh*.012)})}
 text(sub('SELECTED VISUAL TECHNIQUES'),M,H-M*.52,sh*.023,muted,600,'left',W-2*M)}
function folderIndex(){const items=S.subtitle.split('|').map(x=>x.trim()).filter(Boolean).slice(0,8);const labels=items.length>1?items:['脚本','原始素材','参考资料','视觉资产','剪辑工程','预览审片','最终成片'];
 const x=V?M:W*.45,y=V?H*.28:H*.16,w=W-x-M,row=Math.min(H*.72/labels.length,sh*.112);
 text('PROJECT / INDEX',M,M,sh*.032,muted,700);text(S.title,M,V?H*.15:H*.32,sh*.105,fg,800,'left',V?W-2*M:W*.37);text(String(labels.length).padStart(2,'0'),M,V?H*.22:H*.57,sh*.16,accent,700,'left',V?W*.34:W*.38);
 labels.forEach((label,i)=>{const q=enter(.04+i*.045,.32+i*.045),yy=y+i*row;a(q,()=>{rect(x,yy+row*.15,w*q,row*.78,panel,sh*.006);rect(x+sh*.018,yy+row*.38,sh*.046,sh*.032,accent,sh*.004);rect(x+sh*.018,yy+row*.34,sh*.025,sh*.012,accent,sh*.002);text(String(i+1).padStart(2,'0'),x+sh*.080,yy+row*.55,sh*.031,muted,650);text(label,x+sh*.145,yy+row*.55,sh*.046,fg,750,'left',w-sh*.17);line(x,yy+row,x+w*q,yy+row,border)})});}
function accordion(){const parts=S.subtitle.split('|').map(x=>x.trim()).filter(Boolean).slice(0,3);const labels=parts.length===3?parts:['概念','示例','结果'];const f=Math.min(2.999,p*3),old=Math.max(0,Math.floor(f)-1),active=Math.floor(f),blend=ease((f-active)*3);const weights=[.15,.15,.15];weights[active]+=.55*blend;weights[old]+=.55*(1-blend);let off=V?H*.20:M;const total=V?H*.68:W-2*M,g=sh*.012;
 text(S.title,M,V?H*.10:M,sh*.10,fg,800,'left',W-2*M); for(let i=0;i<3;i++){const length=(total-2*g)*weights[i],x=V?M:off,y=V?off:H*.19,w=V?W-2*M:length,h=V?length:H*.69;rect(x,y,w,h,i===active?accent:panel,sh*.009);c.save();c.beginPath();c.rect(x,y,w,h);c.clip();const ink=i===active?bg:fg;text('0'+(i+1),x+sh*.018,y+sh*.035,sh*.027,ink,700,'left',w-sh*.035);text(labels[i],x+w*.5,y+h*.5,sh*.11,ink,800,'center',w-sh*.035);c.restore();off+=length+g;} }
function reviewPins(){const entries=S.subtitle.split('|').map(z=>z.match(/^\s*(\d{1,3}(?:\.\d+)?)\s*[:：]\s*(.+)$/)).filter(Boolean).map(z=>({at:Number(z[1]),label:z[2].trim()})).filter(z=>z.at>=0&&z.at<=100&&z.label).slice(0,16);const sample=!entries.length,items=sample?[{at:12,label:'构图'},{at:39,label:'字幕'},{at:72,label:'节奏'}]:entries;const x=M,w=W-2*M,y=H*.63,h=sh*.13;
 text('REVIEW / TIMELINE',M,M,sh*.032,muted,700);text(S.title,M,H*.19,sh*.10,fg,800,'left',W-2*M);text((sample?'示例标注 / SAMPLE':'标注点 / NOTES')+'  '+items.length,M,H*.31,sh*.045,accent,700,'left',W-2*M);rect(x,y,w,h,panel,sh*.008);for(let i=0;i<8;i++)caseArt(x+i*w/8+2,y+2,w/8-4,h-4,i,1);line(x,y+h+sh*.018,x+w*p,y+h+sh*.018,accent,sh*.007);
 items.forEach((item,i)=>{const q=enter(.12+i*.018,.47+i*.018),xx=x+w*item.at/100,top=y-(sh*.09+(i%3)*sh*.075)*q;line(xx,y+h,xx,top,secondary,sh*.004);dot(xx,top,sh*.013*q,secondary);if(items.length<=5)a(q,()=>{const align=item.at>70?'right':'left';text(item.label,xx+(align==='right'?-10:10),top-sh*.027,sh*.031,fg,750,align,w*.22)})});}
const renderers={od_editorial_chapter_grain:chapter,od_editorial_triptych:triptych,od_editorial_cover_wall:collage,od_editorial_type_frame:typography,od_editorial_torn_reveal:tear,od_editorial_metric_wall:consoleWall,od_editorial_case_grid:grid,od_editorial_folder_index:folderIndex,od_editorial_accordion:accordion,od_editorial_review_pins:reviewPins};
window.__vectrailSeek=function(sec){p=clamp((Number.isFinite(sec)?sec:0)/S.duration);c.setTransform(S.width/W,0,0,S.height/H,0,0);c.clearRect(0,0,W,H);rect(0,0,W,H,bg);renderers[S.id]()};
window.__vectrailSeek(0);if(image&&!image.complete)image.addEventListener('load',()=>window.__vectrailSeek(p*S.duration),{once:true});
`;

export const editorialMotionPresets: ODProductPreset[] = defs.map(([id,titleZh,titleEn,descriptionZh,descriptionEn]) => ({id,titleZh,titleEn,descriptionZh,descriptionEn,build: spec=>makeHTML(id,spec)}));
