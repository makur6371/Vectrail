import type {ExternalSetupBridge,ExternalRecommendationId} from '../../shared/externalAgentOnboarding';
type Handle=(channel:string,handler:(event:unknown,...args:unknown[])=>unknown)=>unknown;
const id=(v:unknown):string=>{if(typeof v!=='string'||!(/^[A-Za-z0-9._:-]{1,200}$/).test(v))throw Error('Invalid setup identifier');return v;};
const rev=(v:unknown):number=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw Error('Invalid setup revision');return v;};
const model=(v:unknown):string=>{if(typeof v!=='string'||!v.length||v.length>512||/[\x00-\x1f\x7f]/.test(v))throw Error('Invalid model identifier');return v;};
const runtime=(v:unknown):ExternalRecommendationId=>{if(v!=='opencode'&&v!=='qwen'&&v!=='codebuddy')throw Error('Unknown recommended runtime');return v;};
export function registerExternalAgentSetupIpc(handle:Handle,manager:ExternalSetupBridge,trust:(event:unknown)=>void){
 const register=(name:string,min:number,max:number,fn:(args:unknown[])=>unknown)=>handle('vectrail:external-setup-'+name,(e,...a)=>{trust(e);if(a.length<min||a.length>max)throw Error('Invalid setup arguments');return fn(a);});
 register('status',0,0,()=>manager.externalSetupStatus());
 register('scan',0,0,()=>manager.externalSetupScan());
 register('select',2,2,a=>manager.externalSetupSelect(id(a[0]),rev(a[1])));
 register('install',2,3,a=>manager.externalSetupInstall(runtime(a[0]),rev(a[1]),a[2]===undefined?undefined:id(a[2])));
 register('open-official',1,1,a=>manager.externalSetupOpenOfficial(runtime(a[0])));
 register('login',2,2,a=>manager.externalSetupLogin(id(a[0]),rev(a[1])));
 register('choose-model',3,3,a=>manager.externalSetupChooseModel(id(a[0]),model(a[1]),rev(a[2])));
 register('verify',2,2,a=>manager.externalSetupVerify(id(a[0]),rev(a[1])));
 register('cancel',1,1,a=>manager.externalSetupCancel(id(a[0])));
 register('continue',2,2,a=>manager.externalSetupContinue(id(a[0]),rev(a[1])));
}
