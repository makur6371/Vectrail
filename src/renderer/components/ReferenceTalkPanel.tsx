import { useState } from 'react';
import type { EditorSnapshot } from '../../main/state';
import { appendReferenceTalk, type TalkReferenceMode } from '../../shared/referenceTalk';
import type { Project } from '../../shared/types';

export function ReferenceTalkPanel({ project, zh, onSnapshotApplied, onNotify }: {
  project: Project; zh: boolean;
  onSnapshotApplied?: (snapshot: EditorSnapshot, clipId?: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const [host, setHost] = useState('');
  const [mode,setMode]=useState<TalkReferenceMode>('comparison');
  const minSeconds=mode==='full'?30:10;
  const choose=(m:TalkReferenceMode)=>{setMode(m);setHost('');setError('');};
  const [timeline, setTimeline] = useState('');
  const [insert, setInsert] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const images = project.assets.filter((a) => a.kind === 'image');
  const apply = async () => {
    setBusy(true);
    setError('');
    try {
      const snapshot = await window.vectrail.getSnapshot();
      const next = appendReferenceTalk(snapshot.project, host, timeline || undefined, insert || undefined, zh, mode);
      const applied = await window.vectrail.mutateProject(next.project);
      onSnapshotApplied?.(applied, next.firstClipId);
      onNotify?.(mode==='full'?(zh?'30 秒竖屏口播模板已落轨，素材与字幕可分别编辑。':'30-second portrait cut appended.')
        :(zh ? '竖屏口播对比已添加，两侧画面独立，同一条口播音轨。'
        : 'Portrait A/B added with separate video and one voice track.'));
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };
  return <div className="space-y-2 p-2">
    <div className="text-xs font-semibold">{zh ? '竖屏口播：同句 A/B 对比' : 'Portrait speech: same-take A/B'}</div>
    <div className="grid grid-cols-2 gap-1">
      <button className="vt-btn p-1 text-xs" type="button" aria-pressed={mode==='comparison'} onClick={()=>choose('comparison')}>{zh?'10 秒 A/B 教学':'10-second A/B'}</button>
      <button className="vt-btn p-1 text-xs" type="button" aria-pressed={mode==='full'} onClick={()=>choose('full')}>{zh?'30 秒竖屏成套':'30-second portrait cut'}</button>
    </div>
    {mode==='full'?<p className="text-[10px]">{zh?'钩子 → 交代 → 插片 → 证据 → 结论。正式竖屏，不带示意时间线。':'Hook → setup → insert → evidence → conclusion. No comparison timeline in the finished portrait cut.'}</p>:<div className="mx-auto max-w-28 overflow-hidden rounded bg-neutral-950 text-center text-[10px] text-white" style={{ aspectRatio: '9/16' }}>
      <div className="grid grid-cols-2 gap-0.5" style={{ height: '57%' }}>
        <div className="grid content-between bg-neutral-700 pb-3 text-yellow-300"><span>{zh ? '包装' : 'Polished'}</span><span>{zh ? '关键词' : 'Key word'}</span></div>
        <div className="grid content-between bg-neutral-700 pb-3"><span className="text-yellow-300">{zh ? '基础' : 'Baseline'}</span><span>{zh ? '普通字幕' : 'Plain caption'}</span></div>
      </div>
      <div className="mt-1 rounded bg-neutral-800 p-2 text-neutral-300">{zh ? '下方：时间线画面' : 'Below: timeline'}</div>
    </div>}
    <label className="block text-xs">{zh ? `口播素材（建议竖屏，至少 ${minSeconds} 秒）` : `Presenter (portrait preferred, ≥${minSeconds}s)`}
      <select className="vt-input w-full" value={host} onChange={(e) => setHost(e.currentTarget.value)}>
        <option value="">{zh ? '选择已导入素材' : 'Choose imported media'}</option>
        {project.assets.filter((a) => a.kind === 'video' && a.duration >= minSeconds).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
    <label className="block text-xs">{mode==='full'?(zh?'证据图片（可选）':'Evidence image (optional)'):(zh ? '时间线截图（可选）' : 'Timeline screenshot (optional)')}
      <select className="vt-input w-full" value={timeline} onChange={(e) => setTimeline(e.currentTarget.value)}>
        <option value="">{mode==='full'?(zh?'不加入证据图':'No evidence image'):(zh ? '使用时间线占位' : 'Use timeline placeholder')}</option>
        {images.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
    <label className="block text-xs">{mode==='full'?(zh?'实拍/实测插图（可选）':'Proof insert image (optional)'):(zh ? '左侧中段插图（可选）' : 'Midway left insert (optional)')}
      <select className="vt-input w-full" value={insert} onChange={(e) => setInsert(e.currentTarget.value)}>
        <option value="">{zh ? '保留讲述者' : 'Keep presenter'}</option>
        {images.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
    <button className="vt-btn p-1 w-full" type="button" disabled={busy || !host} onClick={() => void apply()}>
      {zh ? '套用到时间线末尾' : 'Append to timeline'}
    </button>
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
  </div>;
}

