import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {execFileSync} from 'node:child_process';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ScopedLinkImportService,exactHttpsUrl,isPublicIpv4,probeScopedMp4,type LinkApproval,type ScopedLinkWorkspace,type ResponseBody} from '../src/main/plugins/media-import/scopedLinkImport';

const owner={sessionId:'s',workspaceId:'p',revision:'r1'};
const direct='https://cdn.authorized.com/owned.mp4';
const source='https://www.douyin.com/video/123';
const request={...owner,requestId:'request1',url:direct,route:'direct_https' as const};
let root:string;
beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vscope-link-'));});
afterEach(()=>{fs.rmSync(root,{recursive:true,force:true});});
const response=(body:Buffer,contentType='video/mp4',status=200,length=body.length):ResponseBody=>({body:Readable.from([body]),status,contentLength:length,contentType});
const synthetic=Buffer.from('mock-synthetic-video-bytes');
function fixture(){
 const store=new ProjectStore(true);
 let workspace:ScopedLinkWorkspace|undefined={workspaceId:'p',revision:'r1',assetRoot:root,store};
 let enabled=true, publicAllowed=true;
 const approve=vi.fn(async(_req:Readonly<LinkApproval>)=>true);
 const open=vi.fn(async(_url:string,_signal:AbortSignal)=>response(synthetic));
 const probe=vi.fn(async(_file:string,_signal:AbortSignal)=>({width:640,height:360,duration:1,fps:24,hasAudio:false}));
 const service=new ScopedLinkImportService(()=>workspace,()=>enabled,()=>publicAllowed,approve,open,probe,1024);
 return {service,store,approve,open,probe,change:(w:ScopedLinkWorkspace|undefined)=>workspace=w,revoke:()=>{publicAllowed=false;},disable:()=>enabled=false,getWorkspace:()=>workspace};
}
describe('scoped authorized link import',()=>{
 it('rejects non HTTPS/private literal/credentials and private DNS addresses',()=>{
   for(const u of ['http://example.com/x','https://127.0.0.1/a','https://2130706433/x','https://[::1]/x','https://a.local/x','https://user:pw@example.com/x','https://cdn.authorized.com:8443/x','https://cdn.authorized.com/x#y','https://cdn.authorized.com/a https://x.com/b'])expect(()=>exactHttpsUrl(u)).toThrow();
   for(const a of ['10.0.0.1','127.0.0.1','169.254.169.254','100.64.1.1','172.16.0.1','192.168.1.1','198.18.0.0','203.0.113.1','224.0.0.1','::ffff:127.0.0.1'])expect(isPublicIpv4(a)).toBe(false);
   expect(isPublicIpv4('8.8.8.8')).toBe(true);
 });
 it('denied consent causes zero network and creates no staging directory',async()=>{
   const f=fixture();f.approve.mockResolvedValueOnce(false);
   const job=f.service.start(request);expect(await f.service.wait(owner,job.operationId)).toMatchObject({state:'cancelled',errorCode:'denied'});
   expect(f.open).not.toHaveBeenCalled();expect(f.store.project.assets).toHaveLength(0);expect(fs.readdirSync(root)).toEqual([]);
 });
 it('direct route stages exact approved video and commits one actual asset ID once',async()=>{
   const f=fixture();const job=f.service.start(request),duplicate=f.service.start(request);
   expect(duplicate.operationId).toBe(job.operationId);
   const result=await f.service.wait(owner,job.operationId);
   expect(result).toMatchObject({state:'imported',processedBytes:synthetic.length,importedAssetIds:f.store.project.assets.map(a=>a.id)});
   expect(result.importedAssetIds).toHaveLength(1);expect(f.approve).toHaveBeenCalledTimes(1);expect(f.open).toHaveBeenCalledTimes(1);
   expect(f.approve.mock.calls[0][0]).toMatchObject({phase:'download',url:direct,recipient:'cdn.authorized.com',requiresRightsConfirmation:true});
   const asset=f.store.project.assets[0];expect(fs.readFileSync(asset.path)).toEqual(synthetic);expect(f.store.undoStack).toHaveLength(1);
   expect(JSON.stringify(result)).not.toContain(direct);
   expect(()=>f.service.status({...owner,sessionId:'other'},job.operationId)).toThrow();
   expect(()=>f.service.start({...request,url:'https://other.com/video.mp4'})).toThrow('Conflicting');
   f.store.undo();expect(f.service.status(owner,job.operationId)).toMatchObject({state:'receipt_unverified',importedAssetIds:[]});
   expect(fs.existsSync(asset.path)).toBe(true);
 });
 it('actual BugPk parser requires separate source disclosure and direct CDN consent',async()=>{
   const f=fixture();
   f.open.mockImplementation(async url=>url.startsWith('https://api.bugpk.com/api/')?
     response(Buffer.from(JSON.stringify({code:200,data:{url:direct,height:360,size:synthetic.length,title:'private'}})),'application/json'):response(synthetic));
   const job=f.service.start({...request,url:source,route:'bugpk'});const result=await f.service.wait(owner,job.operationId);
   expect(result.state).toBe('imported');expect(f.approve.mock.calls.map(c=>c[0].phase)).toEqual(['resolve','download']);
   expect(f.approve.mock.calls[0][0]).toMatchObject({url:source,recipient:'api.bugpk.com'});
   expect(f.approve.mock.calls[1][0]).toMatchObject({url:direct,recipient:'cdn.authorized.com'});
   expect(f.open.mock.calls[0][0]).toContain(encodeURIComponent(source));expect(f.open.mock.calls[1][0]).toBe(direct);
 });
 it('denying second consent prevents download and revoking resolver permission prevents request',async()=>{
   const f=fixture();f.approve.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
   f.open.mockResolvedValueOnce(response(Buffer.from(JSON.stringify({code:200,data:{url:direct,height:360}})),'application/json'));
   const job=f.service.start({...request,url:source,route:'bugpk'});expect(await f.service.wait(owner,job.operationId)).toMatchObject({state:'cancelled',errorCode:'denied'});
   expect(f.open).toHaveBeenCalledTimes(1);expect(f.store.project.assets).toHaveLength(0);
   const g=fixture();g.revoke();const p=g.service.start({...request,url:source,route:'bugpk'});
   expect((await g.service.wait(owner,p.operationId)).state).toBe('failed');expect(g.open).not.toHaveBeenCalled();
 });
 it('rejects resolver result pointing to private target before second approval',async()=>{
   const f=fixture();f.open.mockResolvedValueOnce(response(Buffer.from(JSON.stringify({code:200,data:{url:'https://127.0.0.1/private.mp4'}})),'application/json'));
   const job=f.service.start({...request,url:source,route:'bugpk'});expect((await f.service.wait(owner,job.operationId)).state).toBe('failed');
   expect(f.approve).toHaveBeenCalledTimes(1);expect(f.open).toHaveBeenCalledTimes(1);
 });
 it('rejects redirection, oversize, truncation, nonvideo type before project commit',async()=>{
   for(const res of [response(synthetic,'video/mp4',302),response(synthetic,'video/mp4',200,1025),response(synthetic,'video/mp4',200,synthetic.length+1),response(synthetic,'text/html')]){
     const f=fixture();f.open.mockResolvedValueOnce(res);const j=f.service.start(request);
     expect((await f.service.wait(owner,j.operationId)).state).toBe('failed');expect(f.store.project.assets).toHaveLength(0);expect(f.probe).not.toHaveBeenCalled();expect(fs.readdirSync(root)).toEqual([]);
   }
 });
 it('cancel during user approval stops immediately with no request or staging',async()=>{
   const f=fixture();let resolve!: (yes:boolean)=>void;
   f.approve.mockImplementationOnce(()=>new Promise(r=>resolve=r));const j=f.service.start(request);
   f.service.cancel(owner,j.operationId);
   expect((await f.service.wait(owner,j.operationId)).state).toBe('cancelled');resolve(true);
   expect(f.open).not.toHaveBeenCalled();
 });
 it('abort after transfer before probe commit, project revision changed or plugin disabled',async()=>{
   for(const mode of ['cancel','stale','disable']){
     const f=fixture();let resume!:()=>void,entered!:()=>void;const started=new Promise<void>(r=>entered=r);
     f.probe.mockImplementationOnce(async()=>{entered();await new Promise<void>(r=>resume=r);return {width:640,height:360,duration:1,fps:24,hasAudio:false};});
     const j=f.service.start(request);await started;
     if(mode==='cancel')f.service.cancel(owner,j.operationId);
     else if(mode==='stale')f.change({...f.getWorkspace()!,revision:'r2'});
     else f.disable();
     resume();
     expect(['cancelled','stale','failed']).toContain((await f.service.wait(owner,j.operationId)).state);
     expect(f.store.project.assets).toHaveLength(0);expect(fs.readdirSync(root)).toEqual([]);
   }
 });
 it('rejects altered staged bytes after verification and never commits',async()=>{
   const f=fixture();f.probe.mockImplementationOnce(async file=>{fs.writeFileSync(file,Buffer.alloc(synthetic.length));return {width:640,height:360,duration:1,fps:24,hasAudio:false};});
   const j=f.service.start(request);expect(await f.service.wait(owner,j.operationId)).toMatchObject({state:'failed',errorCode:'invalid_media'});
   expect(f.store.project.assets).toHaveLength(0);expect(fs.readdirSync(root)).toEqual([]);
 });
 it('real FFprobe validates local pure synthetic MP4, rejects false content',async()=>{
   const file=path.join(root,'synthetic.mp4');
   execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=black:s=64x64:r=24:d=0.25','-c:v','mpeg4','-threads','1','-y',file],{timeout:10000});
   const meta=await probeScopedMp4(file,new AbortController().signal);
   expect(meta).toMatchObject({width:64,height:64,fps:24,hasAudio:false});expect(meta.duration).toBeGreaterThan(0);
   const bad=path.join(root,'bad.mp4');fs.writeFileSync(bad,synthetic);
   await expect(probeScopedMp4(bad,new AbortController().signal)).rejects.toThrow();
   const store=new ProjectStore(true);
   const body=fs.readFileSync(file);const service=new ScopedLinkImportService(()=>({workspaceId:'p',revision:'r1',assetRoot:root,store}),()=>true,()=>false,async()=>true,async()=>response(body),probeScopedMp4,1024*1024);
   const job=service.start(request);const result=await service.wait(owner,job.operationId);
   expect(result.state).toBe('imported');expect(result.importedAssetIds).toEqual(store.project.assets.map(a=>a.id));
 });
});
