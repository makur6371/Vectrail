/** Test-only hosted source process. No production policy map or packaged app changes. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const crypto=require('node:crypto'),zlib=require('node:zlib'),Module=require('node:module');
const BASE='a83e3891bd27324132d0bc30523abfe690d2dff31616388182f8893e4e22b425';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');const norm=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
function beneath(a,b){const r=path.relative(a,b);assert(r&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r),'QA path escaped owned root');}
function dir(p){assert(path.isAbsolute(p));assert(fs.lstatSync(p).isDirectory()&&!fs.lstatSync(p).isSymbolicLink());assert.equal(norm(fs.realpathSync(p)),norm(p));return p;}
function file(p,max=8*1024*1024){const s=fs.lstatSync(p);assert(s.isFile()&&!s.isSymbolicLink()&&s.size>0&&s.size<=max);assert.equal(norm(fs.realpathSync(p)),norm(p));return fs.readFileSync(p);}
const json=p=>JSON.parse(file(p).toString('utf8'));
function verifyPlan({source,planDir,node,evidence,shaRef}){
 const sourcePlan=dir(path.join(source,'resources','full-pi-plan')),baseRaw=file(path.join(sourcePlan,'plan.json')),raw=file(path.join(dir(planDir),'plan.json'));assert.equal(sha(baseRaw),BASE);const base=JSON.parse(baseRaw),plan=JSON.parse(raw),proof=json(evidence);
 assert(proof.sourceRef===shaRef&&proof.target===process.platform+'/'+process.arch&&proof.basePlanSha256===BASE&&proof.nodeVersion==='24.15.0'&&proof.releasePolicy==='candidate-unapproved'&&!proof.allowOfficialLocal&&!proof.allowBundledDistribution&&!proof.finalPackageVerified&&Object.keys(proof.approvedOfficialLocal).length===0,'Candidate evidence not an unapproved same-source target');
 assert.equal(sha(raw),proof.planSha256);assert.equal(sha(file(node,250*1024*1024)),proof.nodeSha256);assert.equal(plan.nodeSha256,proof.nodeSha256);assert.equal(plan.platform+'/'+plan.arch,proof.target);
 const names=Object.keys(base.files).sort();assert.deepEqual(fs.readdirSync(planDir).sort(),['plan.json',...names].sort());assert.deepEqual(Object.keys(plan.files).sort(),names);
 for(const n of names){const a=file(path.join(sourcePlan,n)),b=file(path.join(planDir,n));assert.equal(sha(a),base.files[n]);assert.equal(sha(b),plan.files[n]);if(n==='runtime-expected.json.gz'){const old=JSON.parse(zlib.gunzipSync(a,{maxOutputLength:8*1024*1024})),next=JSON.parse(zlib.gunzipSync(b,{maxOutputLength:8*1024*1024}));assert.deepEqual(next,{...old,platform:process.platform,arch:process.arch});}else assert.deepEqual(b,a,`Changed candidate resource: ${n}`);}
 assert.deepEqual(plan,{...base,platform:process.platform,arch:process.arch,nodeSha256:proof.nodeSha256,files:{...base.files,'runtime-expected.json.gz':plan.files['runtime-expected.json.gz']}});return proof;
}
function installQaAuthority(config,app){
 assert(!app.isPackaged&&process.platform==='win32'&&process.arch==='x64'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REPOSITORY==='makur6371/Vectrail'&&process.env.GITHUB_REF==='refs/heads/qa/v20-new-home-review-20261231','Hosted source QA only');
 const source=dir(config.source),run=dir(config.run),cache=dir(config.cache),node=config.node,planDir=dir(config.planDir),tarballs=dir(config.tarballs),runner=dir(process.env.RUNNER_TEMP);
 beneath(path.join(source,'qa-cache'),run);beneath(run,cache);beneath(runner,planDir);beneath(runner,tarballs);assert.equal(norm(process.env.VECTRAIL_CACHE_DIR),norm(cache));assert.equal(norm(app.getPath('userData')),norm(path.join(cache,'ElectronUserData')));assert.equal(config.shaRef,process.env.GITHUB_SHA);assert.equal(norm(node),norm(path.join(source,'resources','native-agent','node.exe')));
 assert.equal(norm(source),norm(process.env.GITHUB_WORKSPACE));assert.equal(norm(config.evidence),norm(path.join(path.dirname(planDir),'candidate-evidence.json')));
 const evidence=verifyPlan(config),main=path.join(source,'dist-electron','main');assert.equal(norm(process.env.WB_QA_MAIN),norm(path.join(main,'index.js')));
 const pinFile=path.join(main,'magic','fullPiRuntimePlan.js'),pin=String(file(pinFile));assert.equal(pin.split(BASE).length,2,'Unexpected compiled plan pin');const pinId=require.resolve(pinFile);assert(!require.cache[pinId],'QA must install prior to product manager load');
 // Compile exact existing module in-memory, with the verified candidate hash substituted. No on-disk mutation.
 const compiled=new Module(pinId,module);compiled.filename=pinId;compiled.paths=Module._nodeModulePaths(path.dirname(pinId));require.cache[pinId]=compiled;
 try{compiled._compile(pin.replace(BASE,evidence.planSha256),pinId);compiled.loaded=true;}catch(e){delete require.cache[pinId];throw e;}
 const managerModule=require(path.join(main,'magic','fullPiRuntimeManager.js')),original=managerModule.FullPiRuntimeManager;const policy=managerModule.fullPiRuntimeReleasePolicy();assert(!policy.downloadAllowed&&!policy.activationAllowed,'Original production policy must remain blocked');
 let constructed=false;managerModule.FullPiRuntimeManager=class extends original{constructor(host){assert(!constructed,'Only one scoped runtime manager permitted');constructed=true;assert.equal(norm(host.runtimeRoot()),norm(path.join(cache,'Runtime','FullPiLocal')));assert.equal(norm(host.bundledNode()),norm(node));assert(!host.policy().downloadAllowed&&!host.policy().activationAllowed);super({...host,planDirectory:()=>planDir,policy:()=>{assert(host.isProfileCurrent()&&norm(host.runtimeRoot())===norm(path.join(cache,'Runtime','FullPiLocal')),'QA profile changed');return {downloadAllowed:true,activationAllowed:true,reason:'Hosted source QA only; original package policy blocked'};},transport:async()=>{throw Error('QA runtime must use verified offline files; online install refused');}});}};
 fs.appendFileSync(path.join(run,'full-runtime-qa-evidence.jsonl'),JSON.stringify({kind:'test-only-authority',productPolicyBlocked:true,fullCandidateUnapproved:true,sourceRef:config.shaRef,target:evidence.target,planSha256:evidence.planSha256,nodeSha256:evidence.nodeSha256,originalCompiledSha256:sha(Buffer.from(pin)),inMemoryCompiledSha256:sha(Buffer.from(pin.replace(BASE,evidence.planSha256)))})+'\n');
}
module.exports={verifyPlan,installQaAuthority};
