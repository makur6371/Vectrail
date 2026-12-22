import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { OpenDesignClipSettings } from '../../shared/openDesignPresets';

export interface OpenDesignPreviewDocument { html: string; width: number; height: number; duration: number }
export const PREVIEW_PROTOCOL = 'vectrail.od-preview.v1';

// Only trusted preset-builder documents returned by the dedicated main IPC are passed here.
// No allow-same-origin, top navigation, downloads or network access in the child.
export function makeOpenDesignLiveDocument(doc: OpenDesignPreviewDocument, channel: string): string {
  if (!/^[a-zA-Z0-9-]+$/.test(channel) || !Number.isFinite(doc.duration) || doc.duration <= 0 ||
      !/<head\b[^>]*>/i.test(doc.html) || !/<\/body>/i.test(doc.html)) throw new Error('Invalid motion preview document');
  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:; connect-src \'none\'; object-src \'none\'; frame-src \'none\'; base-uri \'none\'; form-action \'none\'">';
  const controls = '<script>(function(){const channel='+JSON.stringify(channel)+', protocol='+JSON.stringify(PREVIEW_PROTOCOL)+', duration='+doc.duration+';let playing=false,t=0,last=0,raf=0;function send(event){parent.postMessage({protocol,channel,event},"*")}function seek(){try{window.__vectrailSeek(t)}catch(e){playing=false;send("error")}}function tick(now){if(!playing)return;if(last)t=(t+(now-last)/1000)%duration;last=now;seek();if(playing)raf=requestAnimationFrame(tick)}function stop(){playing=false;cancelAnimationFrame(raf);last=0}addEventListener("message",function(e){const d=e.data;if(e.source!==parent||!d||d.protocol!==protocol||d.channel!==channel)return;if(d.command==="hello"){send(typeof window.__vectrailSeek==="function"?"ready":"error");return}if(d.command==="pause"){stop();return}if(d.command==="replay"){stop();t=0;seek();return}if(d.command==="play"&&!playing){playing=true;last=0;raf=requestAnimationFrame(tick)}});if(typeof window.__vectrailSeek!=="function"){send("error");return}seek();send("ready")})();</script>';
  return doc.html.replace(/<head\b[^>]*>/i, head => head+csp+'<style>html,body{width:100%;height:100%;overflow:hidden}canvas{width:100%!important;height:100%!important}</style>')
    .replace(/<\/body>/i, body => controls+body);
}

export function OpenDesignLivePreview({settings, width, height, fps, paused, replay, zh}:{
  settings:OpenDesignClipSettings; width:number;height:number;fps:number;paused:boolean;replay:number;zh:boolean;
}) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const [preview,setPreview] = useState<{doc:OpenDesignPreviewDocument;channel:string;src:string}|null>(null);
  const [ready,setReady] = useState(false);
  const [error,setError] = useState('');
  const [fallback,setFallback] = useState('');
  const key=JSON.stringify(settings);
  useEffect(()=>{
    let current=true; setPreview(null);setReady(false);setError('');setFallback('');
    const timer=window.setTimeout(async()=>{
      try{
        const doc=await window.vectrail.openDesignPreviewDocument(settings);
        if(!current)return;
        const channel=crypto.randomUUID();
        setPreview({doc,channel,src:makeOpenDesignLiveDocument(doc,channel)});
      }catch(e){if(!current)return;setError(String(e));}
    },180);
    return ()=>{current=false;window.clearTimeout(timer);};
  },[key,width,height,fps]);
  useLayoutEffect(()=>{
    if(!preview)return;
    const onMessage=(e:MessageEvent)=>{
      if(e.source!==iframe.current?.contentWindow || e.origin!=='null' || e.data?.protocol!==PREVIEW_PROTOCOL || e.data?.channel!==preview.channel)return;
      if(e.data.event==='ready')setReady(true);
      if(e.data.event==='error')setError(zh?'实时动画加载失败':'Live animation could not start');
    };
    window.addEventListener('message',onMessage);
    const timeout=window.setTimeout(()=>{if(!ready)setError(zh?'实时动画未响应':'Live animation did not respond');},4000);
    return ()=>{window.removeEventListener('message',onMessage);window.clearTimeout(timeout);};
  },[preview,ready,zh]);
  const command=(command:'play'|'pause'|'replay')=>{
    if(preview&&ready)iframe.current?.contentWindow?.postMessage({protocol:PREVIEW_PROTOCOL,channel:preview.channel,command},'*');
  };
  useEffect(()=>{command(paused?'pause':'play');},[ready,preview,paused]);
  useEffect(()=>{if(ready){command('replay');if(!paused)command('play');}},[replay]);
  useEffect(()=>{
    if(!error)return;
    let alive=true;
    window.vectrail.previewOpenDesignMotion(settings).then(r=>{if(alive)setFallback('data:image/jpeg;base64,'+r.base64);}).catch(()=>{});
    return ()=>{alive=false;};
  },[error,key]);
  const ratio=preview ? preview.doc.width/preview.doc.height : width/height;
  return <div className="flex h-full w-full flex-col items-center justify-center gap-2" data-testid="open-design-live-preview">
    {!error&&preview&&<iframe ref={iframe} key={preview.channel} srcDoc={preview.src} sandbox="allow-scripts" referrerPolicy="no-referrer"
      onLoad={()=>iframe.current?.contentWindow?.postMessage({protocol:PREVIEW_PROTOCOL,channel:preview.channel,command:"hello"},"*")} title={zh?'实际动效实时播放':'Live motion playback'} className="border-0 rounded" style={{width:'min(100%, 42rem, calc(85cqh * '+ratio+'))',aspectRatio:ratio, pointerEvents:'none'}}/>}
    {error ? fallback ? <img src={fallback} className="max-h-[85%] max-w-full object-contain" alt={zh?'静态实际渲染关键帧':'Static rendered keyframes'}/> : <p role="status">{error}</p>
      : !ready && <p role="status" className="text-xs">{zh?'准备实时动效…':'Preparing live animation…'}</p>}
    <span className="text-xs">{error ? (fallback ? (zh?'静态实际渲染关键帧（实时不可用）':'Rendered still frames (live unavailable)') : (zh?'实时预览不可用':'Live unavailable'))
      : (zh?'实际代码动效 · 实时循环播放 · 不修改项目':'Actual code motion · live looping preview · no project changes')}</span>
  </div>;
}
