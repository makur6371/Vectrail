import React, { useMemo, useState, useEffect } from 'react';
import { Globe, Loader2, Mic, Sparkles, X } from 'lucide-react';
import type { VoiceDubbingStatus } from '../../main/plugins/voice-dubbing/service';
import type { Project, Transcript } from '../../shared/types';
import { buildCaptionBlocks } from '../../shared/captions';
import { useI18n } from '../i18n';

interface VoiceDubbingModalProps {
  project: Project;
  transcripts: Record<string, Transcript>;
  onClose: () => void;
  onSuccessToast?: (msg: string) => void;
}

const VOICES = ['nova', 'alloy', 'shimmer', 'onyx', 'echo', 'fable'];

export const VoiceDubbingModal: React.FC<VoiceDubbingModalProps> = ({
  project,
  transcripts,
  onClose,
  onSuccessToast,
}) => {
  const { L } = useI18n();
  const [tab, setTab] = useState<'tts' | 'translate'>('tts');
  const [text, setText] = useState('');
  const [voice, setVoice] = useState('nova');
  const [speed, setSpeed] = useState(1.0);
  const [duckMusic, setDuckMusic] = useState(true);
  const [targetLanguage, setTargetLanguage] = useState('English');
  const [bilingual, setBilingual] = useState(true);
  const [alsoGenerateDubbing, setAlsoGenerateDubbing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [provider,setProvider]=useState<'openai'|'elevenlabs'>('openai');
  const [status,setStatus]=useState<VoiceDubbingStatus>();
  useEffect(()=>{void window.vectrail.voiceDubbingStatus().then(s=>{setStatus(s);if(s.routes.find(r=>r.id===s.preferredProvider)?.configured){setProvider(s.preferredProvider);if(s.preferredProvider==='elevenlabs')setVoice('');}else if(s.routes.find(r=>r.id==='elevenlabs')?.configured){setProvider('elevenlabs');setVoice('');}}).catch(e=>setError(String(e)));},[]);
  const [error, setError] = useState('');

  const captionText = useMemo(
    () =>
      buildCaptionBlocks(project, transcripts)
        .map((b) => b.words.map((w) => w.text).join(' ').trim())
        .filter(Boolean)
        .join(' '),
    [project, transcripts]
  );

  const handleGenerateVoiceover = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await window.vectrail.generateVoiceover({
        text: text.trim(),
        provider,
        voice: voice.trim() || (provider==='openai'?'nova':undefined),
        speed,
        duckMusic,
      });
      onSuccessToast?.(
        L(`已生成云端配音 (${res.duration.toFixed(1)}s) 并写入 ${res.trackID}`, `Generated voiceover (${res.duration.toFixed(1)}s) on ${res.trackID}`)
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTranslate = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await window.vectrail.translateCaptions({
        targetLanguage,
        bilingual,
        alsoGenerateDubbing,
        provider,
        voice,
      });
      onSuccessToast?.(
        L(
          `已翻译 ${res.blocksTranslated} 条字幕为 ${res.targetLanguage}${res.dubbing ? ` 并生成 ${res.dubbing.trackID} 配音轨` : ''}`,
          `Translated ${res.blocksTranslated} caption blocks to ${res.targetLanguage}`
        )
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={L('AI 云端配音与多语种译制', 'Cloud AI Voiceover & Dubbing')}
        data-testid="dubbing-dialog"
        className="w-[540px] max-h-[82vh] rounded-xl flex flex-col overflow-hidden shadow-2xl"
        style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-border)', color: 'var(--text)' }}
      >
        <div
          className="flex items-center justify-between px-4 py-3 shrink-0"
          style={{ borderBottom: '1px solid var(--stroke)' }}
        >
          <div className="flex items-center gap-2">
            <Mic className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span className="text-[13px] font-semibold">
              {L('AI 云端配音与多语种译制', 'Cloud AI Voiceover & Dubbing')}
            </span>
          </div>
          <button disabled={busy} onClick={onClose} aria-label={L('关闭配音窗口', 'Close Voice Dubbing Dialog')} className="p-1 rounded hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 pt-3 flex gap-1.5">
          <button
            onClick={() => setTab('tts')}
            className="px-3 py-1 rounded text-[11px] font-medium"
            style={{
              background: tab === 'tts' ? 'var(--accent)' : 'var(--button)',
              color: tab === 'tts' ? '#FFF' : 'var(--text-dim)',
            }}
          >
            {L('云端旁白配音 (TTS)', 'Cloud Voiceover')}
          </button>
          <button
            onClick={() => setTab('translate')}
            className="px-3 py-1 rounded text-[11px] font-medium"
            style={{
              background: tab === 'translate' ? 'var(--accent)' : 'var(--button)',
              color: tab === 'translate' ? '#FFF' : 'var(--text-dim)',
            }}
          >
            {L('多语种字幕翻译 & 译制', 'Translate & Dub Captions')}
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto text-[12px]">
          {status?.routes.map(route=><div key={route.id} className="text-[10.5px]">{route.id}: {route.configured ? (route.verified?L('当前配置已验证','Verified for current config'):L('配置存在，尚未验证','Configured, not verified')) : L('需配置','Configure')} {route.recipient} {route.model}</div>)}
          {(tab==='tts'||alsoGenerateDubbing)&&<label className="text-[11px]">{L('配音提供商','TTS provider')} <select disabled={busy} value={provider} onChange={e=>{const next=e.target.value as 'openai'|'elevenlabs';setProvider(next);setVoice(next==='elevenlabs'?'':'nova');}}><option value="openai">OpenAI-compatible</option><option value="elevenlabs">ElevenLabs</option></select></label>}
          <p className="text-[11px]">{L('每次提交需确认云端接收者与可能费用；字幕词级时间为估算。翻译和配音成功后一起写入工程，失败不落轨。','Each request confirms its recipient and possible charges. Word timing is estimated. Translation/dubbing commit together, not on failure.')}</p>
          {busy&&<button className="vt-btn px-2 py-1" onClick={()=>void window.vectrail.voiceDubbingCancel()}>{L('取消云端作业','Cancel cloud job')}</button>}
          {tab === 'tts' ? (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('旁白文稿（全程走云端 TTS API，不占本地模型）', 'Script (synthesized via Cloud TTS API)')}
                </span>
                {captionText && (
                  <button
                    onClick={() => setText(captionText)}
                    className="px-2 py-0.5 rounded text-[10px]"
                    style={{ background: 'var(--button)', color: 'var(--text)' }}
                  >
                    {L('填入当前字幕', 'Fill from Captions')}
                  </button>
                )}
              </div>
              <textarea
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={L('输入要合成的旁白或解说文案...', 'Enter narration script to synthesize...')}
                className="w-full p-2.5 rounded text-[12px] outline-none resize-y"
                style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('音色 / ElevenLabs Voice ID', 'Voice / Voice ID')}
                  <input
                    list="vectrail-tts-voices"
                    value={voice}
                    onChange={(e) => setVoice(e.target.value)}
                    className="mt-1 w-full px-2 py-1 rounded text-[12px]"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
                  />
                  <datalist id="vectrail-tts-voices">
                    {VOICES.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </label>
                <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L(`语速 (${speed.toFixed(2)}x)`, `Speed (${speed.toFixed(2)}x)`)}
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    className="mt-2 w-full accent-[var(--accent)]"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-dim)' }}>
                <input type="checkbox" checked={duckMusic} onChange={(e) => setDuckMusic(e.target.checked)} />
                {L('自动为已有背景音乐设置人声闪避 (Ducking)', 'Automatically duck background music under voiceover')}
              </label>
              <button
                onClick={() => void handleGenerateVoiceover()}
                disabled={busy || !text.trim() || !status?.routes.find(r=>r.id===provider)?.configured}
                className="w-full py-2 px-3 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
                style={{ background: 'var(--accent)', color: '#FFF' }}
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {L('云端合成配音并写入时间线', 'Synthesize & Insert on Timeline')}
              </button>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('目标语言', 'Target Language')}
                  <select
                    value={targetLanguage}
                    onChange={(e) => setTargetLanguage(e.target.value)}
                    className="mt-1 w-full px-2 py-1.5 rounded text-[12px]"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
                  >
                    <option value="English">English</option>
                    <option value="简体中文">简体中文</option>
                    <option value="日本語">日本語</option>
                    <option value="한국어">한국어</option>
                    <option value="Español">Español</option>
                    <option value="Français">Français</option>
                  </select>
                </label>
                <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('译制配音音色', 'Dubbing Voice')}
                  <input
                    value={voice}
                    onChange={(e) => setVoice(e.target.value)}
                    className="mt-1 w-full px-2 py-1.5 rounded text-[12px]"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-dim)' }}>
                <input type="checkbox" checked={bilingual} onChange={(e) => setBilingual(e.target.checked)} />
                {L('保留原文生成双语对照字幕（原文 | 译文）', 'Keep original text for bilingual captions')}
              </label>
              <label className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-dim)' }}>
                <input
                  type="checkbox"
                  checked={alsoGenerateDubbing}
                  onChange={(e) => setAlsoGenerateDubbing(e.target.checked)}
                />
                {L('同时用云端 TTS 生成外语配音轨并避让原声', 'Also synthesize dubbed Cloud TTS track')}
              </label>
              <button
                onClick={() => void handleTranslate()}
                disabled={busy || !captionText || !status?.routes.find(r=>r.id==='translation')?.configured || (alsoGenerateDubbing&&!status?.routes.find(r=>r.id===provider)?.configured)}
                className="w-full py-2 px-3 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
                style={{ background: 'var(--accent)', color: '#FFF' }}
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                {captionText
                  ? L('云端翻译字幕并应用', 'Translate Captions via Cloud AI')
                  : L('请先转写素材并启用字幕', 'Transcribe speech & enable Captions first')}
              </button>
            </>
          )}

          {error && (
            <div className="p-2.5 rounded text-[11px]" style={{ background: 'rgba(239,68,68,0.14)', color: '#fca5a5' }}>
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
