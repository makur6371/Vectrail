const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {externalPlanFor}=require('../dist-electron/main/magic/externalAgentInstallPlans.js'),{installVerifiedExternalAgent,listVerifiedExternalInstalls}=require('../dist-electron/main/magic/externalAgentInstaller.js');
(async()=>{
 if(process.platform!=='win32'||process.arch!=='x64'||process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REF!=='refs/heads/qa/v20-external-only-r20-20270102')throw Error('Dedicated hosted Windows QA only');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'VectrailExternalCliQA-'))),plans=[externalPlanFor('opencode'),externalPlanFor('qwen')];
 for(const p of plans){assert(p);const phases=new Set();const result=await installVerifiedExternalAgent(root,p,p.runtimeId==='qwen'?'github':'npm',AbortSignal.timeout(600000),s=>{if(!phases.has(s.phase)){phases.add(s.phase);console.log(p.runtimeId,s.phase);}});
  assert(phases.has('downloading')&&phases.has('verifying')&&phases.has('extracting')&&phases.has('installing')&&phases.has('installed'));
  const v=execFileSync(result.binaryPath,[...result.argsPrefix,'--version'],{timeout:30000,encoding:'utf8',windowsHide:true}).trim();assert(v.includes(p.version));console.log(p.runtimeId,'native version',v);
  const key=p.runtimeId==='qwen'?'VECTRAIL_QWEN_FIXTURE_BUNDLE':'VECTRAIL_QA_OPENCODE_2_7_BINARY',value=p.runtimeId==='qwen'?path.dirname(path.dirname(result.binaryPath)):result.binaryPath;
  fs.appendFileSync(process.env.GITHUB_ENV,key+'='+value+'\n');
 }
 assert.equal(listVerifiedExternalInstalls(root,plans).length,2);
})().catch(e=>{console.error(e.message);process.exitCode=1});
