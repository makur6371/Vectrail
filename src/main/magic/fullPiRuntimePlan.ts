/** Trusted plan data only, no SDK or npm dependency binaries. Static hash
 * prevents treating user-provided inventory, source worker or notice as trusted. */
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {gunzipSync} from 'node:zlib';
import type {TrustedLocalInstallPlan,OfficialTarball} from './fullPiLocalInstall';import type {NpmBootstrapExpected} from './npmBootstrap';
const PLAN_SHA='a2b957e7aaf0d830b955ca681dc485a6f6ed2ecef5dbee46a426e2bf160168a3';const canonicalPath=(p:string)=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);const sha=(x:Buffer)=>createHash('sha256').update(x).digest('hex');
export interface RuntimePlanBundle{plan:TrustedLocalInstallPlan;npmExpected:NpmBootstrapExpected;npmTarball:OfficialTarball;nodeVersion:string;nodeSha256:string;downloadBytes:number;installedBytes:number;minFreeBytes:number;releasePolicy:'candidate-unapproved';}
function file(dir:string,name:string,max=8*1024*1024){if(!/^[A-Za-z0-9_.-]{1,150}$/.test(name))throw Error('Invalid app plan file');const p=path.join(dir,name),s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink()||s.size>max)throw Error('Full runtime plan is not a regular app resource');return fs.readFileSync(p);}
export function loadOfficialRuntimePlan(directory:string):RuntimePlanBundle{
 const dir=fs.realpathSync(directory);if(canonicalPath(dir)!==canonicalPath(directory)||fs.lstatSync(dir).isSymbolicLink())throw Error('Untrusted full runtime plan directory');const raw=file(dir,'plan.json');if(sha(raw)!==PLAN_SHA)throw Error('Full runtime plan is not app-pinned');const meta=JSON.parse(raw.toString());
 if(meta.schema!==1||meta.releasePolicy!=='candidate-unapproved'||meta.sdkVersion!=='1.12.0'||meta.platform!==process.platform||meta.arch!==process.arch)throw Error('Optional full runtime has not been verified for this platform');
 const read=(name:string)=>{const b=file(dir,name);if(meta.files[name]!==sha(b))throw Error('Full runtime plan resource changed');return b;};const unzip=(name:string,max:number)=>gunzipSync(read(name),{maxOutputLength:max});
 const expected=JSON.parse(unzip('runtime-expected.json.gz',8*1024*1024).toString()),npmExpected=JSON.parse(unzip('npm-expected.json.gz',2*1024*1024).toString());
 return {plan:{expected,packageJson:read('package.json'),lockfile:read('package-lock.json'),worker:read('full-session-worker.mjs'),notices:unzip('THIRD_PARTY_NOTICES.audit.txt.gz',4*1024*1024)},npmExpected,npmTarball:meta.npmTarball,nodeVersion:meta.nodeVersion,nodeSha256:meta.nodeSha256,downloadBytes:meta.downloadBytes,installedBytes:meta.installedBytes,minFreeBytes:meta.minFreeBytes,releasePolicy:meta.releasePolicy};
}
