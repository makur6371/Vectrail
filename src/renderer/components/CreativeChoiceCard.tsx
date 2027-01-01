import {ChevronDown,ChevronUp,Sparkles} from 'lucide-react';
import type {CreativeChoiceQuestion,CreativeChoiceField,CreativeChoiceSelection} from '../../shared/creativeChoice';
import {useI18n} from '../i18n';
/** Composer-local: no model calls, no permission prompts, no required answer.
 * A normal Send action remains the one explicit user request. */
export function CreativeChoiceCard({questions,selection,open,disabled,onToggle,onChoose,onReset}:{
 questions:readonly CreativeChoiceQuestion[];selection:CreativeChoiceSelection;open:boolean;disabled:boolean;
 onToggle:()=>void;onChoose:(field:CreativeChoiceField,id:string)=>void;onReset:()=>void;
}){
 const {L}=useI18n();if(!questions.length)return null;
 const count=questions.filter(q=>q.options.some(o=>o.id===selection[q.id])).length;
 return <section data-testid="creative-choice-card" className="rounded-xl overflow-hidden" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}}>
   <button type="button" data-testid="creative-choice-toggle" aria-expanded={open} disabled={disabled} onClick={onToggle}
     className="w-full flex items-center gap-2 text-left px-3 py-2 text-[11px] disabled:opacity-60">
     <Sparkles size={13} aria-hidden style={{color:'var(--accent)'}}/>
     <span className="flex-1 font-medium" style={{color:'var(--text)'}}>{L('创作偏好（可选）','Creative preferences (optional)')}</span>
     <span style={{color:'var(--text-faint)'}}>{count?L('已选 '+count+' 项',count+' chosen'):L('直接发送即可','Just send')}</span>
     {open?<ChevronUp size={13}/>:<ChevronDown size={13}/>}
   </button>
   {open&&<div className="px-3 pb-2.5 space-y-2 max-h-56 overflow-y-auto" data-testid="creative-choice-fields">
     <p className="text-[10px] leading-relaxed" style={{color:'var(--text-dim)'}}>{L('可以选几项，也可以一个都不选。未选项由导演决定；这里不授权新的费用或外部调用。','Choose any, or none. The director decides the rest. This does not authorize new charges or external calls.')}</p>
     {questions.map(q=><label key={q.id} className="flex gap-2 items-center text-[11px]">
       <span className="shrink-0 w-[5.5em]" style={{color:'var(--text-dim)'}}>{L(...q.title)}</span>
       <select data-testid={'creative-choice-'+q.id} disabled={disabled} value={selection[q.id]??''} onChange={e=>onChoose(q.id,e.target.value)}
         className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-[11px] border focus-visible:outline focus-visible:outline-1"
         style={{background:'var(--panel)',borderColor:'var(--stroke)',color:'var(--text)'}}>
         <option value="">{L('导演决定','Director decides')}</option>
         {q.options.map(o=><option key={o.id} value={o.id}>{L(...o.label)}{o.id===q.recommended?L(' · 推荐',' · Suggested'):''}</option>)}
       </select>
     </label>)}
     {count>0&&<button type="button" disabled={disabled} onClick={onReset} className="text-[10px] underline" style={{color:'var(--text-dim)'}}>{L('恢复由导演决定','Let the director decide')}</button>}
   </div>}
 </section>;
}
