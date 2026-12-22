import { useState } from 'react';
import type { EditorSnapshot } from '../../main/state';
import { appendReferenceWealth, type WealthReferenceMode } from '../../shared/referenceWealth';
import type { Project } from '../../shared/types';

export function ReferenceWealthPanel({ project, zh, onSnapshotApplied, onNotify }: {
  project: Project; zh: boolean;
  onSnapshotApplied?: (snapshot: EditorSnapshot, clipId?: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const [host, setHost] = useState('');
  const [mode,setMode]=useState<WealthReferenceMode>('sample');
  const minSeconds=mode==='full'?30:12;
  const choose=(m:WealthReferenceMode)=>{setMode(m);setHost('');setError('');};
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const apply = async () => {
    setBusy(true);
    setError('');
    try {
      const snapshot = await window.vectrail.getSnapshot();
      const next = appendReferenceWealth(snapshot.project, host, evidence || undefined, zh, mode);
      const applied = await window.vectrail.mutateProject(next.project);
      onSnapshotApplied?.(applied, next.firstClipId);
      onNotify?.(zh ? '数据讲解已添加到时间线，可单独改圆形画中画、证据卡、公式和字幕。'
        : 'Data explainer appended. Presenter, evidence, formula, and captions remain editable.');
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };
  return <div className="space-y-2 p-2">
    <div className="text-xs font-semibold">{zh ? '数据讲解：证据板 + 圆形画中画' : 'Data explainer: evidence + circle PiP'}</div>
    <div className="grid grid-cols-2 gap-1">
      <button className="vt-btn p-1 text-xs" type="button" aria-pressed={mode==='sample'} onClick={()=>choose('sample')}>{zh?'12 秒示范':'12-second sample'}</button>
      <button className="vt-btn p-1 text-xs" type="button" aria-pressed={mode==='full'} onClick={()=>choose('full')}>{zh?'30 秒成套':'30-second template'}</button>
    </div>
    {mode==='full'&&<p className="text-[10px]">{zh?'开场 → 证据 → 对比 → 公式 → 结论。样例数字和字幕可替换。':'Hook → evidence → compare → formula → conclusion. Replace the example data and captions.'}</p>}
    <div className="relative overflow-hidden rounded px-2 py-4 text-[11px] text-white" style={{ aspectRatio: '16/9', background: '#182330' }}>
      <span className="absolute rounded px-2 py-1" style={{ left: '10%', top: '35%', background: '#304bb2' }}>
        {zh ? '总价 ÷ 时长 = 每秒成本' : 'Total ÷ time = cost per second'}
      </span>
      <span className="absolute block rounded-full border-2 border-white bg-slate-600" style={{ width: '22%', aspectRatio: '1', right: '2%', top: '20%' }} />
      <span className="absolute bottom-2 left-0 right-0 text-center">{zh ? '数据和口播字幕分离' : 'Separate data and captions'}</span>
    </div>
    <label className="block text-xs">{zh ? `口播素材（至少 ${minSeconds} 秒）` : `Presenter (≥${minSeconds}s)`}
      <select className="vt-input w-full" value={host} onChange={(e) => setHost(e.currentTarget.value)}>
        <option value="">{zh ? '选择已导入素材' : 'Choose imported media'}</option>
        {project.assets.filter((a) => a.kind === 'video' && a.duration >= minSeconds).map((a) =>
          <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
    <label className="block text-xs">{zh ? '证据图片（可选）' : 'Evidence image (optional)'}
      <select className="vt-input w-full" value={evidence} onChange={(e) => setEvidence(e.currentTarget.value)}>
        <option value="">{zh ? '暂用证据占位文字' : 'Use text placeholder'}</option>
        {project.assets.filter((a) => a.kind === 'image').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
    <button className="vt-btn p-1 w-full" type="button" disabled={busy || !host} onClick={() => void apply()}>
      {zh ? '套用到时间线末尾' : 'Append to timeline'}
    </button>
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
  </div>;
}

