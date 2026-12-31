/** Explicit Linux headless sessions have no native GTK dialog surface.
 * Never infer headless from a QA profile or a missing display variable alone. */
export function hasNativeCloseDialog(platform:NodeJS.Platform,headless:boolean,env:{DISPLAY?:string;WAYLAND_DISPLAY?:string}):boolean{
 return !(platform==='linux'&&headless&&!env.DISPLAY?.trim()&&!env.WAYLAND_DISPLAY?.trim());
}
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

/** Use only after will-quit has completed the existing background-writer checks.
 * macOS may keep an interrupted AppleEvent quit pending; do not re-enter it once
 * all writers have naturally settled. app.exit is a clean Electron exit here. */
export function finishCleanDesktopQuit(platform:NodeJS.Platform,writer:{writesSealed:boolean;close:()=>void},app:{quit:()=>void;exit:(code:number)=>void},markComplete:()=>void):void{
 if(!writer.writesSealed)throw Error('Writer admission must remain sealed before final exit.');
 writer.close();markComplete();
 if(platform==='darwin')app.exit(0);else app.quit();
}
