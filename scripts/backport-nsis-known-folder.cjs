// Build-time only, pinned app-builder-lib@25.1.8, exact upstream #9769 backport.
// Keep known-folder redirect/fallback semantics; no register/preseed/uninstall changes.
// This is intentionally fail-closed when the dependency/template differs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const oldHash='afa9046492317e72e79e022cdb1f42edba4687ea605300bfc01c002f3106201c';
const expectedAfter='448e79f0619e7c72a0393d229000a11d4d4b706743dd84086c1ce7c9e9a1c5f5';
// Exact replacement hunk from electron-builder PR #9769, MIT upstream attribution retained.
const before=[
'      System::Store S',
'      # Win7 has a per-user programfiles known folder and this can be a non-default location',
'      System::Call \'SHELL32::SHGetKnownFolderPath(g "${FOLDERID_UserProgramFiles}", i ${KF_FLAG_CREATE}, p 0, *p .r2)i.r1\'',
'      ${If} $1 == 0',
'        System::Call \'*$2(&w${NSIS_MAX_STRLEN} .s)\'',
'        StrCpy $0 $1',
'        System::Call \'OLE32::CoTaskMemFree(p r2)\'',
'      ${endif}',
'      System::Store L'
].join('\n');
const after=[
'      Push $1',
'      Push $2',
'      # UserProgramFiles is the per-user install root and can be a non-default location',
'      StrCpy $2 0',
'      System::Call \'SHELL32::SHGetKnownFolderPath(g "${FOLDERID_UserProgramFiles}", i ${KF_FLAG_CREATE}, p 0, *p .r2)i.r1\'',
'      ${If} $1 == 0',
'        System::Call \'KERNEL32::lstrcpynW(w .r0, p r2, i ${NSIS_MAX_STRLEN})p\'',
'      ${endif}',
'      # SHGetKnownFolderPath may return allocated memory even on failure',
'      ${If} $2 != 0',
'        System::Call \'OLE32::CoTaskMemFree(p r2)\'',
'      ${endif}',
'      Pop $2',
'      Pop $1'
].join('\n');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function transform(bytes){
 assert.equal(digest(bytes),oldHash,'Unexpected app-builder-lib 25.1.8 template identity; refusing unreviewed patch');
 const text=bytes.toString('utf8');assert.equal(text.split(before).length,2,'Expected exactly one known-folder compatibility hunk');
 const result=Buffer.from(text.replace(before,after));assert.equal(digest(result),expectedAfter,'Backport output fingerprint differs');
 // Verify surrounding template bytes exactly unchanged, not only presence of call.
 assert(Buffer.from(result.toString('utf8').replace(after,before)).equals(bytes),'Unexpected unrelated template change');
 return result;
}
function main(){
 const mode=process.argv[2]||'--apply';
 assert(['--apply','--verify-only'].includes(mode),'Only --apply/--verify-only accepted');
 const packageRoot=path.resolve(process.cwd(),'node_modules','app-builder-lib');
 assert.equal(JSON.parse(fs.readFileSync(path.join(packageRoot,'package.json'),'utf8')).version,'25.1.8');
 const template=path.join(packageRoot,'templates','nsis','multiUser.nsh');
 assert(fs.lstatSync(template).isFile()&&!fs.lstatSync(template).isSymbolicLink());
 const bytes=fs.readFileSync(template),result=transform(bytes);
 console.log(JSON.stringify({upstream:'https://github.com/electron-userland/electron-builder/pull/9769',verifiedVersion:'25.1.8',beforeSha256:digest(bytes),afterSha256:digest(result),mode}));
 if(mode==='--apply'){fs.writeFileSync(template,result);assert.equal(digest(fs.readFileSync(template)),digest(result));}
}
if(require.main===module)main();
module.exports={transform,digest,oldHash};
