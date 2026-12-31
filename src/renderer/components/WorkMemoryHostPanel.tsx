import {useCallback,useEffect,useRef,useState} from 'react';
import type {WorkMemoryScope,WorkMemorySnapshot} from '../../shared/workMemory';
import type {AgentSession} from '../../shared/agentTypes';
import {WorkMemoryPanel,type WorkMemoryView} from './WorkMemoryPanel';
const same=(a:WorkMemoryScope,b:WorkMemoryScope)=>JSON.stringify(a)===JSON.stringify(b);
export function WorkMemoryHostPanel({scope,filePath,dirty,busy,onProjectSession,onOpenHandoff}:{scope:WorkMemoryScope;filePath?:string;dirty?:boolean;busy?:boolean;onProjectSession?:(session:AgentSession)=>void;onOpenHandoff?:(target:{workspaceId:string;sessionId?:string})=>Promise<void>}){
 const request=useRef(0);
 const key=JSON.stringify(scope),[snapshot,setSnapshot]=useState<WorkMemorySnapshot>(),[revision,setRevision]=useState<string>(),[error,setError]=useState<string>(),[loading,setLoading]=useState(true);
 const refresh=useCallback(async()=>{
  const serial=++request.current;
  try{const actual=JSON.parse(key) as WorkMemoryScope;
    const [s,ref]=await Promise.all([window.vectrail.workMemoryGet(actual),actual.kind==='project'&&filePath?window.vectrail.resolveProjectWorkspace(filePath):Promise.resolve(undefined)]);
    if(serial!==request.current)return;
    setSnapshot(s);setRevision(ref?.workspaceId===('workspaceId'in actual?actual.workspaceId:undefined)?ref?.revision:undefined);setError(undefined);
  }catch(e){if(serial===request.current)setError(e instanceof Error?e.message:String(e));}finally{if(serial===request.current)setLoading(false);}
 },[key,filePath]);
 useEffect(()=>{setLoading(true);setSnapshot(undefined);void refresh();const dispose=window.vectrail.onWorkMemoryEvent(next=>{if(same(next,JSON.parse(key)))void refresh();});return()=>{dispose();request.current++;};},[key,refresh]);
 useEffect(()=>{if(!dirty)void refresh();},[dirty,refresh]);
 // Receipt source is a runtime-validated verified-host invariant. Do not
 // present unverified persisted records as completed results.
 const view:WorkMemoryView|undefined=snapshot&&same(snapshot.scope,scope)?{...snapshot,tasks:snapshot.tasks.map(t=>({...t,receipt:t.receipt?.source.kind==='verified-host'?{...t.receipt,source:{kind:'verified-host',eventId:t.receipt.source.eventId}}:undefined}))}:undefined;
 return <WorkMemoryPanel compactHome={scope.kind==='home'} snapshot={view} currentRevision={dirty?undefined:revision} busy={busy} loading={loading} error={error}
  onRefresh={refresh} onRemember={async(goal,version)=>{setSnapshot(await window.vectrail.workMemoryRemember(scope,version,goal));}}
  onPause={scope.kind==='project'?async(id,version)=>{await window.vectrail.workMemoryPause(scope,id,version);await refresh();}:undefined}
  onContinue={scope.kind==='project'?async(id,version)=>{const s=await window.vectrail.workMemoryContinue(scope,id,version);if(s)onProjectSession?.(s);await refresh();}:undefined}
  onOpenHandoff={onOpenHandoff}/>;
}
