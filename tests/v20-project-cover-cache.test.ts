import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {ProjectCoverCache} from '../src/main/engine/projectCoverCache';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {createEmptyProject} from '../src/shared/project';
import {FFMPEG_BIN,fileHashKey} from '../src/main/engine/ffmpeg';
import type {RecentProjectCard} from '../src/shared/agentTypes';
import type {ProjectCoverResult} from '../src/shared/projectWorkspace';
let root:string,profile:string,svc:ProjectWorkspaceService,red:string,blue:string;
const image=(r:ProjectCoverResult)=>{expect(r.status).toBe('ready');return r.status==='ready'?Buffer.from(r.imageUrl.split(',')[1],'base64'):Buffer.alloc(0);};
function colorVideo(file:string,color:string){const r=spawnSync(FFMPEG_BIN,['-v','error','-f','lavfi','-i',`color=c=${color}:s=64x64:r=12:d=1`,'-threads','1','-c:v','libx264','-pix_fmt','yuv420p',file],{encoding:'utf8',timeout:10000});if(r.status!==0)throw Error('Cannot create synthetic local video: '+r.stderr);}
function pixel(jpeg:Buffer):number[]{const r=spawnSync(FFMPEG_BIN,['-v','error','-i','pipe:0','-vf','scale=1:1','-frames:v','1','-threads','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{input:jpeg,timeout:5000});expect(r.status).toBe(0);return [...r.stdout.slice(0,3)];}
function save(name:string,source:string,id:string){const file=path.join(root,name+'.vectrail'),p=createEmptyProject();p.workspace={id,name};p.assets=[{id:'asset',path:source,name:'fixture',kind:'video',duration:1,width:64,height:64,fps:12,hasAudio:false}];p.clips=[{id:'clip',kind:'video',assetID:'asset',trackID:p.videoTracks[0].id,start:2,duration:.8,sourceStart:0}];const store=new ProjectStore();store.project=p;store.saveToFile(file);store.dispose();return file;}
function card(file:string){const value=svc.list([file])[0];const verified=svc.coverCard(file,value.revision!);expect(verified?.exists).toBe(true);return verified!;}
function request(cache:ProjectCoverCache,c:RecentProjectCard){return cache.request(c,()=>svc.readCoverProject(c),()=>!!svc.coverCard(c.filePath,c.revision!));}
beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-project-cover-'));profile=path.join(root,'profile');fs.mkdirSync(profile);vi.stubEnv('VECTRAIL_CACHE_DIR',profile);svc=new ProjectWorkspaceService(root);red=path.join(root,'red.mp4');blue=path.join(root,'blue.mp4');});
afterEach(()=>{vi.unstubAllEnvs();fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
it('two actual saved projects have different genuine local covers, survive restart and revision update',async()=>{
 colorVideo(red,'red');colorVideo(blue,'blue');const f1=save('one',red,'11111111-1111-4111-8111-111111111111'),f2=save('two',blue,'22222222-2222-4222-8222-222222222222');const c1=card(f1),c2=card(f2);
 const cache=new ProjectCoverCache(profile);const [a,b]=await Promise.all([request(cache,c1),request(cache,c2)]);const first=image(a),second=image(b);const R=pixel(first),B=pixel(second);expect(R[0]).toBeGreaterThan(R[2]);expect(B[2]).toBeGreaterThan(B[0]);expect(first.equals(second)).toBe(false);
 const files=fs.readdirSync(path.join(profile,'ProjectCovers'));expect(files).toHaveLength(2);
 // New service instances simulate app restart, switching projects doesn't regenerate.
 const never=vi.fn(async()=>{throw Error('unexpected decode');});const restarted=new ProjectCoverCache(profile,never);expect(image(await request(restarted,c2))).toEqual(second);expect(image(await request(restarted,c1))).toEqual(first);expect(never).not.toHaveBeenCalled();
 save('one',blue,c1.workspaceId!);const updated=card(f1);expect(updated.revision).not.toBe(c1.revision);expect(svc.coverCard(f1,c1.revision!)).toBeUndefined();const changed=image(await request(new ProjectCoverCache(profile),updated));const C=pixel(changed);expect(C[2]).toBeGreaterThan(C[0]);expect(fs.readdirSync(path.join(profile,'ProjectCovers'))).toHaveLength(2);
},15000);
it('third saved project with missing source falls back, no unrelated path or project read',async()=>{
 const f=save('missing',path.join(root,'not-existent.mp4'),'33333333-3333-4333-8333-333333333333'),c=card(f);const generate=vi.fn(async()=>undefined);const cache=new ProjectCoverCache(profile,generate);expect((await request(cache,c)).status).toBe('unavailable');expect(generate).not.toHaveBeenCalled();expect(svc.coverCard(path.join(root,'unknown.vectrail'),c.revision!)).toBeUndefined();expect(fs.existsSync(path.join(profile,'ProjectCovers'))).toBe(false);
});
it('serial queue dedupes identical card and rejects outdated saved revision while decoding',async()=>{
 colorVideo(red,'red');colorVideo(blue,'blue');const f1=save('one',red,'11111111-1111-4111-8111-111111111111'),f2=save('two',red,'22222222-2222-4222-8222-222222222222');const c1=card(f1),c2=card(f2);let active=0,peak=0,release!:()=>void,entered!:()=>void;const gate=new Promise<void>(r=>release=r),ready=new Promise<void>(r=>entered=r);const fixture=spawnSync(FFMPEG_BIN,['-v','error','-i',red,'-frames:v','1','-threads','1','-f','image2','-vcodec','mjpeg','pipe:1'],{timeout:5000});expect(fixture.status).toBe(0);const decode=vi.fn(async()=>{active++;peak=Math.max(peak,active);entered();await gate;active--;return fixture.stdout;});
 const cache=new ProjectCoverCache(profile,decode),a=request(cache,c1),same=request(cache,c1),b=request(cache,c2);expect(a).toBe(same);await ready;save('one',blue,c1.workspaceId!);release();expect((await a).status).toBe('unavailable');expect((await b).status).toBe('ready');expect(peak).toBe(1);expect(fs.readdirSync(path.join(profile,'ProjectCovers'))).toHaveLength(1);
},10000);
it.skipIf(process.platform==='win32')('linked visual asset is refused; no off-project path probing',async()=>{
 colorVideo(red,'red');const linked=path.join(root,'link.mp4');fs.symlinkSync(red,linked);const f=save('linked',linked,'33333333-3333-4333-8333-333333333333'),c=card(f);const generate=vi.fn(async()=>undefined);expect((await request(new ProjectCoverCache(profile,generate),c)).status).toBe('unavailable');expect(generate).not.toHaveBeenCalled();
});

it('uses an already-created local asset thumbnail before any decode, persists it for restart',async()=>{colorVideo(red,'red');const f=save('existing-thumb',red,'44444444-4444-4444-8444-444444444444'),c=card(f);const fixture=spawnSync(FFMPEG_BIN,['-v','error','-i',red,'-frames:v','1','-threads','1','-f','image2','-vcodec','mjpeg','pipe:1'],{timeout:5000});expect(fixture.status).toBe(0);const thumbDir=path.join(profile,'Thumbs',fileHashKey(red)+'-8');fs.mkdirSync(thumbDir,{recursive:true});fs.writeFileSync(path.join(thumbDir,'f2.jpg'),fixture.stdout);const decode=vi.fn(async()=>{throw Error('existing thumbnail should be reused');});expect(image(await request(new ProjectCoverCache(profile,decode),c))).toEqual(fixture.stdout);expect(decode).not.toHaveBeenCalled();expect(fs.readdirSync(path.join(profile,'ProjectCovers'))).toHaveLength(1);});
