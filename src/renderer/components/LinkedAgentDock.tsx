import {useLayoutEffect,useEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react';

/** Keep a closing dock alive during the geometry transition only. Hide it
 * from keyboard/AT immediately, and remove its costly timeline/drawer content
 * once motion finishes. Reversing the transition cancels deferred unmount. */
export function LinkedAgentDock({open,className,style,testId,children}:{open:boolean;className:string;style?:CSSProperties;testId?:string;children:ReactNode}){
  const [retain,setRetain]=useState(open);
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{if(ref.current)ref.current.inert=!open;},[open]);
  useEffect(()=>{
    if(open){setRetain(true);return;}
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){setRetain(false);return;}
    const timeout=window.setTimeout(()=>setRetain(false),260);
    return()=>window.clearTimeout(timeout);
  },[open]);
  return <div ref={ref} data-testid={testId} data-open={String(open)} aria-hidden={!open} className={className} style={style}>
    {(open||retain)&&children}
  </div>;
}
