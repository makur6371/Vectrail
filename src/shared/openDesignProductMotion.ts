/** Original Vectrail interpretations of the OpenDesign/OpenMotion reference categories.
 * See docs/OPEN_DESIGN_PRODUCT_MOTION.md for upstream provenance. No upstream assets/code embedded.
 */
export interface ODProductSpec {
  width: number; height: number; duration: number; title: string; subtitle: string; accentColor: string;
  dark?: boolean; transparent?: boolean; themeTokens?: ODProductTheme; imageDataUrl?:string;
}
export interface ODProductPreset {
  id: string; titleZh: string; titleEn: string; descriptionZh: string; descriptionEn: string;
  build: (spec: ODProductSpec) => string;
}
const number = (value: number, fallback: number, lo: number, hi: number) =>
  Number.isFinite(value) ? Math.max(lo, Math.min(hi, value)) : fallback;
const color = (value: string) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : '#5BE3B0';
const safeJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');

const PALETTES: Record<string, {dark:string[];light:string[];secondary:string}> = {
 od_product_glitch_title:{dark:['#10132B','#242C53','#F0FAFF','#9AA9D3','#46517E'],light:['#DCE9F4','#FFFFFF','#182445','#445777','#95A9C0'],secondary:'#F05ECF'},
 od_product_light_leak:{dark:['#211A20','#392B2D','#FFF1DA','#D0AEA2','#755C53'],light:['#F4E2CE','#FFF5E6','#402B32','#775F60','#B4947D'],secondary:'#FF9162'},
 od_product_warm_grain:{dark:['#3D322B','#6C5241','#F7EBD2','#CBB59D','#977960'],light:['#EFE0CA','#FAF2E6','#483A32','#8B6A55','#BBA286'],secondary:'#B65A3D'},
 od_product_play_mode:{dark:['#19223D','#34415D','#FFF9E8','#B2C0D4','#47516F'],light:['#F6E9CE','#FFFFFF','#24304A','#64708A','#C4AFA0'],secondary:'#FFB23F'},
 od_product_organic:{dark:['#183735','#2B514C','#E9F4D7','#AAC6AA','#5C8472'],light:['#DFE8CE','#F0F6E2','#254136','#66806E','#A5BEA0'],secondary:'#F0BB79'},
 od_product_vignelli:{dark:['#242321','#34322E','#F8F4E9','#C3BFB4','#807E77'],light:['#F3EFE6','#FFFFFF','#242321','#6D6960','#C6C1B8'],secondary:'#D9372F'},
};
type ODProductTheme = { background?:string; surface?:string; text?:string; muted?:string; accentSecondary?:string; border?:string };
function palette(id:string,spec:ODProductSpec) {
 const chosen=PALETTES[id];const mode=spec.dark!==false;
 const defaults=chosen?.[mode?'dark':'light'] ?? (mode?['#10171C','#202D32','#EDF2F3','#A6B4B6','#6B7C80']:['#F4F2EA','#FFFFFF','#152126','#536267','#C1C6C4']);
 const value=(given:string|undefined,fallback:string)=>/^#[0-9a-f]{6}$/i.test(given??'')?given!:fallback;
 const t=spec.themeTokens;
 return {background:value(t?.background,defaults[0]),surface:value(t?.surface,defaults[1]),text:value(t?.text,defaults[2]),muted:value(t?.muted,defaults[3]),border:value(t?.border,defaults[4]),accentSecondary:value(t?.accentSecondary,chosen?.secondary??'#7081DB')};
}

function makeHTML(id: string, spec: ODProductSpec): string {
  const s = { id, width: Math.round(number(spec.width, 1920, 16, 8192)), height: Math.round(number(spec.height,1080,16,8192)),
    duration: number(spec.duration,8,0.1,360), title: String(spec.title ?? '').slice(0,140),
    subtitle: String(spec.subtitle ?? '').slice(0,240), accent: color(spec.accentColor), dark: spec.dark !== false, transparent: spec.transparent === true, theme: palette(id,spec) };
  const image = typeof spec.imageDataUrl === 'string' && spec.imageDataUrl.length <= 8*1024*1024 && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(spec.imageDataUrl) ? spec.imageDataUrl : '';
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}canvas{display:block;width:100%;height:100%}#od-image{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}</style></head><body><canvas id="stage"></canvas>' + (image? '<img id="od-image" alt="" src="'+image+'">':' ') + '<script>' +
    '(function(){const S='+safeJson(s)+';\n' + RUNTIME + '\n})();</script></body></html>';
}
// Draw directly from normalized absolute time, so arbitrary seeking is idempotent.
const RUNTIME = String.raw`
const cv=document.getElementById('stage'),c=cv.getContext('2d'),sourceImage=document.getElementById('od-image');
cv.width=S.width;cv.height=S.height;
const W=1000,H=1000*S.height/S.width,portrait=H>W,short=Math.min(W,H),M=short*.077;
const fg=S.theme.text,bg=S.theme.background,muted=S.theme.muted,panel=S.theme.surface,accent=S.accent,secondary=S.theme.accentSecondary,border=S.theme.border;
const clamp=x=>Math.max(0,Math.min(1,x)), ease=x=>1-Math.pow(1-clamp(x),3), smooth=x=>clamp(x)*clamp(x)*(3-2*clamp(x));
let p=0;
const enter=(a,b)=>ease((p-a)/(b-a));
function rect(x,y,w,h,col,r=0){if(w<=0||h<=0)return;c.fillStyle=col;c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.fill()}
function stroke(x,y,w,h,col,r=0){if(w<=0||h<=0)return;c.strokeStyle=col;c.lineWidth=1.25;c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.stroke()}
function line(x,y,X,Y,col,w=1){c.strokeStyle=col;c.lineWidth=w;c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.stroke()}
function dot(x,y,r,col){if(r<=0)return;c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()}
function alpha(a,fn){c.save();c.globalAlpha=clamp(a);fn();c.restore()}
function text(str,x,y,size,col=fg,weight=600,align='left',maxWidth=W-2*M){c.fillStyle=col;c.font=weight+' '+Math.max(8,size)+'px "Segoe UI","Microsoft YaHei",Arial,sans-serif';c.textBaseline='top';c.textAlign=align;c.fillText(str,x,y,maxWidth)}
function wrapped(str,x,y,size,maxW,col=fg,weight=600,maxLines=3,align='left'){
 c.font=weight+' '+size+'px "Segoe UI","Microsoft YaHei",Arial,sans-serif';
 let rows=[],row='';for(const ch of Array.from(str)){if(ch==='\n'||c.measureText(row+ch).width>maxW&&row){rows.push(row.trim());row=ch==='\n'?'':ch;if(rows.length===maxLines)break}else row+=ch}
 if(row&&rows.length<maxLines)rows.push(row.trim());if(rows.length===maxLines&&rows.join('').length<str.replace(/\s/g,'').length)rows[rows.length-1]=rows[rows.length-1].slice(0,-1)+'…';
 rows.forEach((r,i)=>text(r,x,y+i*size*1.12,size,col,weight,align,maxW));return rows.length*size*1.12;
}
function grid(){alpha(.15,()=>{for(let x=M;x<W;x+=short*.083)line(x,0,x,H,muted);for(let y=M;y<H;y+=short*.083)line(0,y,W,y,muted)})}
function top(k){text(k,M,M*.6,short*.024,muted,700);rect(W-M-short*.117,M*.61,short*.117,short*.015,accent,short*.008)}
function footer(k){line(M,H-M,W-M,H-M,muted);text(k,M,H-M+short*.019,short*.023,muted,600);text('01 / 01',W-M,H-M+short*.019,short*.023,muted,600,'right')}
function titleBlock(x,y,w,scale=1,a=1){alpha(a,()=>{const th=wrapped(S.title,x,y,short*.102*scale,w,fg,760,3);wrapped(S.subtitle,x,y+th+short*.029,short*.034*scale,w,muted,500,3)})}
function gradient(x,y,r,col){let g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col+'B8');g.addColorStop(.43,col+'55');g.addColorStop(1,col+'00');c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2)}
function card(x,y,w,h,k,a=1){alpha(a,()=>{rect(x,y,w,h,panel,short*.023);stroke(x,y,w,h,border+'55',short*.023);dot(x+short*.035,y+short*.034,short*.009,accent);text(k,x+short*.054,y+short*.021,short*.021,muted,600,'left',w-short*.075);for(let i=0;i<3;i++)rect(x+short*.034,y+h*(.41+i*.16),w*(.68-i*.12)*enter(.13+i*.03,.36+i*.04),short*.011,accent+'88',4)})}
function photo(x,y,w,h,r=0){if(!sourceImage||!sourceImage.complete||!sourceImage.naturalWidth||!sourceImage.naturalHeight)return false;
 const scale=Math.max(w/sourceImage.naturalWidth,h/sourceImage.naturalHeight),sw=w/scale,sh=h/scale,sx=(sourceImage.naturalWidth-sw)/2,sy=(sourceImage.naturalHeight-sh)/2;
 c.save();c.beginPath();c.roundRect(x,y,w,h,Math.min(r,w/2,h/2));c.clip();c.drawImage(sourceImage,sx,sy,sw,sh,x,y,w,h);c.restore();return true;}
function promo(){top('PRODUCT / FEATURE');const y=portrait?H*.12:H*.21,w=portrait?W-2*M:W*.43;titleBlock(M,y,w,.95,enter(0,.24));
 const x=portrait?M:W*.53,Y=portrait?H*.45:H*.17,A=portrait?W-2*M:W*.39,B=portrait?H*.35:H*.61;
 alpha(enter(.16,.43),()=>{c.save();c.translate(0,(1-enter(.16,.43))*short*.075);rect(x,Y,A,B,panel,short*.035);stroke(x,Y,A,B,muted,short*.035);rect(x,Y,A,B*.13,accent,short*.035);dot(x+short*.04,Y+B*.065,short*.012,bg);rect(x+A*.06,Y+B*.20,A*.25,B*.73,bg,short*.014);rect(x+A*.35,Y+B*.20,A*.58,B*.36,bg,short*.014);if(!photo(x+A*.35,Y+B*.20,A*.58,B*.36,short*.014))for(let i=0;i<5;i++)rect(x+A*(.39+i*.10),Y+B*.48-B*.18*(i+1)/5*enter(.25+i*.04,.59+i*.035),A*.063,B*.18*(i+1)/5*enter(.25+i*.04,.59+i*.035),accent,5);card(x+A*.35,Y+B*.62,A*.58,B*.31,'FEATURE',enter(.39,.68));c.restore()});
 footer('PRODUCT OVERVIEW')}
function journey(){top('A BETTER WORKFLOW');let q=enter(0,.24);titleBlock(M,H*.13,W-2*M,.83,q);
 const row=portrait?false:true,n=3,gap=short*.035,w=row?(W-2*M-2*gap)/3:W-2*M,h=row?H*.33:H*.15,y=row?H*.48:H*.36;
 for(let i=0;i<n;i++){const a=enter(.15+i*.14,.41+i*.14),X=row?M+i*(w+gap):M,Y=row?y:y+i*(h+gap);alpha(a,()=>{rect(X,Y+(1-a)*short*.04,w,h,panel,short*.019);stroke(X,Y+(1-a)*short*.04,w,h,border+'55',short*.019);text('0'+(i+1),X+short*.035,Y+short*.028,short*.06,accent,750);text(['INPUT','DESIGN','DELIVERY'][i],X+short*.035,Y+h*.57,short*.032,fg,700,'left',w-short*.07);rect(X+short*.035,Y+h*.81,(w-short*.07)*a,short*.009,accent,5)})}
 footer('THREE STAGES / ONE FLOW')}
function logo(){grid();const r=short*.11,a=enter(.03,.30);const x=W/2,y=H*.32;alpha(a,()=>{c.save();c.translate(x,y);c.rotate((1-a)*-.58);stroke(-r,-r,r*2,r*2,accent,short*.038);rect(-r*.68,-r*.68,r*1.36,r*1.36,accent,short*.024);text('V',0,-r*.38,r*.94,bg,850,'center',r*1.3);c.restore()});
 alpha(enter(.23,.48),()=>{let th=wrapped(S.title,W/2,H*.49,short*.11,W-2*M,fg,780,3,'center');wrapped(S.subtitle,W/2,H*.49+th+short*.028,short*.039,W-2*M,muted,500,3,'center')});rect(W*.34,H*.86,W*.32*enter(.55,.91),short*.007,accent,5)}
function liquid(){top('FLUID HERO');const t=p*Math.PI*2;alpha(.93,()=>{gradient(W*(.7+.16*Math.sin(t)),H*(.28+.12*Math.cos(t)),short*.8,accent);gradient(W*(.29+.12*Math.cos(t)),H*.78,short*.65,secondary)});const center=portrait?H*.38:H*.34;alpha(enter(0,.32),()=>{let th=wrapped(S.title,W/2,center,short*.12,W-2*M,fg,800,3,'center');wrapped(S.subtitle,W/2,center+th+short*.04,short*.035,W-2*M,fg,520,3,'center')});alpha(enter(.43,.68),()=>{const w=short*.34,h=short*.055,x=(W-w)/2,y=H*.82;stroke(x,y,w,h,fg,short*.025);text('DISCOVER MORE',W/2,y+short*.014,short*.022,fg,700,'center',w*.9)});}
function minimal(){top('DESIGN SYSTEM / 01');const x=portrait?M:W*.5,y=portrait?H*.48:H*.20,w=portrait?W-2*M:W*.42,h=portrait?H*.34:H*.61;titleBlock(M,portrait?H*.15:H*.27,portrait?W-2*M:W*.38,.88,enter(0,.29));
  const a=enter(.17,.48);alpha(a,()=>{for(let i=0;i<4;i++){const r=enter(.2+i*.07,.46+i*.07),X=x+(i%2)*(w*.52),Y=y+Math.floor(i/2)*h*.52,ww=w*.48,hh=h*.47;stroke(X,Y,ww,hh,border+'77',short*.013);if(i===0)rect(X+ww*.16,Y+hh*.17,ww*.68*r,hh*.66,accent,short*.018);if(i===1){dot(X+ww*.5,Y+hh*.5,Math.min(ww,hh)*.3*r,accent);dot(X+ww*.5,Y+hh*.5,Math.min(ww,hh)*.15*r,panel)}if(i===2){for(let j=0;j<4;j++)rect(X+ww*.12,Y+hh*(.16+j*.19),ww*(.66-j*.08)*r,hh*.07,accent,2)}if(i===3){line(X+ww*.18,Y+hh*.78,X+ww*.18+ww*.62*r,Y+hh*.23,accent,short*.018);dot(X+ww*.18+ww*.62*r,Y+hh*.78-hh*.55*r,short*.024,fg)}}});footer('GRID / SHAPE / TYPE')}
function swiss(){grid();top('EDITORIAL / GRID');const sw=portrait?W*.82:W*.58;alpha(enter(0,.25),()=>{const y=portrait?H*.17:H*.22;let th=wrapped(S.title,M,y,short*.13,sw,fg,800,3);rect(M,y+th+short*.016,sw*.78*enter(.09,.34),short*.013,accent);wrapped(S.subtitle,M,y+th+short*.046,short*.036,sw,muted,550,3)});
 const x=portrait?M:W*.70,y=portrait?H*.56:H*.22,w=portrait?W-2*M:W*.22,h=portrait?H*.25:H*.5;
 for(let i=0;i<5;i++)alpha(enter(.18+i*.07,.45+i*.07),()=>{const Y=y+i*h*.17;rect(x,Y,w*(.85-i*.12),h*.08,accent);text('0'+(i+1),x+w*.86,Y,short*.022,muted,700,'right')});footer('STRUCTURE / CLARITY')}
function signal(){const band=H*.36;rect(0,H-band,W,band,accent);top('BOLD SIGNAL');alpha(enter(0,.22),()=>{wrapped(S.title,M,H*.15,short*.145,W-2*M,fg,850,3)});alpha(enter(.24,.5),()=>{wrapped(S.subtitle,M,H-band+short*.056,short*.052,W-2*M,bg,700,3)});for(let i=0;i<7;i++){const w=W*.035,h=band*.26*(i+1)/7*enter(.32+i*.035,.6+i*.035);rect(W-M-(7-i)*w*1.5,H-M-h,w,h,bg,3)}}
function voltage(){top('CREATIVE / VOLTAGE');const t=enter(.07,.45),y=portrait?H*.17:H*.25;alpha(t,()=>{c.save();c.translate(W*.76,H*.46);c.rotate(-.42+(1-t)*.33);rect(-short*.12,-short*.65,short*.24,short*1.3,accent);rect(short*.18,-short*.56,short*.07,short*1.13,fg);c.restore()});
 alpha(enter(.18,.40),()=>{rect(M,y,W*(portrait?.84:.59),short*.30,bg,short*.012);let th=wrapped(S.title,M+short*.024,y+short*.022,short*.10,W*(portrait?.78:.54),fg,850,3);wrapped(S.subtitle,M+short*.024,y+th+short*.05,short*.032,W*(portrait?.78:.54),muted,600,2)});footer('MOTION / ENERGY')}

// 1. Digital scan: displaced title copies resolve into a clean lockup, followed by a moving scan beam.
function glitchTitle(){const y=H*.32,b=short*.129,phase=enter(.05,.49),drift=(1-phase)*short*.045;
 top('DIGITAL SIGNAL / LOCK');grid();const jitter=Math.sin(p*95)*drift;
 alpha(.30+.42*(1-phase),()=>wrapped(S.title,M+jitter,y-short*.008,b,W-2*M,secondary,840,3));
 alpha(.48+.26*(1-phase),()=>wrapped(S.title,M-jitter,y+short*.01,b,W-2*M,accent,840,3));
 const th=wrapped(S.title,M,y,b,W-2*M,fg,850,3);
 for(let i=0;i<10;i++){const yy=H*(.17+i*.071);alpha((1-phase)*(.09+i*.016),()=>rect(M+W*.06*Math.sin(i*7.7+p*30),yy,W*(.17+(i%5)*.1),short*.007,secondary))}
 const beam=H*(.1+.8*p);alpha(.78,()=>rect(M,beam,W-2*M,short*.004,accent));
 alpha(enter(.28,.56),()=>wrapped(S.subtitle,M,y+th+short*.05,short*.04,W-2*M,muted,560,3));
 rect(M,H-M-short*.015,(W-2*M)*p,short*.009,accent,4);footer('SYNC / STABLE')}
// 2. Cinematic light leak: copper and amber sweep in opposite directions, with title fade and film apertures.
function lightLeak(){const t=smooth(p),y=portrait?H*.40:H*.36;
 if(sourceImage&&sourceImage.complete&&sourceImage.naturalWidth){photo(0,0,W,H);alpha(.46,()=>rect(0,0,W,H,bg))} if(!S.transparent){gradient(W*(1.18-1.04*t),H*.23,short*.95,secondary);gradient(W*(.1+.95*t),H*.91,short*.73,accent)}
 const frame=short*.04;rect(0,0,W,frame,bg);rect(0,H-frame,W,frame,bg);
 for(let i=0;i<7;i++){alpha(.35,()=>rect(M+i*(W-2*M)/7,frame*.20,short*.027,frame*.53,border,2));}
 alpha(enter(.07,.32),()=>text('A NEW PERSPECTIVE',W/2,H*.18,short*.026,muted,600,'center'));
 alpha(enter(.12,.48),()=>{const th=wrapped(S.title,W/2,y+(1-enter(.12,.48))*short*.04,short*.115,W-2*M,fg,680,3,'center');wrapped(S.subtitle,W/2,y+th+short*.04,short*.038,W-2*M,muted,540,3,'center')});
 alpha(.82,()=>line(M,H*.82,M+(W-2*M)*enter(.30,.83),H*.82,secondary,short*.008));}
// 3. Warm-grain printed page, restrained vintage editorial design. Texture is deterministic, not animated noise.
function warmGrain(){const gutter=short*.067,x=M,y=portrait?H*.18:H*.25,w=portrait?W-2*M:W*.52;
 if(!S.transparent){rect(M*.6,M*.5,W-M*1.2,H-M,panel,short*.015);for(let i=0;i<650;i++){let xx=M*.6+((i*71.193)%1)*(W-M*1.2),yy=M*.5+((i*31.761)%1)*(H-M);alpha(.045+((i*11)%7)*.008,()=>dot(xx,yy,1+(i%2),muted))}}
 text('VOL. 01 / FIELD NOTES',x,M,short*.025,muted,700);
 const a=enter(.02,.35);alpha(a,()=>{c.fillStyle=fg;c.font='700 '+short*.113+'px Georgia, "Times New Roman", "Microsoft YaHei", serif';c.textBaseline='top';c.textAlign='left';c.fillText(S.title,x,y,w);line(x,y+short*.145,x+w*enter(.10,.5),y+short*.145,secondary,short*.007);wrapped(S.subtitle,x,y+short*.178,short*.041,w,fg,520,4)});
 const xx=portrait?x+gutter:W*.64,yy=portrait?H*.56:H*.24,rr=portrait?W*.25:short*.28;
 alpha(enter(.2,.54),()=>{if(!photo(xx,yy,rr*2,rr*2,short*.02)){dot(xx+rr,yy+rr,rr*enter(.2,.54),secondary);dot(xx+rr*.82,yy+rr*.75,rr*.42,accent);}for(let j=0;j<4;j++)stroke(xx+j*rr*.07,yy+j*rr*.07,rr*2-j*rr*.14,rr*2-j*rr*.14,border,rr*.02)});
 alpha(enter(.48,.82),()=>text('MADE TO LAST',x,H-M-short*.044,short*.022,muted,700));}
// 4. Playful composition: moving geometric pieces dock into a poster, with a rotating frame and alternating accent.
function playMode(){const y=portrait?H*.14:H*.2,frontW=portrait?W-2*M:W*.52;
 titleBlock(M,y,frontW,.91,enter(0,.27));
 const ox=portrait?W*.50:W*.74,oy=portrait?H*.65:H*.49,unit=portrait?W*.21:short*.19;
 for(let i=0;i<5;i++){const a=enter(.12+i*.06,.44+i*.06),theta=i*Math.PI*2/5+p*.66,rad=unit*(1.13+.75*(1-a));
 alpha(a,()=>{c.save();c.translate(ox+Math.cos(theta)*rad,oy+Math.sin(theta)*rad);c.rotate(theta+Math.PI*.15+(1-a));const col=i%2===0?secondary:accent;if(i%3===0)dot(0,0,unit*.36,col);else if(i%3===1)rect(-unit*.34,-unit*.34,unit*.68,unit*.68,col,unit*.07);else{c.beginPath();c.moveTo(-unit*.4,unit*.32);c.lineTo(0,-unit*.44);c.lineTo(unit*.4,unit*.32);c.closePath();c.fillStyle=col;c.fill()}c.restore()})}
 alpha(enter(.3,.6),()=>{stroke(ox-unit*.55,oy-unit*.55,unit*1.1,unit*1.1,border,unit*.25);text('PLAY',ox,oy-unit*.11,unit*.19,fg,850,'center',unit*.9)});footer('DISCOVER / BUILD / PLAY')}
// 5. Organic forms: a sequence of asymmetrical bezier petals orbit, settling around a text area.
function organic(){const x=portrait?W*.50:W*.75, y=portrait?H*.62:H*.49, k=portrait?W*.40:short*.46;
 alpha(.96,()=>{for(let i=0;i<4;i++){const a=enter(.04+i*.06,.43+i*.09);c.save();c.translate(x,y);c.rotate(i*Math.PI*.50+p*.38);c.scale(a,a);c.beginPath();c.moveTo(-k*.1,0);c.bezierCurveTo(k*.35,-k*.76,k*.88,-k*.58,k*.85,k*.04);c.bezierCurveTo(k*.82,k*.43,k*.27,k*.56,-k*.1,0);c.closePath();c.fillStyle=i%2?secondary:accent;alpha(.64,()=>c.fill());c.restore()}});
 const wy=portrait?H*.14:H*.28;titleBlock(M,wy,portrait?W-2*M:W*.46,.90,enter(.12,.38));alpha(enter(.43,.68),()=>{dot(M+short*.02,H*.86,short*.012,secondary);text('FORM FOLLOWS NATURE',M+short*.046,H*.85,short*.022,muted,700)});}
// 6. Editorial red-grid layout: panels slide into a typographic composition, inspired by restrained modernism.
function vignelli(){const y=portrait?H*.15:H*.18,m=M,headlineW=portrait?W-2*m:W*.61;
 if(!S.transparent)rect(0,0,W,H,bg);
 const rail=short*.075;rect(0,0,rail*enter(0,.22),H,secondary);
 for(let i=0;i<5;i++)alpha(.26,()=>line(m+(W-2*m)*i/4,m,m+(W-2*m)*i/4,H-m,border));
 alpha(enter(.05,.34),()=>{text('DESIGN / 01',m,y-short*.07,short*.024,muted,700);const th=wrapped(S.title,m,y,short*.13,headlineW,fg,850,3);line(m,y+th+short*.03,m+headlineW*enter(.16,.47),y+th+short*.03,secondary,short*.009);wrapped(S.subtitle,m,y+th+short*.065,short*.039,headlineW,fg,560,4)});
 const xx=portrait?m:W*.73,yy=portrait?H*.60:H*.20,ww=portrait?W-2*m:W*.18,hh=portrait?H*.26:H*.58;
 for(let i=0;i<3;i++){const a=enter(.18+i*.10,.46+i*.1);rect(xx,yy+i*hh/3,ww*a,hh*.22,i%2?accent:secondary);alpha(a,()=>text('0'+(i+1),xx+short*.02,yy+i*hh/3+short*.015,short*.026,bg,750));}
 footer('ORDER / INFORMATION / IMPACT')}
window.__vectrailSeek=function(sec){p=clamp((Number.isFinite(sec)?sec:0)/S.duration);c.setTransform(S.width/W,0,0,S.height/H,0,0);c.clearRect(0,0,W,H);if(!S.transparent)rect(0,0,W,H,bg);({od_product_promo:promo,od_product_journey:journey,od_product_logo_outro:logo,od_product_liquid:liquid,od_product_build_minimal:minimal,od_product_swiss:swiss,od_product_signal:signal,od_product_voltage:voltage,od_product_glitch_title:glitchTitle,od_product_light_leak:lightLeak,od_product_warm_grain:warmGrain,od_product_play_mode:playMode,od_product_organic:organic,od_product_vignelli:vignelli}[S.id]||promo)()};
window.__vectrailSeek(0);if(sourceImage&&sourceImage.addEventListener&&!sourceImage.complete)sourceImage.addEventListener('load',()=>window.__vectrailSeek(p*S.duration),{once:true});
`;
function make(id: string, titleZh: string, titleEn: string, descriptionZh: string, descriptionEn: string): ODProductPreset {
  return { id,titleZh,titleEn,descriptionZh,descriptionEn, build: spec => makeHTML(id,spec) };
}
export const openDesignProductPresets: ODProductPreset[] = [
 make('od_product_promo','产品发布 · 模拟界面','Product launch · UI mockup','标题与模拟仪表盘分段展示','Headline and animated illustrative dashboard'),
 make('od_product_journey','功能演示 · 三阶段','Feature journey · Three stages','三步卡片依次进入，横竖适配','Three sequential workflow cards'),
 make('od_product_logo_outro','品牌片尾 · 几何徽标','Brand outro · Geometric mark','图形旋转入场、品牌标题与副标题','Geometric mark, title and subtitle reveal'),
 make('od_product_liquid','品牌主视觉 · 液态光影','Fluid-light hero','柔和流体光团与大字标题','Floating color fields and headline'),
 make('od_product_build_minimal','设计系统 · 极简构造','Design system · Minimal build','四组原始几何组件按节奏组装','Four geometric components assembled in sequence'),
 make('od_product_swiss','瑞士网格 · 编辑排版','Swiss grid · Editorial','网格、标题、编号短条依次出现','Editorial typography and numbered bars'),
 make('od_product_signal','商业海报 · 强信号','Bold commercial signal','高对比色块、巨型文字、节奏指示器','Large type, contrast panel and rising signal'),
 make('od_product_voltage','商业海报 · 动势','Creative voltage','斜向几何光带与前景标题板','Diagonal bands and foreground title card'),
 make('od_product_glitch_title','数字字幕 · 色散扫描','Glitch title · Signal scan','色散分离逐渐稳定，扫描线同步','Displaced type settles into a clean lockup'),
 make('od_product_light_leak','电影片头 · 漏光','Cinematic light leak','光斑渐变移动与电影式标题','Sweeping light fields and cinematic typography'),
 make('od_product_warm_grain','胶片纸感 · 编辑特刊','Warm grain editorial','米色纸感、衬线大字和有序颗粒','Printed editorial typography and deterministic texture'),
 make('od_product_play_mode','趣味产品 · 拼图组装','Playful product motion','异形几何旋转入场，围绕产品名称','Playful geometric pieces assemble around a product'),
 make('od_product_organic','自然流动 · 花瓣构成','Organic shape study','有机曲线绕中心展开与品牌标题','Asymmetrical organic petals open around a title'),
 make('od_product_vignelli','现代主义 · 信息排版','Modernist editorial grid','红色轨道、分组条块及留白','Red rail, structured grid and staggered blocks'),
];
