/** Strict intent recognizer; suggestions are actual user messages, not model
 * tools or approval tokens. No inferred destructive/network actions. */
export type HomeEnvironmentIntent='check'|'configure'|'system';
export const homeEnvironmentPrompts={
 check:['检查剪辑环境','Check editing environment'],
 configure:['自动配置剪辑环境','Configure editing environment'],
 system:['使用本机 FFmpeg','Use system FFmpeg'],
} as const;
export function homeEnvironmentIntent(raw:unknown):HomeEnvironmentIntent|undefined{
 if(typeof raw!=='string'||raw.length>80||/[\x00-\x1f\x7f]/.test(raw))return;
 const text=raw.trim().replace(/[。？?！!]$/,'');
 for(const action of ['check','configure','system'] as const)if(homeEnvironmentPrompts[action].some(s=>s.toLowerCase()===text.toLowerCase()))return action;
}
export interface HomeEnvironmentMessage{prompt:string;homeId?:string}
export type HomeEnvironmentPhase='checked'|'ready'|'configured'|'partial'|'declined'|'blocked'|'failed';
export interface HomeEnvironmentResult{receiptId:string;prompt:string;homeId?:string;phase:HomeEnvironmentPhase;ok:boolean;summary:string;persisted:boolean}

export type HomeEnvironmentProgress={stage:'downloading'|'verifying'|'extracting'|'activating'|'done'|'error'|'cancelled';percent:number};
