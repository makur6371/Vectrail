import {ProfileActivationService,type ActivationPreview,type ProfileStatus} from './profileActivation';
/** Only actual privileged editor main frame. The renderer never supplies a path
 * or bypasses native confirmation; this is not registered as an Agent/MCP tool. */
export const PROFILE_IPC={status:'vectrail:profile-status',activate:'vectrail:profile-activate',rollback:'vectrail:profile-rollback',cancel:'vectrail:profile-cancel-verification'} as const;
export interface ProfileIpcHost {
 handle:(channel:string,fn:(event:unknown)=>unknown)=>void;
 assertTrustedSender:(event:unknown)=>void;
 pickRestoredRoot:()=>Promise<string|undefined>;
 confirm:(preview:ActivationPreview)=>Promise<boolean>;
 /** Host supplies the actual pinned runtime status (including isolated QA). */
 status?:()=>ProfileStatus;
}
export function registerProfileActivationIpc(service:ProfileActivationService,host:ProfileIpcHost){
 const run=(channel:string,fn:()=>unknown)=>host.handle(channel,event=>{host.assertTrustedSender(event);return fn();});
 let state:'idle'|'choosing'|'confirming'|'verifying'='idle';
 run(PROFILE_IPC.status,()=>host.status?.()??service.status());
 async function execute(action:'activate'|'rollback'){
  if(state!=='idle')throw Error('Finish the existing profile switch dialog');state='choosing';let preview:ActivationPreview|undefined;
  try{if(action==='activate'){const selected=await host.pickRestoredRoot();if(!selected)return false;preview=service.prepareActivation(selected)}else preview=service.prepareRollback();
   state='confirming';const approved=await host.confirm(preview);state='verifying';return await service.confirm(preview.id,approved);
  }catch(e){if(preview)service.cancelPreview(preview.id);throw e;}finally{state='idle';}
 }
 run(PROFILE_IPC.activate,()=>execute('activate'));run(PROFILE_IPC.rollback,()=>execute('rollback'));
 run(PROFILE_IPC.cancel,()=>state==='verifying'&&service.cancelVerification());
}
