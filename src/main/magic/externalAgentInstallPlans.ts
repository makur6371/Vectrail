import type {ExternalRecommendationId,ExternalSetupRecommendation} from '../../shared/externalAgentOnboarding';
import {EXTERNAL_RECOMMENDATIONS} from '../../shared/externalAgentOnboarding';
export type ExternalArchiveKind='tar-gzip'|'zip';
export interface ExternalInstallSource{id:string;label:string;url:string;redirectHosts:readonly string[]}
export interface ExternalInstallPlan{
 runtimeId:ExternalRecommendationId;version:string;platform:NodeJS.Platform;arch:string;archive:ExternalArchiveKind;
 /** The hash covers the entire official archive. No mutable latest URL. */
 digest:{algorithm:'sha256'|'sha512';value:string};bytes?:number;maxArchiveBytes:number;maxExpandedBytes:number;
 /** Exact archive paths. Optional include prefixes constrain extracted tree;
  * no third-party installer or wrapper script is run during installation. */
 entry:string;entryArgs?:readonly string[];include?:readonly string[];
 manifest?:{path:string;name:string;version:string;target:string};
 sources:readonly ExternalInstallSource[];
}
const MiB=1024*1024;
const qwen=[
 ['win32','x64','win-x64','zip',94482143,'58ff9b7b68d769cf8318a890567aa80166dfd2699192c84bcce84b10dd835dbf'],
 ['linux','x64','linux-x64','tar-gzip',113248510,'db05eaa51b3f5fd613c422d4f841b62e055439040d0cf71d35f02495d5ce0e53'],
 ['linux','arm64','linux-arm64','tar-gzip',112575776,'76cdc9178572d498ae58c42edd4f556f0c2b978ced8c7e648f3ca20e752625ad'],
 ['darwin','x64','darwin-x64','tar-gzip',107075506,'84f33c874b2ee203eab8448b46c2fa69f908a471cbbc7cd6dad8eca12275b81d'],
 ['darwin','arm64','darwin-arm64','tar-gzip',105488080,'3c717eb59c3728d7d1db246a82bbbd90898a73b8b682981765bf4a0214aa4329'],
] as const;
/** Official release exact digests/sizes (GitHub release v0.36.1). Root and
 * entrypoints audited from create-standalone-package.js. Native runtime
 * remains externally launched via the original bundled Node + CLI entry. */
const qwenPlans:ExternalInstallPlan[]=qwen.map(([platform,arch,target,archive,bytes,sha])=>{
 const file='qwen-code-'+target+(archive==='zip'?'.zip':'.tar.gz');
 return {runtimeId:'qwen',version:'0.36.1',platform,arch,archive,digest:{algorithm:'sha256',value:sha},bytes,maxArchiveBytes:160*MiB,maxExpandedBytes:650*MiB,
  entry:platform==='win32'?'qwen-code/node/node.exe':'qwen-code/node/bin/node',entryArgs:['qwen-code/lib/cli-entry.js'],
  include:['qwen-code/'],manifest:{path:'qwen-code/manifest.json',name:'@qwen-code/qwen-code',version:'0.36.1',target},
  sources:[...(target==='win-x64'?[{id:'qwen-cn',label:'Qwen official China CDN (verified archive)',url:'https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/releases/qwen-code/v0.36.1/'+file,redirectHosts:[]}]:[]),{id:'github',label:'GitHub official release',url:'https://github.com/QwenLM/qwen-code/releases/download/v0.36.1/'+file,redirectHosts:['release-assets.githubusercontent.com','objects.githubusercontent.com']}],
 };
});
/** OpenCode official single-platform native registry package, exact Linux
 * x64 asset and archive member verified; no global npm or postinstall. */
const openCodePlans:ExternalInstallPlan[]=[{runtimeId:'opencode',version:'2.7.0',platform:'linux',arch:'x64',archive:'tar-gzip',digest:{algorithm:'sha256',value:'f639c89ca8bf2f48f38f24aef00120238594540cacf89f32272e16dcc2e996e1'},bytes:130516286,
 maxArchiveBytes:220*MiB,maxExpandedBytes:500*MiB,entry:'package/bin/opencode',include:['package/bin/opencode'],
 sources:[{id:'npm',label:'Official npm registry',url:'https://registry.npmjs.org/@opencode/cli-linux-x64/-/cli-linux-x64-2.7.0.tgz',redirectHosts:[]}] },{runtimeId:'opencode',version:'2.7.0',platform:'win32',arch:'x64',archive:'tar-gzip',digest:{algorithm:'sha256',value:'00e438daf7c55947f97dc4ec21a04831de9d244152f881e214123aac2ca46254'},bytes:132678420,maxArchiveBytes:220*MiB,maxExpandedBytes:500*MiB,entry:'package/bin/opencode.exe',include:['package/bin/opencode.exe'],sources:[{id:'npm',label:'Official npm registry',url:'https://registry.npmjs.org/@opencode/cli-windows-x64/-/cli-windows-x64-2.7.0.tgz',redirectHosts:[]}]}];
export const VERIFIED_EXTERNAL_INSTALL_PLANS:readonly ExternalInstallPlan[]=[...openCodePlans,...qwenPlans];
export function externalPlanFor(runtimeId:ExternalRecommendationId,platform=process.platform,arch=process.arch,plans:readonly ExternalInstallPlan[]=VERIFIED_EXTERNAL_INSTALL_PLANS){
 return plans.find(p=>p.runtimeId===runtimeId&&p.platform===platform&&p.arch===arch);
}
export function externalSetupRecommendations(platform=process.platform,arch=process.arch,plans:readonly ExternalInstallPlan[]=VERIFIED_EXTERNAL_INSTALL_PLANS):ExternalSetupRecommendation[]{
 return EXTERNAL_RECOMMENDATIONS.map(r=>{const p=externalPlanFor(r.id,platform,arch,plans);return {id:r.id,label:r.label,version:p?.version,platform,arch,automatic:!!p,docsUrl:r.docsUrl,sources:p?.sources.map(s=>({id:s.id,label:s.label,bytes:p.bytes}))??[]};});
}
