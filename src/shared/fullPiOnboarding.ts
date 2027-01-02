import type {FullPiRuntimeStatus} from './fullPiRuntimeTypes';
import type {ProviderDirectory} from './providerProfiles';

export const setupStages=[
 {id:'approval',label:['确认安装','Confirm installation'],description:['仅在你同意后下载官方固定版本。','Download the pinned official runtime only after consent.']},
 {id:'download',label:['下载官方文件','Download official files'],description:['获取并校验 npm 引导与固定 SDK 依赖。','Download and validate pinned npm and SDK dependencies.']},
 {id:'install',label:['展开并安装依赖','Unpack and install dependencies'],description:['隔离目录内离线安装，不运行依赖的生命周期脚本。','Install offline in an isolated directory without dependency lifecycle scripts.']},
 {id:'verify',label:['安全校验与本机自检','Integrity and local self-test'],description:['逐文件校验，验证完整 SDK 的本机握手与重启。','Validate files and verify local full SDK handshake and reopen.']},
 {id:'activate',label:['启用完整内置引擎','Enable the full built-in engine'],description:['只在原任务空闲且许可门禁通过时切换。','Activate only when tasks are idle and platform gates permit.']},
] as const;
type StepState='pending'|'active'|'done'|'skipped';
export type SetupModelState='unknown'|'missing'|'configured'|'verified'|'failed';
export function setupModelState(directory?:ProviderDirectory):SetupModelState{
 if(!directory)return 'unknown';
 const s=directory.selected;
 if(!s)return 'missing';
 const p=directory.profiles.find(p=>p.id===s.providerId&&p.enabled&&p.models.includes(s.model));
 if(!p||!['configured','session-only','not-required'].includes(p.credentialStatus)||p.credentialStatus==='not-required'&&p.authKind!=='none-loopback')return 'missing';
 const checked=p.modelVerification?.[s.model];
 if(checked==='failed'||(!checked&&p.verification==='failed'))return 'failed';
 // Provider connectivity is not evidence that the selected model was tested.
 return checked==='verified'?'verified':'configured';
}
export function fullPiOnboardingState(status?:FullPiRuntimeStatus){
 const phase=status?.phase??'idle';
 const active=!!status&&status.selected==='full-sdk'&&status.activeVersion===status.sdkVersion&&status.activationAllowed&&status.platformVerified&&!status.runtimeIntegrityFailed&&!status.busy&&phase==='active';
 const candidate=!!status?.candidateAvailable&&!status.busy&&!active;
 const failed=phase==='failed',cancelled=phase==='cancelled',unconfirmed=!!status&&!status.busy&&((phase==='ready'&&!candidate)||(phase==='active'&&!active)),blocked=!!status&&!status.busy&&!active&&(candidate?!status.activationAllowed:!status.downloadAllowed||phase==='active');
 const phaseIndex:Record<string,number>={'awaiting-approval':0,'downloading-npm':1,'bootstrapping-npm':1,'downloading-sdk':1,'offline-install':2,verifying:3,'self-test':3,ready:4,activating:4,active:5};
 const index=active?5:phase==='active'?0:candidate&&phase==='ready'?4:phaseIndex[phase]??0;
 const canMarkPrevious=!failed&&!cancelled&&phase!=='idle'&&phase!=='cancelling'&&phase!=='active'&&!unconfirmed;
 const retained=status?.operation==='activate'||(candidate&&phase==='idle');
 const states:StepState[]=setupStages.map((_,i)=>retained&&i>=1&&i<=2?'skipped':retained&&i===3?(active?'done':phase==='activating'&&status?.busy?'active':'pending'):retained&&i===4&&phase==='activating'?'pending':active?'done':canMarkPrevious&&i<index?'done':i===index&&!!status?.busy&&!failed&&!cancelled?'active':'pending');
 // Counters are stage-local. npm ci provides no meaningful total/percentage.
 const total=status?.total??0,done=status?.done??0;
 const count=!!status?.busy&&['downloading-npm','downloading-sdk','verifying'].includes(phase)&&Number.isSafeInteger(total)&&Number.isSafeInteger(done)&&total>0&&done>=0&&done<=total?{done,total}:undefined;
 return {phase,active,candidate,failed,cancelled,blocked,unconfirmed,states,count,retained,offline:status?.operation==='offline'};
}
