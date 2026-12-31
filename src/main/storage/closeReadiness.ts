/** Only explicitly classified, short startup/status probes may defer a close. */
export type CloseReadiness='ready'|'waiting'|'blocked';
export function classifyCloseReadiness(inFlight:number,waitable:number,activeWrite:boolean):CloseReadiness{
 if(activeWrite||inFlight!==waitable)return 'blocked';
 return inFlight>0?'waiting':'ready';
}
export async function waitForCloseReadiness(read:()=>CloseReadiness,signal:AbortSignal,timeoutMs=12000,pollMs=100):Promise<'ready'|'blocked'|'cancelled'|'timeout'>{
 const deadline=Date.now()+timeoutMs;
 while(!signal.aborted){if(Date.now()>=deadline)return 'timeout';const state=read();if(state!=='waiting')return state;await new Promise<void>(resolve=>setTimeout(resolve,pollMs));}
 return 'cancelled';
}
