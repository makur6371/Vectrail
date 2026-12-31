/** Register main-owned runtime capability on trusted editor sender only. Install
 * staging obtains real writer admission through RuntimeManagerHost.beginInstall;
 * activation/rollback uses global exclusive admission via acquireExclusive.
 * Do NOT register these through generic mutating wrapper that holds a second
 * in-flight lease while trying to acquire exclusive. */
import type {FullPiRuntimeManager} from '../magic/fullPiRuntimeManager';
export interface FullPiRuntimeIpcHost{manager:FullPiRuntimeManager;handle:(channel:string,handler:(event:unknown,...args:unknown[])=>unknown)=>void;assertTrustedSender:(event:unknown)=>void;}
export function registerFullPiRuntimeIpc(host:FullPiRuntimeIpcHost){
 const routes:Record<string,()=>unknown>={
  'vectrail:full-pi-runtime-status':()=>host.manager.status(),
  'vectrail:full-pi-runtime-download':()=>host.manager.start(false),
  'vectrail:full-pi-runtime-offline':()=>host.manager.start(true),
  'vectrail:full-pi-runtime-activate':()=>host.manager.activate(),
  'vectrail:full-pi-runtime-rollback':()=>host.manager.rollback(),
  'vectrail:full-pi-runtime-minimal':()=>host.manager.minimal(),
  'vectrail:full-pi-runtime-cancel':()=>host.manager.cancel(),
  'vectrail:full-pi-runtime-remove-candidate':()=>host.manager.removeCandidate(),
 };
 for(const [channel,fn] of Object.entries(routes))host.handle(channel,(event,...args)=>{host.assertTrustedSender(event);if(args.length)throw Error('Full Pi runtime management accepts no external paths, policy flags or model arguments');return fn();});
}
