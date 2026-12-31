// Packaging guard: optional plan metadata only, no official npm/full SDK
// binaries in default desktop package. Release policy remains blocked.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const PLAN_SHA='a2b957e7aaf0d830b955ca681dc485a6f6ed2ecef5dbee46a426e2bf160168a3';const sha=b=>createHash('sha256').update(b).digest('hex');
function assertAbsent(p){try{fs.lstatSync(p);throw Error('Default package unexpectedly bundles a full SDK runtime');}catch(e){if(e.code!=='ENOENT')throw e;}}
function verifyPackagedFullPiPlan(resources){
 assertAbsent(path.join(resources,'native-agent-full'));
 const d=path.join(resources,'full-pi-plan'),s=fs.lstatSync(d);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Optional runtime plan missing or linked');
 const planPath=path.join(d,'plan.json'),ps=fs.lstatSync(planPath);if(!ps.isFile()||ps.isSymbolicLink()||ps.size>65536)throw Error('Invalid optional runtime plan');const plan=fs.readFileSync(planPath);if(sha(plan)!==PLAN_SHA)throw Error('Packaged optional runtime plan differs from audited source');const meta=JSON.parse(plan);if(meta.releasePolicy!=='candidate-unapproved'||meta.sdkVersion!=='1.12.0')throw Error('Optional runtime policy unexpectedly changed');
 const expected=new Set(['plan.json',...Object.keys(meta.files)]);let bytes=0;for(const name of fs.readdirSync(d)){if(!expected.delete(name))throw Error('Unexpected full runtime plan resource: '+name);const f=path.join(d,name),s=fs.lstatSync(f);if(!s.isFile()||s.isSymbolicLink()||(bytes+=s.size)>1200*1024)throw Error('Invalid or oversized optional plan');if(name!=='plan.json'&&sha(fs.readFileSync(f))!==meta.files[name])throw Error('Full runtime plan resource hash mismatch');}
 if(expected.size)throw Error('Full runtime plan resource missing');return {bytes,files:fs.readdirSync(d).length,embeddedFullSdk:false,releasePolicy:meta.releasePolicy};
}
module.exports={verifyPackagedFullPiPlan};
