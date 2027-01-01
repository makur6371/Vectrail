/** Immutable application-shipped approval data. Not a user setting, QA report,
 * environment flag, downloaded manifest or renderer input. */
import rawApprovals from './fullPiLocalReleaseApprovals.json';
export const FULL_PI_TARGETS=['win32/x64','linux/x64','darwin/x64','darwin/arm64'] as const;
export type FullPiTarget=typeof FULL_PI_TARGETS[number];
export const FULL_PI_LOCK_SHA='c1d689504c7e95093c9500c8f4c8aa56a618105fd0ec966bf48179db3b67364a';
export type FullPiLocalApproval=Readonly<{
 target:FullPiTarget;allowOfficialLocal:true;nodeVersion:'24.15.0';sdkVersion:'1.12.0';
 nodeSha256:string;planSha256:string;lockSha256:string;inventorySha256:string;workerSha256:string;noticeSha256:string;licenseProvenanceSha256:string;
 qaSourceTree:string;sourceContentSha256:string;qaEvidenceSha256:string;qaArtifactSha256:string;licenseApprovalRef:string;
}>;
const fields=['target','allowOfficialLocal','nodeVersion','sdkVersion','nodeSha256','planSha256','lockSha256','inventorySha256','workerSha256','noticeSha256','licenseProvenanceSha256','qaSourceTree','sourceContentSha256','qaEvidenceSha256','qaArtifactSha256','licenseApprovalRef'];
const hex=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:string[])=>Object.keys(x).sort().join('\n')===[...keys].sort().join('\n');
export function validateFullPiReleaseApprovals(input:unknown):Readonly<Partial<Record<FullPiTarget,FullPiLocalApproval>>>{
 if(!obj(input)||!exact(input,['schema','allowBundledDistribution','targets'])||input.schema!==1||input.allowBundledDistribution!==false||!obj(input.targets))throw Error('Invalid application full Pi release approval manifest');
 const result:Partial<Record<FullPiTarget,FullPiLocalApproval>>={};
 for(const [key,v] of Object.entries(input.targets)){if(!(FULL_PI_TARGETS as readonly string[]).includes(key)||!obj(v)||!exact(v,fields)||v.target!==key||v.allowOfficialLocal!==true||v.nodeVersion!=='24.15.0'||v.sdkVersion!=='1.12.0'||v.lockSha256!==FULL_PI_LOCK_SHA||typeof v.qaSourceTree!=='string'||!/^[a-f0-9]{40}$/.test(v.qaSourceTree)||!fields.filter(k=>k.endsWith('Sha256')||k==='licenseApprovalRef').every(k=>hex(v[k])))throw Error('Invalid target full Pi local approval record');result[key as FullPiTarget]=Object.freeze({...v}) as FullPiLocalApproval;}
 return Object.freeze(result);
}
// Snapshot the application-shipped map once; no mutable runtime source.
const STATIC_APPROVALS=(()=>{try{return validateFullPiReleaseApprovals(rawApprovals);}catch{return Object.freeze({}) as Readonly<Partial<Record<FullPiTarget,FullPiLocalApproval>>>;}})();
export function fullPiLocalApprovalFor(target:string):FullPiLocalApproval|undefined{return STATIC_APPROVALS[target as FullPiTarget];}
export function currentFullPiLocalApproval():FullPiLocalApproval|undefined{return fullPiLocalApprovalFor(process.platform+'/'+process.arch);}
export function matchesFullPiApprovalPlan(a:FullPiLocalApproval,meta:unknown,planHash:string):boolean{
 if(!obj(meta)||!obj(meta.files))return false;
 return meta.schema===1&&meta.releasePolicy==='candidate-unapproved'&&meta.sdkVersion===a.sdkVersion&&meta.nodeVersion===a.nodeVersion&&meta.platform+'/'+meta.arch===a.target&&meta.nodeSha256===a.nodeSha256&&planHash===a.planSha256&&meta.files['package-lock.json']===a.lockSha256&&meta.files['runtime-expected.json.gz']===a.inventorySha256&&meta.files['full-session-worker.mjs']===a.workerSha256&&meta.files['THIRD_PARTY_NOTICES.audit.txt.gz']===a.noticeSha256&&meta.files['LICENSE-PROVENANCE.json']===a.licenseProvenanceSha256;
}
export const allowBundledFullPiDistribution=false as const;
