// Target candidate metadata only. A generated plan is never an approval.
// afterPack operates solely on the disposable package output; source plan is
// the audited baseline. Final artifact verification is read-only.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{gunzipSync,gzipSync}=require('node:zlib'),{spawnSync}=require('node:child_process');
const BASE='254cda47c2bb1bebd989e7ade23c13ae8d0fd109b850fea2780a9e314d807325',LOCK='c1d689504c7e95093c9500c8f4c8aa56a618105fd0ec966bf48179db3b67364a';
const sha=b=>createHash('sha256').update(b).digest('hex'),assert=(x,m)=>{if(!x)throw Error(m)};
function read(file,max=8*1024*1024){const s=fs.lstatSync(file);assert(s.isFile()&&!s.isSymbolicLink()&&s.size<=max,'Invalid bounded ordinary resource');return fs.readFileSync(file);}
function assertAbsent(p){try{fs.lstatSync(p);throw Error('Default package unexpectedly bundles a full SDK runtime');}catch(e){if(e.code!=='ENOENT')throw e;}}
function exactDir(dir,names){const s=fs.lstatSync(dir);assert(s.isDirectory()&&!s.isSymbolicLink(),'Invalid optional runtime resource directory');assert(JSON.stringify(fs.readdirSync(dir).sort())===JSON.stringify([...names].sort()),'Unexpected or missing optional runtime plan resource');}
// Guard the same first-party worker bytes against both the resource pin and
// the installed runtime inventory row, before any native package or SDK install.
function assertOwnedWorkerInventory(meta,expected,worker){const rows=expected.files.filter(f=>f.path==='full-session-worker.mjs');assert(rows.length===1&&rows[0].size===worker.length&&rows[0].sha256===sha(worker)&&meta.files['full-session-worker.mjs']===rows[0].sha256&&meta.installedBytes===expected.files.reduce((n,f)=>n+f.size,0),'Owned Full Pi worker inventory mismatch');}
function deriveFullPiCandidate(baseDir,node,platform=process.platform,arch=process.arch){
 const target=platform+'/'+arch;assert(['win32/x64','linux/x64','darwin/x64','darwin/arm64'].includes(target)&&platform===process.platform&&arch===process.arch,'Actual matching native target required');
 const raw=read(path.join(baseDir,'plan.json'),65536);assert(sha(raw)===BASE,'Audited source full Pi plan changed');const meta=JSON.parse(raw);assert(meta.releasePolicy==='candidate-unapproved'&&meta.sdkVersion==='1.12.0'&&meta.nodeVersion==='24.15.0','Invalid audited baseline plan');
 const names=Object.keys(meta.files);exactDir(baseDir,['plan.json',...names]);const files=new Map();for(const n of names){assert(/^[A-Za-z0-9_.-]{1,150}$/.test(n),'Invalid plan file name');const b=read(path.join(baseDir,n));assert(sha(b)===meta.files[n],'Audited source plan resource mismatch');files.set(n,b);}
 assert(sha(files.get('package-lock.json'))===LOCK,'Full Pi SDK lock mismatch');const expected=JSON.parse(gunzipSync(files.get('runtime-expected.json.gz'),{maxOutputLength:8*1024*1024}));assert(expected.lockSha256===LOCK&&expected.files.length===16239&&expected.files.reduce((s,x)=>s+x.size,0)===125069923,'Audited inventory mismatch');assertOwnedWorkerInventory(meta,expected,files.get('full-session-worker.mjs'));
 assert(path.isAbsolute(node),'Actual bundled Node absolute path required');const native=path.dirname(node);assert(fs.lstatSync(native).isDirectory()&&!fs.lstatSync(native).isSymbolicLink(),'Actual native runtime directory must not be linked');const nm=JSON.parse(read(path.join(native,'runtime.json'),65536));assert(nm.platform===platform&&nm.arch===arch&&nm.node===meta.nodeVersion&&nm.bundled===true&&nm.coreVersion==='1.12.0','Native bundled Node manifest mismatch');
 for(const [name,h] of [['worker.mjs',nm.workerHash],['THIRD_PARTY_NOTICES.txt',nm.noticeHash]])assert(sha(read(path.join(native,name)))===h,'Native Agent resource checksum mismatch');read(path.join(native,'NODE-LICENSE'),1024*1024);
 const nodeHash=sha(read(node,250*1024*1024)),out=spawnSync(node,['-p','JSON.stringify({platform:process.platform,arch:process.arch,version:process.versions.node})'],{encoding:'utf8',timeout:10000,maxBuffer:65536,windowsHide:true,env:{PATH:native,...(platform==='win32'&&process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})}});
 assert(out.status===0,'Actual package Node identity query failed');const identity=JSON.parse(out.stdout);assert(identity.platform===platform&&identity.arch===arch&&identity.version===meta.nodeVersion&&sha(read(node,250*1024*1024))===nodeHash,'Actual package Node identity changed/mismatch');
 expected.platform=platform;expected.arch=arch;const gz=gzipSync(Buffer.from(JSON.stringify(expected,null,2)+'\n'),{level:9});files.set('runtime-expected.json.gz',gz);meta.files['runtime-expected.json.gz']=sha(gz);meta.platform=platform;meta.arch=arch;meta.nodeSha256=nodeHash;meta.releasePolicy='candidate-unapproved';
 const plan=Buffer.from(JSON.stringify(meta)+'\n');files.set('plan.json',plan);return {target,files,meta,planSha256:sha(plan),nodeSha256:nodeHash,inventorySha256:sha(gz),lockSha256:LOCK,allowBundledDistribution:false,allowOfficialLocal:false};
}
// Digest product source bytes on actual native checkout, excluding only the
// approval map itself and standard generated dependency/cache directories.
// QA tree/report references stay distinct; the map-only approval edit is the
// one deliberate exception to identical tested product code.
function sourceContentSha256(root){
 const mapPath='src/shared/fullPiLocalReleaseApprovals.json',files=[];
 const walk=rel=>{const dir=path.join(root,rel);for(const n of fs.readdirSync(dir).sort()){if(['node_modules','.git','qa-cache','dist','dist-electron','release'].includes(n))continue;const r=(rel+'/'+n).replace(/\\/g,'/'),f=path.join(root,r),s=fs.lstatSync(f);assert(!s.isSymbolicLink(),'Unexpected linked product source');if(s.isDirectory())walk(r);else if(s.isFile()&&r!==mapPath)files.push(r);}};
 for(const d of ['src','scripts','native-agent','native-agent-full','plugins','build','resources/full-pi-plan'])walk(d);
 for(const n of ['package.json','package-lock.json','electron-builder.yml','tsconfig.json','tsconfig.main.json','vite.config.ts'])files.push(n);
 files.sort();const h=createHash('sha256');for(const n of files){const b=read(path.join(root,n),64*1024*1024);h.update(n+'\0'+b.length+'\0');h.update(b);}return h.digest('hex');
}
function verifyCandidateDirectory(dir,candidate){exactDir(dir,[...candidate.files.keys()]);let bytes=0;for(const [n,want] of candidate.files){const got=read(path.join(dir,n));assert(sha(got)===sha(want),'Packaged optional target plan resource mismatch: '+n);bytes+=got.length;}assert(bytes<=1200*1024,'Optional plan exceeds size limit');return bytes;}
function checkCompiledApproval(resources,sourceRoot,candidate){
 const rel='src/shared/fullPiLocalReleaseApprovals.json',compiled=path.join('dist-electron','shared','fullPiLocalReleaseApprovals.json'),module=path.join('dist-electron','shared','fullPiReleaseApproval.js'),sourceBytes=read(path.join(sourceRoot,rel),65536),asar=require('@electron/asar'),app=path.join(resources,'app.asar');
 // Production package and build use the exact same static approval bytes and
 // validator; do not accept an application-data override or packaged report.
 const builtMap=read(path.join(sourceRoot,compiled),65536),builtModule=read(path.join(sourceRoot,module),128*1024);
 assert(JSON.stringify(JSON.parse(sourceBytes))===JSON.stringify(JSON.parse(builtMap))&&sha(asar.extractFile(app,compiled))===sha(builtMap)&&sha(asar.extractFile(app,module))===sha(builtModule),'Packaged approval manifest/validator differs from compiled application source');
 const approver=require(path.join(sourceRoot,module)),records=approver.validateFullPiReleaseApprovals(JSON.parse(sourceBytes)),a=records[candidate.target];
 assert(approver.allowBundledFullPiDistribution===false,'Bundled SDK distribution is forbidden');
 if(a){assert(approver.matchesFullPiApprovalPlan(a,candidate.meta,candidate.planSha256)&&a.sourceContentSha256===sourceContentSha256(sourceRoot),'Official local approval does not match actual target plan or reviewed source');}
 return !!a;
}
function verifyPackagedFullPiPlan(resources,sourceRoot=path.resolve(__dirname,'..')){
 assertAbsent(path.join(resources,'native-agent-full'));const native=path.join(resources,'native-agent'),node=path.join(native,process.platform==='win32'?'node.exe':'node'),candidate=deriveFullPiCandidate(path.join(sourceRoot,'resources/full-pi-plan'),node),bytes=verifyCandidateDirectory(path.join(resources,'full-pi-plan'),candidate),allowOfficialLocal=checkCompiledApproval(resources,sourceRoot,candidate);
 return {target:candidate.target,sourceContentSha256:sourceContentSha256(sourceRoot),planSha256:candidate.planSha256,nodeSha256:candidate.nodeSha256,inventorySha256:candidate.inventorySha256,lockSha256:candidate.lockSha256,bytes,files:candidate.files.size,embeddedFullSdk:false,releasePolicy:'candidate-unapproved',allowOfficialLocal,allowBundledDistribution:false};
}
function preparePackagedFullPiPlan(resources,sourceRoot=path.resolve(__dirname,'..')){
 assertAbsent(path.join(resources,'native-agent-full'));const dir=path.join(resources,'full-pi-plan'),base=path.join(sourceRoot,'resources/full-pi-plan'),node=path.join(resources,'native-agent',process.platform==='win32'?'node.exe':'node'),candidate=deriveFullPiCandidate(base,node);
 // First verify Electron copied the exact audited template. Never rewrite
 // source, user profile, a signed artifact, or an already-existing target plan.
 exactDir(dir,[...candidate.files.keys()]);for(const n of candidate.files.keys())assert(sha(read(path.join(dir,n)))===sha(read(path.join(base,n))),'Pack source template mismatch');
 assert(path.resolve(dir)!==path.resolve(base)&&fs.realpathSync(dir)!==fs.realpathSync(base),'Refuse changing source plan resources');
 // Reject approval mismatches before mutating disposable packaging output.
 checkCompiledApproval(resources,sourceRoot,candidate);
 for(const n of ['runtime-expected.json.gz','plan.json']){const dst=path.join(dir,n),tmp=dst+'.target-plan.tmp';fs.writeFileSync(tmp,candidate.files.get(n),{flag:'wx'});fs.renameSync(tmp,dst);}
 return verifyPackagedFullPiPlan(resources,sourceRoot);
}
module.exports={assertOwnedWorkerInventory,deriveFullPiCandidate,sourceContentSha256,verifyCandidateDirectory,checkCompiledApproval,verifyPackagedFullPiPlan,preparePackagedFullPiPlan};
