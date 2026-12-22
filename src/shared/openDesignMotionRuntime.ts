/** Clean-room, constrained HTML composition inspired by HyperFrames timing conventions.
 * Only declarative geometry, text and bounded embedded raster data are accepted. No imported script, remote URL, CSS or markup.
 */
export type OpenDesignEase = 'linear' | 'easeOutCubic' | 'easeInOutCubic';
export type OpenDesignMotionFrame = { at: number; x: number; y: number; scale: number; rotate: number; opacity: number; ease?: OpenDesignEase; progress?: number };
export type OpenDesignMotionClip = {
  id: string; start: number; duration: number; trackIndex: number; zIndex: number;
  kind: 'text' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'progress' | 'image'; x: number; y: number; width: number; height: number;
  color: string; background?: string; radius?: number; fontSize?: number; fontWeight?: 400 | 600 | 700 | 800;
  text?: string; progress?: number; imageDataUrl?: string; imageFit?: 'contain' | 'cover'; frames?: OpenDesignMotionFrame[];
};
export type OpenDesignMotionSpec = {
  id: string; width: number; height: number; duration: number; background?: string; clips: OpenDesignMotionClip[];
};
type RecordValue = Record<string, unknown>;
function object(value: unknown, keys: readonly string[], name: string): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error(name + ': expected data object');
  // Reject unknown and inherited fields; do not allow raw HTML/CSS/scripts/URLs in this format.
  for (const k of Reflect.ownKeys(value)) {
    if (typeof k !== 'string' || !keys.includes(k) || !Object.getOwnPropertyDescriptor(value, k)?.enumerable || !('value' in Object.getOwnPropertyDescriptor(value, k)!)) throw new Error(name + ': unsupported key ' + String(k));
  }
  return value as RecordValue;
}
function finite(v: unknown, lo: number, hi: number, name: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(name + ': out of range');
  return v;
}
function integer(v: unknown, lo: number, hi: number, name: string): number {
  const n = finite(v, lo, hi, name);
  if (!Number.isInteger(n)) throw new Error(name + ': expected integer');
  return n;
}
function id(v: unknown, name: string): string {
  if (typeof v !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(v)) throw new Error(name + ': invalid ID');
  return v;
}
function color(v: unknown, name: string): string {
  if (typeof v !== 'string' || !/^(?:transparent|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8})$/.test(v)) throw new Error(name + ': use hex color or transparent');
  return v;
}
function copyText(v: unknown, name: string): string {
  if (typeof v !== 'string' || v.length > 500) throw new Error(name + ': expected text <= 500 chars');
  return v;
}
export const OPEN_DESIGN_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const OPEN_DESIGN_IMAGE_TOTAL_MAX_BYTES = 6 * 1024 * 1024;
/** Runtime/renderer-safe static raster header validation; the browser decodes the final bitmap.
 * This is NOT an authorization mechanism: caller must supply only authorized embedded project assets.
 */
export function inspectOpenDesignImage(value: unknown): {mime: string; width: number; height: number; bytes: number} {
  if (typeof value !== 'string' || value.length > Math.ceil(OPEN_DESIGN_IMAGE_MAX_BYTES / 3) * 4 + 64) throw new Error('image byte limit exceeded');
  const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) throw new Error('image must be static PNG/JPEG/WEBP base64');
  const b64=match[2], raw=atob(b64), size=raw.length;
  if (size < 16 || size > OPEN_DESIGN_IMAGE_MAX_BYTES || btoa(raw)!==b64) throw new Error('invalid raster base64 or byte limit');
  const b=Uint8Array.from(raw,c=>c.charCodeAt(0)), d=new DataView(b.buffer);
  const tag=(off:number,len:number)=>String.fromCharCode(...b.subarray(off,off+len));
  let width=0,height=0;
  const mime=match[1];
  if(mime==='image/png'){
    if(![137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v)||size<33||tag(12,4)!=='IHDR'||d.getUint32(8)!==13)throw new Error('invalid PNG header');
    width=d.getUint32(16); height=d.getUint32(20);
    let p=8,ended=false,idat=false;
    while(p+12<=size){const n=d.getUint32(p),kind=tag(p+4,4),next=p+12+n;if(next>size)throw new Error('PNG chunk bounds');
      if(['acTL','fcTL','fdAT'].includes(kind))throw new Error('animated PNG unsupported');
      if(kind==='IDAT')idat=true;
      if(kind==='IEND'){ended=n===0&&next===size;break;}p=next;
    }if(!ended||!idat)throw new Error('incomplete PNG');
  }else if(mime==='image/jpeg'){
    if(b[0]!==255||b[1]!==216||b[size-2]!==255||b[size-1]!==217)throw new Error('invalid JPEG header');
    let p=2, found=false, sos=false;
    while(p<size-2){if(b[p++]!==255)throw new Error('invalid JPEG marker');while(b[p]===255)p++;const m=b[p++];
      if(m===217)break;
      if(p+2>size)throw new Error('JPEG marker bounds');
      const len=d.getUint16(p); if(len<2||p+len>size)throw new Error('JPEG segment bounds');
      if([192,193,194].includes(m)){if(len<8||found)throw new Error('invalid JPEG frame'); height=d.getUint16(p+3);width=d.getUint16(p+5);found=true;}
      if(m===218){sos=true;break;}p+=len;
    }if(!found||!sos)throw new Error('unsupported JPEG frame');
  }else {
    if(tag(0,4)!=='RIFF'||tag(8,4)!=='WEBP'||d.getUint32(4,true)!==size-8)throw new Error('invalid WebP container');
    let p=12, actualW=0,actualH=0, extendedW=0,extendedH=0,images=0;
    const u24=(i:number)=>b[i]+b[i+1]*256+b[i+2]*65536;
    while(p+8<=size){const kind=tag(p,4),n=d.getUint32(p+4,true),q=p+8,end=q+n,next=end+(n%2);if(next>size)throw new Error('WebP chunk bounds');
      if(kind==='ANIM'||kind==='ANMF')throw new Error('animated WebP unsupported');
      if(kind==='VP8X'){if(n!==10||(b[q]&2)!==0||extendedW)throw new Error('bad WebP extended header');extendedW=u24(q+4)+1;extendedH=u24(q+7)+1;}
      if(kind==='VP8 '){if(n<10||b[q+3]!==157||b[q+4]!==1||b[q+5]!==42||(b[q]&1)!==0)throw new Error('bad WebP frame');actualW=d.getUint16(q+6,true)&16383;actualH=d.getUint16(q+8,true)&16383;images++;}
      if(kind==='VP8L'){if(n<5||b[q]!==47||(b[q+4]&224)!==0)throw new Error('bad lossless WebP frame');const f=d.getUint32(q+1,true);actualW=(f&16383)+1;actualH=((f>>>14)&16383)+1;images++;}
      p=next;
    }if(p!==size||images!==1||(extendedW&&(extendedW!==actualW||extendedH!==actualH)))throw new Error('incomplete WebP');width=actualW;height=actualH;
  }
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>4096||height>4096||width*height>8*1024*1024)throw new Error('raster dimension limit exceeded');
  return {mime,width,height,bytes:size};
}
function clipOf(value: unknown, total: number): OpenDesignMotionClip {
  const c = object(value, ['id','start','duration','trackIndex','zIndex','kind','x','y','width','height','color','background','radius','fontSize','fontWeight','text','frames','progress','imageDataUrl','imageFit'], 'clip');
  const start = finite(c.start, 0, total, 'clip.start');
  const duration = finite(c.duration, 0.001, total, 'clip.duration');
  if (start + duration > total + 1e-8) throw new Error('clip outside composition');
  if (c.kind !== 'text' && c.kind !== 'rect' && c.kind !== 'ellipse' && c.kind !== 'line' && c.kind !== 'arrow' && c.kind !== 'progress' && c.kind !== 'image') throw new Error('unsupported clip.kind');
  const out: OpenDesignMotionClip = {
    id: id(c.id, 'clip.id'), kind: c.kind, start, duration,
    trackIndex: integer(c.trackIndex, 0, 99, 'clip.trackIndex'),
    zIndex: integer(c.zIndex, 0, 999, 'clip.zIndex'),
    x: finite(c.x, -100, 200, 'clip.x'), y: finite(c.y, -100, 200, 'clip.y'),
    width: finite(c.width, 0.01, 200, 'clip.width'), height: finite(c.height, 0.01, 200, 'clip.height'),
    color: color(c.color, 'clip.color'),
    background: c.background === undefined ? undefined : color(c.background, 'clip.background'),
    radius: c.radius === undefined ? undefined : finite(c.radius, 0, 50, 'clip.radius'),
    fontSize: c.fontSize === undefined ? undefined : finite(c.fontSize, 0.5, 35, 'clip.fontSize'),
    fontWeight: c.fontWeight === undefined ? undefined : integer(c.fontWeight, 400, 800, 'clip.fontWeight') as OpenDesignMotionClip['fontWeight'],
    text: c.kind === 'text' ? copyText(c.text, 'clip.text') : undefined,
  };
  if (c.fontWeight !== undefined && ![400,600,700,800].includes(c.fontWeight as number)) throw new Error('invalid fontWeight');
  if (c.kind !== 'text' && c.text !== undefined) throw new Error('only text clip may have text');
  if (c.kind === 'progress') out.progress = c.progress === undefined ? 1 : finite(c.progress,0,1,'clip.progress');
  else if(c.progress!==undefined)throw new Error('progress only supported by progress clips');
  if(c.kind==='image'){
    inspectOpenDesignImage(c.imageDataUrl);
    out.imageDataUrl=c.imageDataUrl as string;
    if(c.imageFit!==undefined&&c.imageFit!=='contain'&&c.imageFit!=='cover')throw new Error('unsupported image fit');
    out.imageFit=c.imageFit==='cover'?'cover':'contain';
  }else if(c.imageDataUrl!==undefined||c.imageFit!==undefined)throw new Error('image fields only supported by image clips');
  if (c.frames !== undefined) {
    if (!Array.isArray(c.frames) || !c.frames.length || c.frames.length > 64) throw new Error('clip.frames: expected 1..64 frames');
    let previous = -1;
    out.frames = c.frames.map((raw) => {
      const f = object(raw, ['at','x','y','scale','rotate','opacity','ease','progress'], 'frame');
      const at = finite(f.at, 0, duration, 'frame.at');
      if (at <= previous) throw new Error('frame.at must strictly increase');
      previous = at;
      if (f.ease !== undefined && !['linear','easeOutCubic','easeInOutCubic'].includes(f.ease as string)) throw new Error('unsupported ease');
      if(f.progress!==undefined&&c.kind!=='progress')throw new Error('frame.progress only supported by progress clips'); return { progress: f.progress===undefined?out.progress:finite(f.progress,0,1,'frame.progress'), at, x: finite(f.x, -200, 200, 'frame.x'), y: finite(f.y, -200, 200, 'frame.y'), scale: finite(f.scale, 0, 5, 'frame.scale'), rotate: finite(f.rotate, -3600, 3600, 'frame.rotate'), opacity: finite(f.opacity, 0, 1, 'frame.opacity'), ease: f.ease as OpenDesignEase | undefined };
    });
    if (out.frames[0].at !== 0) throw new Error('clip.frames must start at 0');
  }
  return out;
}
export function validateOpenDesignMotionSpec(spec: unknown): OpenDesignMotionSpec {
  const s = object(spec, ['id','width','height','duration','background','clips'], 'composition');
  const total = finite(s.duration, 0.1, 360, 'composition.duration');
  if (!Array.isArray(s.clips) || !s.clips.length || s.clips.length > 128) throw new Error('composition.clips: expected 1..128 clips');
  const clips = s.clips.map((c) => clipOf(c, total));
  const images=clips.filter(c=>c.imageDataUrl).map(c=>inspectOpenDesignImage(c.imageDataUrl)); const imageBytes=images.reduce((n,i)=>n+i.bytes,0); const pixels=images.reduce((n,i)=>n+i.width*i.height,0); if(images.length>8||imageBytes>OPEN_DESIGN_IMAGE_TOTAL_MAX_BYTES||pixels>24*1024*1024)throw new Error('composition raster budget exceeded');
  if (new Set(clips.map((c) => c.id)).size !== clips.length) throw new Error('duplicate clip ID');
  return { id: id(s.id, 'composition.id'), width: integer(s.width, 160, 4096, 'composition.width'), height: integer(s.height, 160, 4096, 'composition.height'), duration: total, background: s.background === undefined ? 'transparent' : color(s.background, 'composition.background'), clips };
}
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4,'0'));
}
/** Return a complete local HTML scene, suitable for the existing custom_html renderer. */
export function buildOpenDesignMotionHtml(input: unknown): string {
  const s = validateOpenDesignMotionSpec(input);
  const runtime = [
    '(function(){ "use strict";',
    'const spec=' + scriptJson(s) + ';',
    "const stage=document.getElementById('od-stage'); stage.setAttribute('data-composition-id',spec.id); stage.setAttribute('data-start','0'); stage.setAttribute('data-duration',String(spec.duration)); stage.setAttribute('data-width',String(spec.width)); stage.setAttribute('data-height',String(spec.height)); stage.style.backgroundColor=spec.background;",
    "const nodes=spec.clips.map(c=>{const e=document.createElement('div');e.className='clip';e.id='od-clip-'+c.id;e.setAttribute('data-start',String(c.start));e.setAttribute('data-duration',String(c.duration));e.setAttribute('data-track-index',String(c.trackIndex)); const s=e.style;s.position='absolute';s.left=c.x+'%';s.top=c.y+'%';s.width=c.width+'%';s.height=c.height+'%';s.zIndex=String(c.zIndex);s.color=c.color;s.backgroundColor=c.background||(['rect','ellipse','line'].includes(c.kind)?c.color:'transparent');s.borderRadius=(c.radius||0)+'%';s.fontSize=((c.fontSize||6)*Math.min(spec.width,spec.height)/100)+'px';s.fontWeight=String(c.fontWeight||600);s.display='flex';s.alignItems='center';s.justifyContent='center';s.overflow='hidden';s.textAlign='center';s.whiteSpace='pre-wrap';s.overflowWrap='anywhere';if(c.kind==='text')e.textContent=c.text;if(c.kind==='ellipse')s.borderRadius='50%';if(c.kind==='arrow'){s.backgroundColor=c.color;s.clipPath='polygon(0 37%,72% 37%,72% 0,100% 50%,72% 100%,72% 63%,0 63%)';}if(c.kind==='progress'){s.backgroundColor=c.background||'#334455';const fill=document.createElement('div');fill.style.backgroundColor=c.color;fill.style.position='absolute';fill.style.left='0';fill.style.top='0';fill.style.height='100%';e.appendChild(fill);}if(c.kind==='image'){const image=document.createElement('img');image.src=c.imageDataUrl;image.style.width='100%';image.style.height='100%';image.style.objectFit=c.imageFit;e.appendChild(image);}stage.appendChild(e);return e;});",
    'const clamp=(x,a,b)=>Math.min(b,Math.max(a,x)); const ease=(name,p)=>name==="easeOutCubic"?1-(1-p)**3:name==="easeInOutCubic"?(p<.5?4*p**3:1-(-2*p+2)**3/2):p;',
    'const defaults={x:0,y:0,scale:1,rotate:0,opacity:1};',
    'function value(c,t){const f=c.frames;if(!f)return {...defaults,progress:c.progress};if(t<=0)return f[0];let i=1;while(i<f.length&&f[i].at<t)i++;if(i>=f.length)return f[f.length-1];const a=f[i-1],b=f[i],p=ease(b.ease,clamp((t-a.at)/(b.at-a.at),0,1));const r={};for(const k of Object.keys(defaults))r[k]=a[k]+(b[k]-a[k])*p;if(c.kind==="progress")r.progress=a.progress+(b.progress-a.progress)*p;return r;}',
    'let current=0;function seek(t){current=clamp(Number.isFinite(t)?t:0,0,spec.duration);spec.clips.forEach((c,i)=>{const e=nodes[i],v=value(c,current-c.start);e.style.visibility=current>=c.start&&current<c.start+c.duration?"visible":"hidden";e.style.opacity=String(v.opacity);if(c.kind==="image"&&e.children[0].complete===true&&e.children[0].naturalWidth===0)throw new Error("Image decode failed: "+c.id);if(c.kind==="progress")e.children[0].style.width=clamp(v.progress,0,1)*100+"%";e.style.transform="translate("+v.x+"%,"+v.y+"%) rotate("+v.rotate+"deg) scale("+v.scale+")";});}',
    'const timeline={seek(t){seek(t);return timeline;},time(t){if(t===undefined)return current;seek(t);return timeline;},pause(t){if(t!==undefined)seek(t);return timeline;},duration(){return spec.duration;}};',
    'window.__timelines=Object.create(null);window.__timelines[spec.id]=timeline;window.__hf={duration:spec.duration,seek};window.__vectrailSeek=seek;seek(0);})();'
  ].join('\n');
  return '<!doctype html><html><head><meta charset="utf-8"/><style>*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;overflow:hidden;background:transparent}#od-stage{position:relative;isolation:isolate;overflow:hidden;width:100%;height:100%;font-family:"Microsoft YaHei","Segoe UI",sans-serif}</style></head><body><div id="od-stage"></div><script>' + runtime + '</script></body></html>';
}
export function sampleOpenDesignMotionSpec(): OpenDesignMotionSpec {
  return {
    id:'sample-progress', width:640, height:360, duration:4, background:'#101923', clips:[
      {id:'panel',kind:'rect',start:0,duration:4,trackIndex:0,zIndex:0,x:8,y:20,width:84,height:60,color:'#244255',radius:3},
      {id:'title',kind:'text',start:0,duration:4,trackIndex:1,zIndex:1,x:12,y:24,width:76,height:22,color:'#ffffff',text:'Design → Motion',fontSize:9,frames:[{at:0,x:0,y:30,scale:.9,rotate:0,opacity:0},{at:.65,x:0,y:0,scale:1,rotate:0,opacity:1,ease:'easeOutCubic'}]},
      {id:'bar',kind:'rect',start:1,duration:3,trackIndex:2,zIndex:2,x:20,y:55,width:60,height:8,color:'#35d6ab',radius:8,frames:[{at:0,x:0,y:0,scale:.15,rotate:0,opacity:1},{at:1,x:0,y:0,scale:1,rotate:0,opacity:1,ease:'easeInOutCubic'}]},
    ]
  };
}

export function sampleOpenDesignCompositeSpec(imageDataUrl?:string): OpenDesignMotionSpec {
  const spec:OpenDesignMotionSpec={id:'shape-demo',width:640,height:360,duration:4,background:'#101923',clips:[
    {id:'circle',kind:'ellipse',start:0,duration:4,trackIndex:0,zIndex:1,x:10,y:10,width:20,height:35.5555556,color:'#52c5ff'},
    {id:'divider',kind:'line',start:0,duration:4,trackIndex:1,zIndex:1,x:35,y:27,width:20,height:2,color:'#ffffff'},
    {id:'arrow',kind:'arrow',start:1,duration:3,trackIndex:2,zIndex:2,x:58,y:13,width:25,height:25,color:'#ffba4f'},
    {id:'meter',kind:'progress',start:0,duration:4,trackIndex:3,zIndex:2,x:10,y:60,width:80,height:12,color:'#35d6ab',background:'#334455',radius:3,progress:0,frames:[
      {at:0,x:0,y:0,scale:1,rotate:0,opacity:1,progress:0},
      {at:1,x:0,y:0,scale:1,rotate:0,opacity:1,progress:.4,ease:'easeOutCubic'},
      {at:3,x:0,y:0,scale:1,rotate:0,opacity:1,progress:1,ease:'linear'}]},
  ]};
  if(imageDataUrl)spec.clips.unshift({id:'project-image',kind:'image',start:0,duration:4,trackIndex:4,zIndex:0,x:0,y:0,width:100,height:100,color:'#ffffff',imageDataUrl,imageFit:'cover'});
  return spec;
}