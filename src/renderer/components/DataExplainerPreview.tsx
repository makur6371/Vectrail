import { useEffect, useRef, useState } from 'react';
import { dataExplainerScene, dataTextSize, DATA_COLORS, type DataExplainerOptions } from '../../shared/referenceDataExplainer';

export function DataExplainerPreview({ options, canvasWidth = 540, canvasHeight = 960, fps = 30, compact = false, zh = true, source, paused=false }:{
  options: DataExplainerOptions; canvasWidth?: number; canvasHeight?: number; fps?: number; compact?: boolean; zh?: boolean; paused?:boolean;
  source?: { href: string; video: boolean; name: string };
}) {
  const s = dataExplainerScene(options, canvasWidth, canvasHeight, fps, zh), c = DATA_COLORS;
  const h = 480, w = h * s.aspect;
  const [time, setTime] = useState(0);
  const pauseRef=useRef(paused);pauseRef.current=paused;
  useEffect(() => {
    if (compact || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let last=performance.now(), elapsed=0;
    setTime(0);
    const tick = (at: number) => {
      if(!pauseRef.current)elapsed+=(at-last)/1000;last=at;
      const next = Math.min(s.duration,elapsed);
      setTime(next);
      if (next < s.duration) raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [compact, s.duration, options.title, options.labels?.[0], options.labels?.[1], options.values?.[0],
    options.values?.[1], options.colors?.[0], options.colors?.[1], source?.href]);
  const t = compact || (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ? s.duration : time;
  const mid = (s.barLeft+s.barRight)/2;
  const rect = (x:number,y:number,rw:number,rh:number,fill:string,key?:string) =>
    <rect key={key} x={(x-rw/2)*w} y={(y-rh/2)*h} width={rw*w} height={rh*h} fill={fill}/>;
  const txt=(value:string,x:number,y:number,area:number,max:number,fill:string) =>
    <text x={x*w} y={y*h} fill={fill} fontSize={dataTextSize(value,s.aspect,area,max)*h/1080}>{value}</text>;
  return <div className={compact ? 'mx-auto block h-28 w-full overflow-hidden' : 'relative mx-auto block overflow-hidden'}
    style={compact ? undefined : { width:'min(100%, 42rem, calc(100cqh * '+s.aspect+'))', aspectRatio:s.aspect }}>
    <svg viewBox={`0 0 ${w} 480`} className="h-full w-full" role="img" aria-label={s.title}
      fontFamily="'Microsoft YaHei', 'Segoe UI', sans-serif" fontWeight="700" dominantBaseline="central" textAnchor="middle">
      {rect(.5,.5,1,1,c.bg)}
      {rect(.5,.24,.86,.002,c.line)}
      {rect(mid,.53,s.panelW,.46,c.panel)}
      {txt(zh?'数据讲解 / 01':'DATA EXPLAINER / 01',.5,.095,.75,24,c.mint)}
      {txt(s.title,.5,.167,.84,62,c.cream)}
      {[.36,.45,.54].map(row=>rect(mid,row,s.panelW*.86,.002,c.line,String(row)))}
      {s.bars.map(bar => {
        const k = Math.max(0,Math.min(1,(t-bar.at)/s.travel));
        const height=bar.height*k*k*(3-2*k);
        return <g key={bar.center}>
          {height > 0 && rect(bar.center,s.baseline-height/2,bar.width,height,bar.color)}
          {t>=bar.at+s.travel && txt(bar.value,bar.center,s.baseline-bar.height-.033,s.panelW*.35,56,bar.color)}
        </g>;
      })}
      {rect(mid,.765,s.panelW,.23,c.panel)}
      {rect(mid,s.baseline,s.panelW*.86,.003,c.muted)}
      {s.bars.map(bar=><g key={bar.center}>{txt(bar.label,bar.center,.705,s.panelW*.41,34,c.muted)}</g>)}
      {rect(.5,.905,.86,.105,c.panel)}
      {txt(zh?'两组之差':'DIFFERENCE',.28,.905,.26,32,c.muted)}
      {t>=s.captionAt && txt(s.delta,.68,.905,.40,56,c.gold)}
    </svg>
    {!compact && source && <div className="absolute overflow-hidden rounded-full" style={{
      left:s.presenter.x*100+'%',top:s.presenter.y*100+'%',width:s.presenter.w*100+'%', aspectRatio:1,
      transform:'translate(-50%, -50%)', border:'2px solid '+c.cream }}>
      {source.video ? <video src={source.href} aria-label={source.name} className="h-full w-full object-cover" autoPlay muted playsInline/>
        : <img src={source.href} alt={source.name} className="h-full w-full object-cover"/>}
    </div>}
  </div>;
}

