import { jackColumnGeometry, type JackOptions } from '../../shared/referenceJack';

export function JackResourcePreview({ kind, title, leftLabel, rightLabel, thirdLabel,
  leftValue, rightValue, presenterAssetId, compact = false, zh = true }:
  JackOptions & { compact?: boolean; zh?: boolean }) {
  const flow = kind === 'flow';
  const fallback = (value: string | undefined, d: string, limit = 18) => Array.from(value?.trim() || d).slice(0, limit).join('');
  const number = (value: number | undefined, d: number) => Number.isFinite(value) ? Math.max(0, Math.min(99999999, value!)) : d;
  const fm = (v: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(v);
  const a = number(leftValue, 64), b = number(rightValue, 88);
  const { baseline, leftHeight, rightHeight } = jackColumnGeometry(a, b);
  const leftY = 480 * (baseline-leftHeight-.018), rightY = 480 * (baseline-rightHeight-.018);
  const midY = (leftY+rightY)/2;
  const delta = b-a;
  const deltaLabel = delta===0 ? '0' : (delta>0 ? '+' : '−')+fm(Math.abs(delta));
  const pip = (cx: number, cy: number, round: boolean) => presenterAssetId && <g aria-hidden="true">
    {round
      ? <circle cx={cx} cy={cy} r="26" fill="#344456" stroke="white" strokeWidth="2" />
      : <rect x={cx-26} y={cy-31} width="52" height="62" rx="5" fill="#344456" stroke="white" strokeWidth="2" />}
    <circle cx={cx} cy={cy-8} r="8" fill="#b5ccdb" />
    <path d={`M${cx-15} ${cy+13} Q${cx} ${cy-5} ${cx+15} ${cy+13} Z`} fill="#b5ccdb" />
  </g>;
  const bar = (x: number, h: number, colors: string[]) => {
    const segment = 480*h/4, gap=Math.min(1.92,segment*.22);
    return colors.map((c,i)=><rect key={c} x={x-36.045} y={480*baseline-segment*(i+1)+gap/2}
      width="72.09" height={Math.max(0,segment-gap)} fill={c} />);
  };
  const header = fallback(title, flow ? (zh ? '三个角色，两步走' : 'Three roles, two steps') : (zh ? '一眼看懂差距' : 'See the difference'), 24);
  const font = (s: string, cap: number, area: number) => Math.min(cap, area/Math.max(1,[...s].reduce((n,ch)=>n+(/[^\x00-\xff]/.test(ch)?1:.61),0)));
  const role = (x: number, y: number, id: string, label: string, fill: string, edge: string) => <g>
    <rect x={x-49} y={y-42} width="101" height="88" fill="#c9d4e5" />
    <rect x={x-51} y={y-44} width="101" height="88" fill={fill} stroke={edge} strokeWidth="2" />
    <text x={x} y={y-19} fill={edge} fontSize="12">{id}</text>
    <text x={x} y={y+16} fill="#142031" fontSize={font(label,19,84)}>{label}</text>
  </g>;
  return <svg viewBox="0 0 270 480" role="img" aria-label={header}
    className={compact ? 'mx-auto block h-28 w-full' : 'mx-auto block h-48 w-full'}
    preserveAspectRatio="xMidYMid meet"
    fontFamily="'Microsoft YaHei', 'Segoe UI', sans-serif" fontWeight="700"
    textAnchor="middle" dominantBaseline="central">
    {flow ? <>
      <rect width="270" height="480" fill="#fbfaf7" />
      <text x="135" y="63" fill="#142031" fontSize={font(header,26,231)}>{header}</text>
      <path d="M124 341H142 M199 286V226" stroke="#285ca8" strokeWidth="1.8" fill="none"/>
      <path d="m138 337 7 4-7 4m57-116 4-7 4 7" fill="#285ca8"/>
      {role(71,341,'01',fallback(leftLabel,zh?'发起方':'Requestor'),'#eff5ff','#265ca7')}
      {role(199,341,'02',fallback(rightLabel,zh?'执行方':'Operator'),'#f1f7fe','#28687b')}
      {role(199,178,'03',fallback(thirdLabel,zh?'接收方':'Recipient'),'#edf8f1','#237450')}
      {pip(71,178,true)}
    </> : <>
      <rect width="135" height="480" fill="#3e339a" />
      <rect x="135" width="135" height="480" fill="#116953" />
      <path d="M0 389H135V480H0Z" fill="#302572" />
      <path d="M135 389H270V480H135Z" fill="#10523f" />
      <text x="135" y="58" fill="#fff7dd" fontSize={font(header,28,231)}>{header}</text>
      <path d="M19 389H251" stroke="#cee4dc" strokeWidth="1.4" />
      {bar(68,leftHeight,['#5f56b8','#8173db','#aa9af3','#dad0ff'])}
      {bar(202,rightHeight,['#338a6a','#55ad84','#83ca9d','#caf0cc'])}
      <path d={`M68 ${leftY}L202 ${rightY}`} stroke="#fff7dd" strokeWidth="1.4" />
      <circle cx="68" cy={leftY} r="1.7" fill="#fff7dd" />
      <circle cx="202" cy={rightY} r="1.7" fill="#fff7dd" />
      <g fontFamily="Georgia, serif" fill="#fff7dd">
        <text x="68" y={leftY-28} fontSize={font(fm(a),31,98)}>{fm(a)}</text>
        <text x="202" y={rightY-28} fontSize={font(fm(b),31,98)}>{fm(b)}</text>
      </g>
      <rect x="105" y={midY-12} width="60" height="24" rx="9" fill="#171940"/>
      <text x="135" y={midY} fontSize={font(deltaLabel,16,53)} fill="white">{deltaLabel}</text>
      <text x="68" y="430" fontSize={font(fallback(leftLabel,zh?'方案 A':'OPTION A'),20,107)} fill="white">{fallback(leftLabel,zh?'方案 A':'OPTION A')}</text>
      <text x="202" y="430" fontSize={font(fallback(rightLabel,zh?'方案 B':'OPTION B'),20,107)} fill="white">{fallback(rightLabel,zh?'方案 B':'OPTION B')}</text>
      {pip(135,138,false)}
    </>}
  </svg>;
}
