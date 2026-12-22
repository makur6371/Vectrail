import { useState } from 'react';
import type { EditorSnapshot } from '../../main/state';
import { appendReferenceTutorial, REFERENCE_TUTORIAL_DURATION, REFERENCE_TUTORIAL_SCREEN } from '../../shared/referenceTutorial';
import type { Project } from '../../shared/types';

export function ReferenceTutorialPanel({ project, zh, onSnapshotApplied, onNotify }: {
  project: Project;
  zh: boolean;
  onSnapshotApplied?: (snapshot: EditorSnapshot, clipId?: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const [host, setHost] = useState('');
  const [full,setFull] = useState(false);
  const [board,setBoard] = useState<'light'|'dark'>('light');
  const [nodes,setNodes] = useState('');
  const [sound,setSound] = useState(true);
  const hostMin=full?30:REFERENCE_TUTORIAL_DURATION;
  const screenMin=full?19.8:REFERENCE_TUTORIAL_SCREEN;
  const choose=(value:boolean)=>{setFull(value);setHost('');setScreen('');setError('');};
  const [screen, setScreen] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const videos = project.assets.filter((a) => a.kind === 'video');
  const display = (segment: string, color: string, width: number) => <div className="py-2 text-center text-[10px] text-white"
    style={{ background: color, width: width + '%' }}>{segment}</div>;
  const apply = async () => {
    setError('');
    setBusy(true);
    try {
      if(full){
        const out=await window.vectrail.applyReferenceTutorialFull({hostId:host,screenId:screen,board,sound,zh,nodeImageId:nodes||undefined});
        onSnapshotApplied?.(out.snapshot,out.clipId);
        onNotify?.(zh?'30秒教程已添加；底板、录屏、画中画、节点、点击环、字幕和音效均留在独立轨层。':'30-second tutorial appended with separate editable elements.');
        return;
      }
      const snapshot = await window.vectrail.getSnapshot();
      const next = appendReferenceTutorial(snapshot.project, host, screen, zh);
      const applied = await window.vectrail.mutateProject(next.project);
      onSnapshotApplied?.(applied, next.firstClipId);
      onNotify?.(zh ? '教程预设已添加到时间线末尾。素材、字幕和录屏缩放可分别编辑。'
        : 'Tutorial added at the end. Footage, captions, and screen zoom remain editable.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return <div className="space-y-2 p-2">
    <div className="text-xs font-semibold">{zh ? '教程：正面口播 → 节点操作 → 回到人物' : 'Tutorial: presenter → screen demo → presenter'}</div>
    <div className="grid grid-cols-2 gap-1">
      <button type="button" className="vt-btn p-1 text-xs" aria-pressed={!full} onClick={()=>choose(false)}>{zh?'11秒示范':'11-second sample'}</button>
      <button type="button" className="vt-btn p-1 text-xs" aria-pressed={full} onClick={()=>choose(true)}>{zh?'30秒成套':'30-second template'}</button>
    </div>
    {full?<div className="relative rounded p-2 text-[10px]" style={{background:board==='dark'?'#141f20':'#e1e9e6',color:board==='dark'?'#e3ffe7':'#123327'}}>
      {zh?'结果预告 → 三步路线 → 导入 → 连点 → 检查 → 复盘':'Result → Roadmap → Import → Connect → Check → Review'}
    </div>:<div className="flex overflow-hidden rounded">
      {display(zh ? '0–3.2 秒 口播' : '0–3.2s Intro', '#79513c', 29)}
      {display(zh ? '3.2–7.8 秒 录屏放大' : '3.2–7.8s Screen zoom', '#1f4163', 42)}
      {display(zh ? '7.8–11 秒 口播' : '7.8–11s Wrap', '#79513c', 29)}
    </div>}
    <p className="text-[10px]">{zh ? '样例节拍，非原片切点；建议使用录有连续讲解的口播和 16:9 节点录屏。'
      : 'Demo timings, not original cut points. Use a continuous narration and a 16:9 node recording.'}</p>
    <label className="block text-xs">{zh ? `口播素材（至少 ${hostMin} 秒）` : `Presenter (≥${hostMin}s)`}
      <select className="vt-input w-full" value={host} onChange={(e) => setHost(e.currentTarget.value)}>
        <option value="">{zh ? '选择已导入素材' : 'Choose imported media'}</option>
        {videos.filter((a) => a.duration >= hostMin).map((a) =>
          <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
    <label className="block text-xs">{zh ? `录屏素材（至少 ${screenMin} 秒）` : `Screen recording (≥${screenMin}s)`}
      <select className="vt-input w-full" value={screen} onChange={(e) => setScreen(e.currentTarget.value)}>
        <option value="">{zh ? '选择已导入素材' : 'Choose imported media'}</option>
        {videos.filter((a) => a.id !== host && a.duration >= screenMin).map((a) =>
          <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
    {full&&<>
      <label className="block text-xs">{zh?'底板':'Board'}
        <select className="vt-input w-full" value={board} onChange={(e)=>setBoard(e.currentTarget.value==='dark'?'dark':'light')}>
          <option value="light">{zh?'浅网格':'Light grid'}</option><option value="dark">{zh?'深黑板':'Dark board'}</option>
        </select>
      </label>
      <label className="block text-xs">{zh?'节点示意图（可选）':'Node diagram (optional)'}
        <select className="vt-input w-full" value={nodes} onChange={(e)=>setNodes(e.currentTarget.value)}>
          <option value="">{zh?'用独立节点文字占位':'Use editable text callout'}</option>
          {project.assets.filter((a)=>a.kind==='image').map((a)=><option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <label className="inline-flex gap-1 items-center text-xs"><input type="checkbox" checked={sound} onChange={(e)=>setSound(e.currentTarget.checked)} />{zh?'独立点击音轨':'Separate click sound track'}</label>
    </>}
    <button className="vt-btn p-1 w-full" type="button" disabled={busy || !host || !screen || host === screen} onClick={() => void apply()}>
      {zh ? '套用到时间线末尾' : 'Append to timeline'}
    </button>
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
  </div>;
}

