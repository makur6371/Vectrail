import {useEffect,useRef,useState} from 'react';
import {Check,ChevronDown} from 'lucide-react';
import type {AgentModelOption} from '../../shared/agentTypes';
import {decodeProviderModelOptionId} from '../../shared/providerProfiles';
import {ModelBrandIcon} from './AgentBrandIcon';
export function supervisorModelName(id:string,fallback=''):string {try{return decodeProviderModelOptionId(id)?.model??fallback;}catch{return fallback;}}
export function shortSupervisorModelName(id:string,fallback=''):string {const full=supervisorModelName(id,fallback),leaf=full.split('/').filter(Boolean).at(-1)||full;return leaf;}
export function HomeModelPicker({models,selected,fallback,disabled,choose,label,unavailableLabel}:{models:AgentModelOption[];selected:string;fallback?:string;disabled:boolean;choose:(model:AgentModelOption)=>void;label:string;unavailableLabel:string}){
 const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),button=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
 const active=models.find(m=>m.id===selected),full=active?.displayName??fallback??label,short=selected?shortSupervisorModelName(selected,fallback):label;
 const groups=[...new Set(models.map(m=>m.group||'API'))];
 const close=(focus=false)=>{setOpen(false);if(focus)button.current?.focus();};
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 useEffect(()=>{if(!open)return;const outside=(e:MouseEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};document.addEventListener('mousedown',outside);return()=>document.removeEventListener('mousedown',outside);},[open]);
 useEffect(()=>{if(open){const row=menu.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')??menu.current?.querySelector<HTMLButtonElement>('[role="option"]');row?.focus();}},[open]);
 const pick=(model:AgentModelOption)=>{close(true);choose(model);};
 return <div className="relative min-w-0 max-w-[205px]" ref={root}>
  <button ref={button} type="button" data-testid="workbench-model" aria-label={label} aria-haspopup="listbox" aria-expanded={open} disabled={disabled} title={full} onClick={()=>setOpen(v=>!v)} onKeyDown={e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setOpen(true);}}} className="vt-hover w-full flex items-center gap-1.5 rounded px-2 py-1.5 text-[12px] min-w-0 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" style={{background:'var(--field)',color:'var(--text)',border:'1px solid var(--stroke)'}}>
    {selected&&<ModelBrandIcon modelId={selected} displayName={active?.displayName} group={active?.group} size={18}/>}<span className="truncate min-w-0">{short||label}</span><ChevronDown size={12} className="shrink-0 opacity-65"/>
  </button>
  {open&&<div ref={menu} role="listbox" aria-label={label} data-testid="workbench-model-menu" className="absolute bottom-full mb-2 left-0 z-50 w-[min(340px,80vw)] max-h-[min(350px,48vh)] overflow-y-auto rounded-xl p-2 shadow-xl" style={{background:'var(--sheet)',color:'var(--text)',border:'1px solid var(--stroke)'}} onKeyDown={e=>{
   if(e.key==='Escape'){e.preventDefault();close(true);return;}if(e.key==='Tab'){setOpen(false);return;}
   if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();const rows=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')??[]);if(!rows.length)return;const i=rows.indexOf(document.activeElement as HTMLButtonElement);rows[e.key==='Home'?0:e.key==='End'?rows.length-1:(i+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length]?.focus();
  }}>
   {!active&&selected&&<div className="px-2 py-2 text-[11px]" style={{color:'var(--text-dim)'}}>{fallback||supervisorModelName(selected)} · {unavailableLabel}</div>}
   {groups.length?groups.map(group=><section key={group} role="group" aria-label={group} className="min-w-0 py-1"><div className="px-2 py-1 text-[10px] font-medium break-all" style={{color:'var(--text-dim)'}}>{group}</div>{models.filter(m=>(m.group||'API')===group).map(m=><button key={m.id} type="button" role="option" aria-label={m.displayName} aria-selected={m.id===selected} data-model-option={m.id} title={m.displayName} onClick={()=>pick(m)} className="vt-hover w-full min-w-0 flex gap-2 items-center px-2 py-2 rounded text-left text-[12px] focus-visible:outline focus-visible:outline-1"><ModelBrandIcon modelId={m.id} displayName={m.displayName} group={m.group} size={20}/><span className="flex-1 min-w-0 break-all">{supervisorModelName(m.id,m.displayName)}</span>{m.id===selected&&<Check size={13} className="shrink-0"/>}</button>)}</section>):<div className="p-2 text-[12px]" style={{color:'var(--text-dim)'}}>{unavailableLabel}</div>}
  </div>}
 </div>;
}
