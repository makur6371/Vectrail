import { getOpenDesignPreset, defaultOpenDesignTheme } from '../../shared/openDesignPresets';
import { getTalkingHeadLayout } from '../../shared/talkingHeadLayoutPresets';
import { TalkingHeadLayoutPreview } from './TalkingHeadLayoutPreview';
import { useId, type CSSProperties } from 'react';
import { DataExplainerPreview } from './DataExplainerPreview';
import { JackResourcePreview } from './JackResourcePreview';
import { PIKA_ID, pikaScene, pikaScroll } from '../../shared/referencePika';
import { normalizeReferenceTitle, type ReferenceTitleVariant } from '../../shared/referenceLaunchEffects';

export type ResourcePreviewPreset = {
  id: string;
  category: 'sound' | 'background' | 'caption' | 'transition' | 'pip' | 'motion' | 'graphic';
  titleZh: string;
  titleEn: string;
};

export type ResourcePreviewValues = {
  duration?: number; primary?: string; secondary?: string; title?: string; unit?: string;
  subtitle?: string; leftValue?:number; rightValue?:number; secondAssetId?:string; assetId?:string; size?: number; x?: number; y?: number;
};

const limit = (value: number | undefined, low: number, high: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : fallback;
const sampleText = (value: string | undefined, limit: number) => Array.from(value?.trim() ?? '').slice(0, limit).join('');

const previewStyles = `
  @keyframes vr-lib-dissolve { 0%,26%,100%{opacity:0} 58%,83%{opacity:1} }
  @keyframes vr-lib-dip { 0%,26%,100%{opacity:0} 42%{opacity:1;filter:brightness(0)} 56%,83%{opacity:1;filter:none} }
  @keyframes vr-lib-flash { 0%,26%,100%{opacity:0} 40%{opacity:1;filter:brightness(3)} 56%,83%{opacity:1;filter:none} }
  @keyframes vr-lib-slide-x { 0%,26%{transform:translateX(100%)} 58%,83%{transform:translateX(0)} 100%{transform:translateX(-100%)} }
  @keyframes vr-lib-slide-y { 0%,26%{transform:translateY(100%)} 58%,83%{transform:translateY(0)} 100%{transform:translateY(-100%)} }
  @keyframes vr-lib-whip { 0%,26%,100%{opacity:0;transform:translateX(25%);filter:blur(9px)} 53%,83%{opacity:1;transform:translateX(0);filter:none} }
  @keyframes vr-lib-wipe { 0%,26%,100%{clip-path:inset(0 100% 0 0)} 58%,83%{clip-path:inset(0)} }
  @keyframes vr-lib-iris { 0%,26%,100%{clip-path:circle(0%)} 58%,83%{clip-path:circle(74%)} }
  @keyframes vr-lib-in { 0%,26%,100%{opacity:0;transform:scale(.68)} 58%,83%{opacity:1;transform:scale(1)} }
  @keyframes vr-lib-out { 0%,26%,100%{opacity:0;transform:scale(1.35)} 58%,83%{opacity:1;transform:scale(1)} }
  @keyframes vr-lib-fade-up { 0%,15%,100%{opacity:0;transform:translateY(14px)} 42%,87%{opacity:1;transform:translateY(0)} }
  @keyframes vr-lib-grid { from{transform:translateY(0)} to{transform:translateY(20px)} }
  @keyframes vr-lib-ring { 0%,18%,100%{opacity:.35;transform:scale(.74)} 52%,83%{opacity:1;transform:scale(1.06)} }
  @keyframes vr-lib-focus { 0%,25%,100%{stroke:transparent} 46%,75%{stroke:#ffe486} }
  @media (prefers-reduced-motion: reduce){ .vr-lib-animated{animation:none!important} }
`;

const transitions: Record<string, string> = {
  dissolve:'dissolve', fade:'dissolve', dipToBlack:'dip', flashWhite:'flash', wipe:'wipe',
  slideLeft:'slide-x', slideUp:'slide-y', whipPan:'whip', circleIris:'iris', zoomIn:'in', zoomOut:'out',
};

export function PikaGalleryPreview({values,compact=false,portrait}: {values?:ResourcePreviewValues;compact?:boolean;portrait?:{href:string;video:boolean}}) {
  const {shapes,labels}=pikaScene(values?.unit==='lighting'?'lighting':'camera',values?.title,values?.subtitle);
  const label=(b:typeof labels[number],i:number)=> <text key={i} x={b.x} y={b.y} fill={b.fill} textAnchor="middle" dominantBaseline="central" fontSize={b.size} fontWeight={b.stroke?800:500}
    stroke={b.stroke?'#171415':undefined} strokeWidth={b.stroke?4:undefined} paintOrder="stroke">{b.text}</text>;
  const render=(b:typeof shapes[number],i:number)=> {
    if(portrait && b.x>=56&&b.x+b.w<=296&&b.y>=48&&b.y+b.h<=429&&!b.roll&&!b.portrait) return null;
    if(portrait && b.portrait) return <foreignObject key={i} x={b.x} y={b.y} width={b.w} height={b.h}>{portrait.video
      ? <video autoPlay muted loop playsInline src={portrait.href} style={{width:'100%',height:'100%',objectFit:'contain',borderRadius:9,background:'#b59e88'}}/>
      : <img src={portrait.href} alt="" style={{width:'100%',height:'100%',objectFit:'contain',borderRadius:9,background:'#b59e88'}}/>}</foreignObject>;
    return <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx={b.r} fill={b.fill} opacity={b.opacity}>
      {!compact&&b.roll&&<animateTransform attributeName="transform" type="translate" from="0 0" to={'0 -'+pikaScroll} dur={Math.max(1,values?.duration??5)+'s'} repeatCount="indefinite"/>}</rect>;
  };
  return <svg viewBox="0 0 960 540" className="block h-auto w-full" role="img" aria-label="Scrolling tutorial gallery">
    {render(shapes[0],0)}{labels.filter(b=>b.text.startsWith('·')).map(label)}
    {shapes.slice(1).map(render)}{labels.filter(b=>!b.text.startsWith('·')).map(label)}
  </svg>;
}

export function ResourcePreview({ preset, zh, compact = false, values, hideMediaDemo = false }: {
  preset: ResourcePreviewPreset; zh: boolean; compact?: boolean;
  values?: ResourcePreviewValues; hideMediaDemo?: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const { id, category } = preset;
  const name = zh ? preset.titleZh : preset.titleEn;
  const match = (pattern: RegExp) => pattern.test(id + ' ' + preset.titleEn + ' ' + preset.titleZh);
  const label = (cn: string, en: string) => zh ? cn : en;
  const adjustedTiming = category === 'transition' || (category === 'motion' && ['fade_up','fade_in','slide_in'].includes(id));
  const duration = limit(values?.duration, .04, 2, .3);
  const animate = (mode: string, seconds = 3.4): CSSProperties => ({
    animation: compact ? undefined : 'vr-lib-' + mode + ' ' + (adjustedTiming && values ? Math.max(1.4,duration/.32).toFixed(2) : seconds) + 's ease-in-out infinite',
    transformBox: 'view-box', transformOrigin: 'center',
  });
  const fog = uid + '-fog';
  const second = uid + '-second';
  const people = uid + '-people';
  const clipMedia = uid + '-pip';
  const gridFill = uid + '-grid';
  const circle = !match(/rect|square|矩形|方形/i);
  const twoGrids = match(/dual|mirror|double|双透视|镜像/i);
  if (getOpenDesignPreset(id)) {
    const {tokens}=defaultOpenDesignTheme(id);
    return <div className="aspect-video flex flex-col justify-center rounded p-2 overflow-hidden" style={{background:tokens.background,color:tokens.text,border:'1px solid '+tokens.border}}>
      <span className="text-[10px]" style={{color:tokens.muted}}>OpenDesign · Code Motion</span>
      <strong className="truncate text-xs">{name}</strong>
      <div className="flex gap-1 py-1">{[tokens.accent,tokens.accentSecondary,tokens.surface].map((color,i)=><span key={i} className="h-1.5 w-5 rounded" style={{background:color,border:'1px solid '+tokens.border}}/>)}</div>
      <span className="text-[9px]" style={{color:tokens.muted}}>{zh?'主题示意 · 选择后实际渲染':'Palette sample · select for rendered preview'}</span>
    </div>;
  }
  if(getTalkingHeadLayout(id)) return <TalkingHeadLayoutPreview id={id} zh={zh} compact={compact} values={values}/>;
  if (id === 'data_explainer') return <DataExplainerPreview options={{}} compact zh={zh}/>;
  if (id === 'jack_split_bars' || id === 'jack_flow') return <JackResourcePreview compact={compact} zh={zh} kind={id==='jack_flow'?'flow':'split-bars'} title={values?.title} leftLabel={values?.subtitle} rightLabel={values?.unit} thirdLabel={values?.secondAssetId} leftValue={values?.leftValue} rightValue={values?.rightValue} presenterAssetId={values?.assetId}/>;
  if (id === PIKA_ID) return <PikaGalleryPreview values={values} compact={compact}/>;
  const singleGrid = !twoGrids && match(/single|perspective|floor|透视/i);
  const gridScene = match(/grid|网格|flat|平面|透视/i);
  const caption3D = match(/3d|extrud|立体/i) || ['version', 'price', 'short'].includes(id);
  const pillCaption = id === 'viralPill';
  const captionLite = id === 'varietyYellow' || id === 'neonGlow';
  const serifCaption = id === 'layeredSerif';
  const motionFocus = id === 'recording_focus';
  const captionExample = id === 'keyword' ? label('这句话有一个','Here is ') : label('把画面讲明白','Make the picture tell the story');
  const keyword = sampleText(values?.title?.split(/[,，、；;]/u)[0], 10) || label('重点','KEY WORD');
  const captionSize = limit(values?.size, 14, 160, 64) / 64 * (captionLite || serifCaption ? 18 : 15);
  const titleVariant = ['version','price','short'].includes(id) ? id as ReferenceTitleVariant : undefined;
  const titleOptions = titleVariant ? normalizeReferenceTitle({
    variant: titleVariant, title: values?.title, unit: values?.unit, face: values?.primary, extrusion: values?.secondary,
  }) : undefined;
  const titleFace = titleOptions?.face ?? '#8ae5cb';
  const titleExtrusion = titleOptions?.extrusion ?? '#084c47';
  const titleText = titleOptions ? titleOptions.title + (titleVariant === 'price' && titleOptions.unit ? ' ' + titleOptions.unit : '') : label('立体字幕','3D TYPE');
  const graphicTitle = sampleText(values?.title, 26);
  const pointerColor = values?.primary ?? '#9bedca';
  const pipBorder = values?.primary ?? '#e3f5f3';
  const pipW = limit(values?.size, .05, .65, circle ? 62/320 : 75/320) * 320;
  const pipH = circle ? pipW : pipW * 9/16;
  const pipX = limit(values?.x, .05, .95, .8)*320;
  const pipY = limit(values?.y, .05, .95, 52/180)*180;
  const pipMask = circle ? <circle cx={pipX} cy={pipY} r={pipW/2}/> :
    <rect x={pipX-pipW/2} y={pipY-pipH/2} width={pipW} height={pipH} rx="5"/>;
  const promo = id === 'pointer' || match(/ring|target|定位|指标/i);
  const cardComparison = match(/compar|对比/i);
  const transition = Object.entries(transitions).find(([k]) => id.toLowerCase().endsWith(k.toLowerCase()))?.[1] ?? 'dissolve';

  return (
    <figure key={id} className="m-0 min-w-0 w-full" data-testid={compact ? undefined : 'resource-sample-preview'}>
      {!compact && <style>{previewStyles}</style>}
      <svg className="block w-full overflow-hidden rounded" style={{ aspectRatio: '16/9', background: '#101a23' }}
        viewBox="0 0 320 180" role={compact ? undefined : 'img'} aria-hidden={compact || undefined}
        aria-label={compact ? undefined : label('示例预览：', 'Sample preview: ') + name}>
        <defs>
          <linearGradient id={fog} x1="0" x2="1" y1="0" y2="1"><stop stopColor="#334d64"/><stop offset="1" stopColor="#111f2a"/></linearGradient>
          <linearGradient id={second} x1="0" x2="1" y1="0" y2="1"><stop stopColor="#c57f62"/><stop offset="1" stopColor="#53283d"/></linearGradient>
          <linearGradient id={people}><stop stopColor="#abd9d2"/><stop offset="1" stopColor="#536e95"/></linearGradient>
          <clipPath id={clipMedia}>{pipMask}</clipPath>
          <pattern id={gridFill} width="20" height="20" patternUnits="userSpaceOnUse"><path d="M0 0H20M0 0V20" stroke="#829eac" strokeWidth="1" opacity=".72"/></pattern>
        </defs>

        {(category === 'transition' || category === 'pip' || category === 'caption') && <>
          <rect width="320" height="180" fill={'url(#' + fog + ')'}/>
          <circle cx="84" cy="49" r="18" fill="#d1aa7e" opacity=".72"/>
          <path d="M0 141L73 91l46 25 42-40 82 47 77-34v91H0Z" fill="#496272"/>
          <path d="M0 150l85-27 53 11 74-23 108 28v41H0Z" fill="#233c48"/>
          <path d="M0 162q100-25 159-10t161-8v36H0Z" fill="#112530"/>
        </>}

        {category === 'transition' && <>
          <text x="28" y="36" fill="white" fontSize="13" fontWeight="700">{label('镜头 A', 'SHOT A')}</text>
          <g className="vr-lib-animated" style={animate(transition)}>
            <rect width="320" height="180" x={compact ? '50%' : 0} fill={'url(#' + second + ')'}/>
            <circle cx="243" cy="59" r="26" fill="#fad0a4" opacity=".78"/>
            <path d="M160 139l42-28 28 12 38-25 52 39v43H160Z" fill="#6e3949"/>
            <text x="292" y="36" textAnchor="end" fill="white" fontSize="13" fontWeight="700">{label('镜头 B', 'SHOT B')}</text>
          </g>
        </>}

        {category === 'pip' && <>
          <rect x="23" y="26" width="99" height="26" rx="5" fill="#0d1c26" opacity=".9"/>
          <text x="72" y="43" textAnchor="middle" fill="#d7e8ef" fontSize="11">{label('主画面', 'MAIN FRAME')}</text>
          {!hideMediaDemo && <>
            <g clipPath={'url(#' + clipMedia + ')'}>
              <rect x={pipX-pipW/2} y={pipY-pipH/2} width={pipW} height={pipH} fill={'url(#' + people + ')'}/>
              <circle cx={pipX} cy={pipY-pipH*.1} r={pipH*.16} fill="#273a50"/>
              <ellipse cx={pipX} cy={pipY+pipH*.4} rx={pipW*.35} ry={pipH*.26} fill="#273a50"/>
            </g>
            <g fill="none" stroke={pipBorder} strokeWidth="2">{pipMask}</g>
          </>}
        </>}

        {(category === 'caption' || (category === 'graphic' && caption3D)) && (caption3D ? <>
          <path d="M115 124q2-15 18-20l11-4h26l12 5 19 19v56h-86Z" fill="#132530"/>
          <circle cx="156" cy="86" r="17" fill="#132530"/>
          <g fontSize={Math.min(46, 360 / Math.max(1,Array.from(titleText).length))} fontWeight="900"
            textAnchor="middle" className="vr-lib-animated" style={animate('fade-up')}>
            <text x="165" y="115" fill={titleExtrusion}>{titleText}</text>
            <text x="160" y="110" fill={titleFace} stroke="#e5f4e9" strokeWidth=".6">{titleText}</text>
          </g>
        </> : <>
          <rect x="36" y="130" width="248" height="30" rx={pillCaption ? 15 : 5}
            fill={pillCaption ? '#9f2852' : id === 'editorialMix' ? '#e5dfcf' : '#0c1217'} opacity={captionLite || serifCaption ? 0 : .86}/>
          <text x="160" y="150" textAnchor="middle"
            fill={id === 'varietyYellow' ? '#ffe259' : id === 'neonGlow' ? '#8bfff0' : id === 'editorialMix' ? '#252c36' : 'white'}
            fontFamily={serifCaption ? 'Georgia, serif' : undefined} fontSize={captionSize}
            fontWeight={serifCaption ? 600 : 800} style={id === 'neonGlow' ? { filter: 'drop-shadow(0 0 4px #20cabe)' } : undefined}>
            {captionExample}{id === 'keyword' && <tspan className="vr-lib-animated" style={animate('focus')} fill="white" stroke={compact ? "#ffe486" : "transparent"} strokeWidth="1.3" paintOrder="stroke fill">{keyword}</tspan>}
          </text>
        </>)}

        {category === 'background' && <>
          <rect width="320" height="180" fill={gridScene ? '#0d161d' : '#18232c'}/>
          {gridScene && !singleGrid && !twoGrids &&
            <g className="vr-lib-animated" style={animate('grid',2.1)}><rect y="-20" width="320" height="210" fill={'url(#' + gridFill + ')'}/></g>}
          {(singleGrid || twoGrids) && [false, ...(twoGrids ? [true] : [])].map(top => <g key={String(top)} opacity=".72" transform={top ? 'translate(0 180) scale(1 -1)' : undefined}>
            {Array.from({length:13}, (_, i) => <line key={i} x1={100+i*10} y1="108" x2={-60+i*37} y2="180" stroke="#6b818b"/>)}
            {[110,116,124,135,149,166,179].map((y, i) => <line key={y} x1="0" y1={y} x2="320" y2={y} stroke="#7d8d95" opacity={.33+i*.1}/>)}
          </g>)}
          {id === 'warm_room' && <><rect width="320" height="180" fill="#533a34"/><rect x="31" y="25" width="65" height="96" rx="3" fill="#b47e56"/><rect x="110" y="31" width="135" height="78" rx="7" fill="#79564a"/><circle cx="247" cy="69" r="27" fill="#f3ba64" opacity=".85"/><path d="M0 131h320v49H0Z" fill="#36272e"/><path d="M24 46h75m-72 24h71m-72 23h70" stroke="#4b352f" strokeWidth="3"/></>}
          {id === 'checker' && <><rect width="320" height="180" fill="#d5d3cd"/>{Array.from({length:32}, (_, i) => <rect key={i} x={(i%8)*40} y={Math.floor(i/8)*45} width="40" height="45" fill={(i+Math.floor(i/8))%2 ? '#9b9d9b' : '#d5d3cd'}/>)}</>}
          {id === 'dark_repeat' && <>{Array.from({length:36}, (_,i)=><circle key={i} cx={12+(i%9)*38} cy={14+Math.floor(i/9)*48} r="12" stroke="#354952" fill="none" opacity=".66"/>)}</>}
          {id === 'comic_radial' && <><rect width="320" height="180" fill="#e0b786"/>{Array.from({length:26}, (_,i)=><path key={i} d="M156 132 164 132 160 258Z" transform={'rotate('+(i*360/26)+' 160 90)'} fill="#805344" opacity=".66"/>)}</>}
          {id === 'solid' && <rect width="320" height="180" fill="#293f49"/>}
          {!gridScene && !['warm_room','checker','dark_repeat','comic_radial','solid'].includes(id) && <text x="160" y="98" textAnchor="middle" fontSize="19" fill="#d9e8e9">{name}</text>}
        </>}

        {category === 'motion' && <>
          <rect width="320" height="180" fill="#10252a"/>
          {motionFocus ? <>
            <rect x="38" y="37" width="244" height="107" rx="8" fill="#314958"/>
            <path d="M55 59h211 M55 79h211 M55 99h211 M55 119h211" stroke="#1e3546" strokeWidth="8"/>
            {!hideMediaDemo && <rect className="vr-lib-animated" style={animate('ring')} x="104" y="69" width="111" height="41" fill="none" rx="4" stroke={values?.primary ?? '#abe8c9'} strokeWidth="3"/>}
          </> : promo ? <>
            <circle cx="153" cy="90" r="43" fill="none" stroke={pointerColor} opacity=".5" strokeWidth="1"/>
            <g className="vr-lib-animated" style={animate('ring')}><circle cx="153" cy="90" r="30" fill="none" stroke={pointerColor} strokeWidth="2"/><path d="M153 51v15m0 48v15M113 90h15m49 0h15" stroke={pointerColor} strokeWidth="2"/></g>
            <text x="206" y="86" fill="#e7f4f1" fontSize="12">{graphicTitle || label('指标变化','Trend')}</text>
            <text x="206" y="104" fill={pointerColor} fontSize="14" fontWeight="700">{sampleText(values?.subtitle, 14) || '+24%'}</text>
          </> : <g className="vr-lib-animated" style={animate(match(/slide|推入/i) ? 'slide-x' : match(/fade[_ -]?in|淡入/i) ? 'dissolve' : 'fade-up')}>
            <rect x="54" y="45" width="212" height="90" rx="9" fill="#21484b"/>
            <rect x="67" y="62" width="5" height="56" rx="2" fill="#85e0bc"/>
            <text x="84" y="92" fill="#e6f4f2" fontSize="17" fontWeight="700">{label('片段入场','Layer entrance')}</text>
            <path d="M84 104h127" stroke="#628884" strokeWidth="3"/>
          </g>}
        </>}

        {id==='proof_board' && <>
          <rect width="320" height="180" fill="#e8dfd1"/>
          <text x="160" y="21" textAnchor="middle" fontSize="12" fill="#423b32" fontWeight="700">{label('原片精剪对照','BEFORE / AFTER')}</text>
          <text x="90" y="45" textAnchor="middle" fill="#423b32" fontSize="9">{label('原始口播','ORIGINAL')}</text>
          <text x="212" y="33" textAnchor="middle" fill="#423b32" fontSize="9">{label('精剪成片','EDITED')}</text>
          <rect x="53" y="51" width="75" height="73" rx="5" fill="#f7f3ea" stroke="#b3a797" strokeWidth="2"/>
          <rect x="150" y="39" width="123" height="85" rx="5" fill="#323841" stroke="#f7f3ea" strokeWidth="2"/>
          <rect x="53" y="139" width="220" height="29" rx="3" fill="#2d3035"/>
          {[0,1,2].map(i=><rect key={i} x={65+i*18} y={144+i*6} width={155-i*11} height="3" fill={i%2?"#9eac9b":"#bb795b"} opacity=".85"/>)}
          <path d="M89 71 a10 10 0 1 1 0 20 a10 10 0 1 1 0 -20" fill="#899287"/><rect x="72" y="96" width="35" height="18" rx="7" fill="#899287"/>
          <text x="212" y="82" fill="#e8dfd1" textAnchor="middle" fontSize="12">{label('精剪画面','EDIT')}</text>
        </>}
        {(category === 'graphic' && !caption3D && id!=='proof_board' || category === 'pip' && cardComparison) && <>
          <rect width="320" height="180" fill="#171d27"/>
          <g className="vr-lib-animated" style={animate('fade-up')}>
            <rect x="28" y="32" width="264" height="116" rx="8" fill="#2c3548"/>
            {cardComparison && graphicTitle ? <text x="160" y="51" textAnchor="middle" fill="#f3eaf0" fontSize="12">{graphicTitle}</text> : <rect x="42" y="44" width="37" height="4" fill="#ee8b75" rx="2"/>}
            {cardComparison ? <>
              <rect x="43" y="58" width="110" height="65" rx="4" fill="#44556b"/><rect x="167" y="58" width="110" height="65" rx="4" fill="#42746a"/>
              <text x="98" y="98" textAnchor="middle" fill="#e4ecef" fontSize="14">{label('原片','BEFORE')}</text>
              <text x="222" y="98" textAnchor="middle" fill="#e4ecef" fontSize="14">{label('套用后','AFTER')}</text>
            </> : <>
              <text x="47" y="73" fill="#f3eaf0" fontSize="17" fontWeight="700">{graphicTitle || label('01 · 关键数据','01 · Key takeaway')}</text>
              <rect x="47" y="88" width="178" height="9" rx="4" fill="#627a92"/>
              <rect x="47" y="104" width="108" height="9" rx="4" fill="#81b4ac"/>
              <rect x="47" y="120" width="136" height="9" rx="4" fill="#e5a582"/>
            </>}
          </g>
        </>}

        {category === 'sound' && <>
          <rect width="320" height="180" fill="#162630"/>
          <path d="M39 90h242" stroke="#405b67"/>
          {Array.from({length:29}, (_, i) => {
            const height = 7 + Math.round((1 - Math.abs(i - 14)/18) * ((i * 17) % 46));
            return <rect key={i} x={46 + i*8} y={90-height/2} width="4" height={height} rx="2" fill={i%3===0 ? '#8edfd6' : '#597e97'}/>;
          })}
          <text x="160" y="134" textAnchor="middle" fill="#bacbd0" fontSize="12">{label('音效 · 可试听','Sound · audition available')}</text>
        </>}
      </svg>
      {!compact && <figcaption className="mt-1 flex items-center justify-between gap-3 text-[11px]" style={{ color:'var(--text-dim)' }}>
        <span className="truncate">{name}</span><span className="shrink-0">{label('效果示意 · 以素材与成片为准','Illustration · final appearance depends on media')}</span>
      </figcaption>}
    </figure>
  );
}
