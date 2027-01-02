/** TEST ONLY: run in isolated CI/source QA, never from the application or a
 * model. Explicit --official-download permits only official pinned npm files;
 * otherwise use --offline DIR containing SHA256(URL).tgz verified files.
 * Production policy is never modified. Builds a target-specific candidate plan
 * in a new temp source copy, changes only its plan SHA, and runs real Vitest
 * manager with injectable test-only policy against the supplied package Node. */
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';import {gunzipSync,gzipSync} from 'node:zlib';import {spawnSync} from 'node:child_process';
import {downloadOfficialTarball,verifyOfficialTarball} from '../src/main/magic/fullPiLocalInstall.ts';import {makePinnedWebTransport} from '../src/main/magic/publicWeb.ts';
const sha=b=>createHash('sha256').update(b).digest('hex');const argv=process.argv.slice(2),arg=n=>argv.includes(n)?argv[argv.indexOf(n)+1]:undefined;
if(!argv.includes('--isolated-qa'))throw Error('Test-only driver requires explicit --isolated-qa');
const source=path.resolve(arg('--source')??'.'),node=arg('--bundled-node'),reportArg=arg('--report'),output=reportArg?path.resolve(reportArg):undefined,official=argv.includes('--official-download'),offline=arg('--offline'),hostIntegrations=argv.includes('--host-integrations'),ffmpegBin=arg('--ffmpeg-bin');
const hostTests=['v20-full-sdk-workbench-host.test.ts','v20-full-sdk-host-image-compaction.test.ts','v20-full-sdk-stop-proof.test.ts','v20-director-specialist-consultation.test.ts','v20-native-agent.test.ts','v20-full-only-admission.test.ts','v20-full-sdk-provider-recovery.test.ts','v20-manual-handoff-durable-history.test.ts','v20-director-partial-stream.test.ts','v20-terminal-director-retry.test.ts','v20-native-provider-directory.test.ts','v20-director-partial-timeout.test.ts','workbenchPermissionGate.test.ts','specialistCollaboration.test.ts','supervisorWorkbench.test.ts','v20-director-inline-team.test.ts','v20-director-native-rebind.test.ts','v20-home-inventory.test.ts','v20-home-model-inventory.test.ts','v20-public-web-native-workbench.test.ts','v20-director-compaction.test.ts','fullPiNativeQaFixture.ts'];
if(!node||!path.isAbsolute(node)||!output||official===!!offline)throw Error('Choose exact --bundled-node PATH --report NEWFILE and one --official-download/--offline DIR');
if(hostIntegrations&&(!ffmpegBin||!path.isAbsolute(ffmpegBin)||!['ffmpeg','ffprobe'].every(n=>fs.existsSync(path.join(ffmpegBin,n+(process.platform==='win32'?'.exe':''))))))throw Error('--host-integrations requires explicit verified --ffmpeg-bin absolute directory containing ffmpeg and ffprobe');
// This exact hosted Windows gate already supplies RUNNER_TEMP from the native
// driver. Avoid nesting the candidate in its long offline staging directory:
// Node's ESM package-scope lookup can fail beyond Win32 MAX_PATH even though
// the file inventory was verified using extended-path filesystem APIs.
const shortHostedRoot=hostIntegrations&&process.platform==='win32'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REPOSITORY==='makur6371/Vectrail'&&process.env.GITHUB_REF==='refs/heads/qa/v20-new-home-review-20261231';
const existingTemp=fs.realpathSync(os.tmpdir());let fixtureBase=existingTemp;
if(shortHostedRoot){
 const configured=process.env.RUNNER_TEMP;if(!configured||!path.isAbsolute(configured))throw Error('Trusted hosted runner TEMP required');
 const base=fs.realpathSync(configured),st=fs.lstatSync(base),rel=path.relative(base,existingTemp);
 if(!st.isDirectory()||st.isSymbolicLink()||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw Error('Hosted QA TEMP is outside trusted runner directory');
 fixtureBase=base;
}
const root=fs.mkdtempSync(path.join(fixtureBase,shortHostedRoot?'v':'vectrail-pi-platform-qa-')),checkout=path.join(root,'checkout'),receipts=[];const start=Date.now();let outcome={ok:false,actualPlatform:process.platform,arch:process.arch,productionPolicy:'candidate-unapproved',deep:argv.includes('--deep'),hostIntegrations};let phase='prepare-isolated-source',currentTarball;
function failure(e){return {phase,...(currentTarball?{tarball:currentTarball}:{}),verifiedTarballs:receipts.length,errorCode:typeof e?.code==='string'?e.code.slice(0,80):null,error:String(e).slice(0,1500)};}

try{
 const srcPlan=path.join(source,'resources/full-pi-plan');fs.mkdirSync(checkout);fs.cpSync(path.join(source,'src'),path.join(checkout,'src'),{recursive:true});for(const n of ['package.json','tsconfig.json','tsconfig.main.json'])fs.copyFileSync(path.join(source,n),path.join(checkout,n));fs.mkdirSync(path.join(checkout,'resources'));fs.cpSync(srcPlan,path.join(checkout,'resources/full-pi-plan'),{recursive:true});fs.mkdirSync(path.join(checkout,'tests'));fs.copyFileSync(path.join(source,'tests/v20-full-pi-runtime-manager.test.ts'),path.join(checkout,'tests/v20-full-pi-runtime-manager.test.ts'));fs.cpSync(path.join(source,'tests/fixtures/full-pi-official-qa'),path.join(checkout,'tests/fixtures/full-pi-official-qa'),{recursive:true});fs.symlinkSync(path.join(source,'node_modules'),path.join(checkout,'node_modules'),process.platform==='win32'?'junction':'dir');
 if(hostIntegrations){const nativeDir=path.dirname(node);for(const f of ['runtime.json','worker.mjs','THIRD_PARTY_NOTICES.txt','NODE-LICENSE'])if(!fs.existsSync(path.join(nativeDir,f)))throw Error('Use the actual matched packaged native-agent Node directory for host QA');fs.symlinkSync(nativeDir,path.join(checkout,'resources/native-agent'),process.platform==='win32'?'junction':'dir');for(const test of hostTests)fs.copyFileSync(path.join(source,'tests',test),path.join(checkout,'tests',test));}
 phase='prepare-exact-target-plan';
 const p=path.join(checkout,'resources/full-pi-plan'),plan=JSON.parse(fs.readFileSync(path.join(p,'plan.json'),'utf8'));if(sha(fs.readFileSync(path.join(p,'plan.json')))!=='254cda47c2bb1bebd989e7ade23c13ae8d0fd109b850fea2780a9e314d807325')throw Error('Expected independently pinned source plan');
 // This is a QA candidate, not approval. Reuse exact known official package
 // file hashes; differing platform file contents FAIL the manager inventory
 // comparison and require a new audited manifest, never automatic blessing.
 const file=path.join(p,'runtime-expected.json.gz'),expected=JSON.parse(gunzipSync(fs.readFileSync(file)).toString());expected.platform=process.platform;expected.arch=process.arch;fs.writeFileSync(file,gzipSync(Buffer.from(JSON.stringify(expected,null,2)+'\n'),{level:9}));plan.files['runtime-expected.json.gz']=sha(fs.readFileSync(file));plan.platform=process.platform;plan.arch=process.arch;plan.nodeSha256=sha(fs.readFileSync(node));const nv=spawnSync(node,['--version'],{encoding:'utf8',env:{PATH:path.dirname(node),...(process.platform==='win32'&&process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})}});if(nv.status!==0)throw Error('Packaged Node unavailable');plan.nodeVersion=nv.stdout.trim().replace(/^v/,'');plan.releasePolicy='candidate-unapproved';fs.writeFileSync(path.join(p,'plan.json'),JSON.stringify(plan)+'\n');const planHash=sha(fs.readFileSync(path.join(p,'plan.json')));const loader=path.join(checkout,'src/main/magic/fullPiRuntimePlan.ts'),old=fs.readFileSync(loader,'utf8');if(!old.includes("const PLAN_SHA='254cda47c2bb1bebd989e7ade23c13ae8d0fd109b850fea2780a9e314d807325'"))throw Error('QA plan loader source mismatch');fs.writeFileSync(loader,old.replace('254cda47c2bb1bebd989e7ade23c13ae8d0fd109b850fea2780a9e314d807325',planHash));
 const lock=JSON.parse(fs.readFileSync(path.join(p,'package-lock.json'),'utf8'));const items=new Map();for(const [key,v] of Object.entries(lock.packages)){if(!key)continue;if(items.has(v.resolved)&&items.get(v.resolved)!==v.integrity)throw Error('Conflicting official lock');items.set(v.resolved,v.integrity);}items.set(plan.npmTarball.url,plan.npmTarball.integrity);const tarballs=offline?path.resolve(offline):path.join(root,'tarballs');if(official)fs.mkdirSync(tarballs);const transport=makePinnedWebTransport(),sig=AbortSignal.timeout(600000);let n=0,total=0;
 for(const [url,integrity] of items){
  const t={url,integrity},f=path.join(tarballs,sha(Buffer.from(url))+'.tgz');
  currentTarball={index:n+1,total:items.size,url};phase=official?'download-official-tarball':'verify-offline-tarball';
  if(official)await downloadOfficialTarball(t,f,sig,transport);
  phase='verify-tarball-sri';if(!verifyOfficialTarball(f,t))throw Error('Missing or wrong official tarball');
  const bytes=fs.statSync(f).size;total+=bytes;receipts.push({url,integrity,bytes});
  if(++n%10===0)console.log('QA verified tarballs',n,'/',items.size);
 }
 currentTarball=undefined;phase='actual-target-manager-host-tests';
 const home=path.join(root,'qa-home');fs.mkdirSync(home);const fixtureTemp=shortHostedRoot?root:home;const env={PATH:path.dirname(node),HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home,TMPDIR:fixtureTemp,TEMP:fixtureTemp,TMP:fixtureTemp,CI:'true',...(shortHostedRoot?{VECTRAIL_TEST_OFFICIAL_SHORT_ROOT:'1'}:{}),VECTRAIL_TEST_OFFICIAL_FULL_PI_TARBALLS:tarballs,VECTRAIL_TEST_BUNDLED_NODE:node,VECTRAIL_TEST_OFFICIAL_DEEP:argv.includes('--deep')?'1':'0',VECTRAIL_TEST_OFFICIAL_HOST_INTEGRATIONS:hostIntegrations?'1':'0',...(hostIntegrations?{VECTRAIL_TEST_OFFICIAL_FFMPEG_BIN:ffmpegBin}:{}),...(process.platform==='win32'&&process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})};
 const v=spawnSync(node,[path.join(source,'node_modules/vitest/vitest.mjs'),'run','tests/v20-full-pi-runtime-manager.test.ts','--maxWorkers=1','--minWorkers=1'],{cwd:checkout,env,encoding:'utf8',timeout:process.platform==='win32'?2520000:1560000,maxBuffer:16*1024*1024});outcome={ok:v.status===0,actualPlatform:process.platform,arch:process.arch,node:plan.nodeVersion,planHash,lockHash:sha(fs.readFileSync(path.join(p,'package-lock.json'))),downloadBytes:total,tarballCount:items.size,elapsedMs:Date.now()-start,deep:argv.includes('--deep'),hostIntegrations,stdout:v.stdout,stderr:v.stderr,productionPolicy:'candidate-unapproved',receipts};if(!outcome.ok)throw Error('Actual target manager QA failed');
}catch(e){
 // The inputs are only pinned public npm URLs plus synthetic QA; emit the
 // failed phase and exact package so CI logs remain useful even if upload fails.
 const failedAt=failure(e);outcome={...outcome,ok:false,error:failedAt.error,failedAt,elapsedMs:Date.now()-start,receipts};
 console.error('FULL_PI_QA_FAILURE '+JSON.stringify(failedAt));process.exitCode=1;
}finally{
 try{
  // Explicit exclusive report path, never overwrite a prior proof.
  fs.writeFileSync(output,JSON.stringify(outcome,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log('FULL_PI_QA_REPORT '+JSON.stringify({ok:outcome.ok,verifiedTarballs:receipts.length,sha256:sha(fs.readFileSync(output)),file:path.basename(output)}));
 }catch(e){console.error('FULL_PI_QA_REPORT_WRITE_FAILED '+JSON.stringify({code:e?.code??null,error:String(e).slice(0,1000)}));process.exitCode=1;}
 finally{fs.rmSync(root,{recursive:true,force:true});}
}
