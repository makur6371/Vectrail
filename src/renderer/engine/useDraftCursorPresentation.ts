import {useLayoutEffect,useRef,useState} from 'react';
import {currentDraftPresentation,DraftCursorQueue,type DraftCursorContext,type DraftCursorFrame} from './draftCursorQueue';
const empty:DraftCursorFrame={presentations:[],skipped:0};
const sameFrame=(a:DraftCursorFrame,b:DraftCursorFrame)=>a.skipped===b.skipped&&a.presentations.length===b.presentations.length&&a.presentations.every((p,i)=>p===b.presentations[i]);

/** A small presentation clock only; does not block tool execution or mutate
 * the actual project/draft. The synchronous context filter prevents even one
 * frame of obsolete data on a project/session/visibility change. */
export function useDraftCursorPresentation(queue:DraftCursorQueue,context:DraftCursorContext|undefined):DraftCursorFrame {
  const contextRef=useRef(context);contextRef.current=context;
  const [frame,setFrame]=useState<DraftCursorFrame>(empty);
  const frameRef=useRef(frame);
  useLayoutEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    let disposed=false;
    const update=()=>{
      if(disposed)return;
      if(timer)clearTimeout(timer);
      const now=Date.now();
      const next=queue.advance(document.visibilityState==='hidden'?undefined:contextRef.current,now);
      if(!sameFrame(frameRef.current,next)){frameRef.current=next;setFrame(next);}
      if(next.nextAt!==undefined)timer=setTimeout(update,Math.max(1,next.nextAt-now));
    };
    const onVisibility=()=>update();
    document.addEventListener('visibilitychange',onVisibility);
    update();
    return()=>{disposed=true;if(timer)clearTimeout(timer);document.removeEventListener('visibilitychange',onVisibility);};
  }); // Reconcile every committed snapshot/event; stable frame equality prevents render loops.
  const filtered=frame.presentations.filter(p=>currentDraftPresentation(p,context,Date.now()));
  return filtered.length?{...frame,presentations:filtered}:empty;
}
