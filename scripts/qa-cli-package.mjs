#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const evidenceRoot=path.join(repo,'qa-cache','cli-release');
const pack=JSON.parse(fs.readFileSync(path.join(evidenceRoot,'package-evidence.json'),'utf8'));
const archive=path.resolve(process.argv[2]||pack.archive);
const base=fs.mkdtempSync(path.join(evidenceRoot,'install-'));
const install=path.join(base,'consumer'), work=path.join(base,'sample work');
fs.mkdirSync(install);fs.mkdirSync(work);
fs.writeFileSync(path.join(install,'package.json'),JSON.stringify({name:'isolated-cli-consumer',version:'0.0.0',private:true}));
const npm=process.env.npm_execpath;
assert.ok(npm&&fs.existsSync(npm),'Run via npm run qa:cli-package');
const env={...process.env,VECTRAIL_CACHE_DIR:path.join(base,'cache'),VECTRAIL_CLI_RUNTIME_DIR:path.join(base,'cli-runtime')};
function run(exe,args,cwd=work){
 const r=spawnSync(exe,args,{cwd,env,windowsVerbatimArguments:process.platform==='win32'&&exe===(process.env.ComSpec||'cmd.exe'),encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:32*1024*1024});
 if(r.error||r.status!==0)throw Error('Command failed: '+(r.error?.message??r.status)+'\n'+(r.stdout||'')+'\n'+(r.stderr||''));
 return r.stdout;
}
run(process.execPath,[npm,'install','--no-audit','--no-fund','--prefer-offline','--save-exact',archive],install);
const shim=path.join(install,'node_modules','.bin',process.platform==='win32'?'vectrail.cmd':'vectrail');
assert.ok(fs.existsSync(shim));
function cli(...args){
 const raw=process.platform==='win32'
 ?run(process.env.ComSpec||'cmd.exe',['/d','/s','/c','call "'+shim+'" '+args.map(a=>{assert.ok(!/["%&|<>^\r\n]/.test(a));return '"'+a+'"';}).join(' ')])
 :run(shim,args);
 const r=JSON.parse(raw.replace(/^\uFEFF/,''));assert.equal(r.ok,true);return r;
}
const evidence={candidate:pack.sha256,platform:process.platform,arch:process.arch,node:process.version,steps:[]};
const step=name=>{evidence.steps.push(name);console.log(name);};
const argFile=(file,args)=>{fs.writeFileSync(path.join(work,file),JSON.stringify(args));return file;};
let started=false,sse;
try{
 const help=cli('--help');assert.equal(help.name,'vectrail');assert.equal(help.version,pack.version);step('Installed bin help and package version');
 const runtime=cli('env');
 assert.ok(runtime.codeMotion.ready,JSON.stringify(runtime.codeMotion));assert.ok(runtime.reviewWebUi.ready);
 assert.ok(runtime.codeMotion.electronBinary.startsWith(install));assert.ok(runtime.reviewWebUi.distDir.startsWith(install));
 step('Packaged browser, Three.js, npm-hoisted Electron properly resolved');
 run(runtime.ffmpeg.ffmpegPath,['-y','-f','lavfi','-i','testsrc=size=640x360:rate=24:duration=3','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=3','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','sample.mp4']);
 const state=cli('serve','--create','demo.vectrail','--width','640','--height','360','--fps','24','--port','0');started=true;
 const review=new URL(state.url), baseUrl=review.origin;
 const html=await(await fetch(review)).text();assert.ok(html.includes('<html'));
 const script=html.match(/<script[^>]*src="([^"]+)"/)?.[1];assert.ok(script);
 const bundle=await fetch(new URL(script,review));assert.equal(bundle.status,200);assert.ok((await bundle.arrayBuffer()).byteLength>10000);
 step('Loopback actual browser HTML and JS');
 const token=review.searchParams.get('token');assert.ok(token);
 const response=await fetch(baseUrl+'/api/review/events?token='+encodeURIComponent(token));assert.equal(response.status,200);
 sse=response.body.getReader();let buf='';
 async function event(){
  while(!buf.includes('\n\n')){
   const c=await Promise.race([sse.read(),new Promise((_,rej)=>{const t=setTimeout(()=>rej(Error('SSE timeout')),5000);t.unref();})]);assert.ok(!c.done);buf+=new TextDecoder().decode(c.value);
  }
  const i=buf.indexOf('\n\n'), piece=buf.slice(0,i);buf=buf.slice(i+2);
  const line=piece.split('\n').find(l=>l.startsWith('data: '));return line?JSON.parse(line.slice(6)):event();
 }
 const first=await event();
 const imp=cli('import','sample.mp4');const asset=imp.result.imported[0];
 const placed=cli('apply','tool','add_clip','--args-file',argFile('clip.json',{asset_id:asset.id,start:0,track:'V1'}));
 const clip=placed.result.added.find(c=>c.kind!=='audio');
 cli('cut','--clip',clip.id,'--time','1.5');
 const beforeEvidence=cli('inspect','snapshot');
 const firstHalf=beforeEvidence.project.clips.find(c=>c.id===clip.id);
 assert.ok(firstHalf&&Math.abs(firstHalf.duration-1.5)<0.05);
 assert.ok(Number.isFinite(asset.duration)&&Math.abs(asset.duration-3)<0.1);
 const percent=Math.round(firstHalf.duration/asset.duration*100);
 assert.equal(percent,50);
 const motionParams={title:'Synthetic split progress',subtitle:percent+'%|First half of synthetic fixture',duration:1.5,themeId:'telemetry'};
 // The new factual resource contract must reject the old shortcut without evidence.
 assert.throws(()=>cli('apply','resource','od_edu_stat','--start','1.5','--params-file',argFile('motion.json',motionParams)),/Evidence required/);
 const afterDenied=cli('inspect','snapshot');
 assert.deepEqual(afterDenied.project,beforeEvidence.project);
 assert.equal(afterDenied.canUndo,beforeEvidence.canUndo);
 step('Factual resource missing evidence rejected without project mutation');
 // Use the explicit MCP tool path of the installed CLI, with the real synthetic
 // media and first split clip IDs. This number is computed from their measured durations.
 const declaredEvidence=[{kind:'asset',ref:asset.id},{kind:'clip',ref:firstHalf.id}];
 const motion=cli('apply','tool','apply_editing_resource','--args-file',argFile('motion-with-evidence.json',{
   resource_id:'od_edu_stat',start:1.5,parameters:motionParams,evidence_refs:declaredEvidence
 })).result;
 assert.ok(motion.ok&&motion.project_changed);
 assert.deepEqual(motion.declared_evidence_refs,declaredEvidence);
 assert.match(motion.evidence_status,/not independently verified/);
 assert.equal(motion.applied_parameters.subtitle,motionParams.subtitle);
 assert.ok(motion.affected_clips.length>0);
 step('Factual resource with actual synthetic asset/clip evidence applied');
 let newest=first;
 for(let i=0;i<12;i++){newest=await event();if(newest.revision>first.revision&&newest.snapshot.project.clips.some(c=>c.start>=1.5))break;}
 assert.ok(newest.revision>first.revision);step('Media import / add clip / split / real Code Motion / live SSE');
 cli('undo','1');
 cli('apply','tool','add_title','--args-file',argFile('title.json',{text:'安装包字幕',start:0,duration:1.2}));
 cli('save','demo.vectrail');
 cli('export','result.mp4','--height','360','--quality','web');
 assert.ok(fs.existsSync(path.join(work,'demo.vectrail')));
 const output=JSON.parse(run(runtime.ffprobePath,['-v','error','-show_entries','stream=codec_name,width,height:format=duration','-of','json','result.mp4']));
 const video=output.streams.find(s=>s.codec_name==='h264');assert.equal(video?.height,360);assert.ok(output.streams.some(s=>s.codec_name==='aac'));assert.ok(Number(output.format.duration)>2);
 evidence.output=output;step('Undo / add title / save / actual H264 export / ffprobe');
 await sse.cancel();sse=undefined;cli('stop');started=false;assert.ok(!fs.existsSync(path.join(work,'demo.vectrail.lock')));
 step('Daemon shutdown / lock release');evidence.ok=true;
}finally{
 if(sse)await sse.cancel().catch(()=>{});
 if(started)try{cli('stop')}catch(e){console.error('Cleanup failed: '+e.message);}
 fs.writeFileSync(path.join(base,'smoke-evidence.json'),JSON.stringify(evidence,null,2)+'\n');console.log('Evidence:',path.join(base,'smoke-evidence.json'));
}
