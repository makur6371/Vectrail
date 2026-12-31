import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {PassThrough} from 'node:stream';
import type {IncomingMessage} from 'node:http';
import {it,expect} from 'vitest';
import type {Project} from '../src/shared/types';
import {authorizeProjectFile,RemotePreviewGrant} from '../src/main/projectMediaAccess';
import {makeMediaPreviewTransport} from '../src/main/plugins/media-import/previewTransport';
it('only actual current project/draft media, known generated scrub and referenced LUT are served',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-media-permissions-'));
 try{
  const f=(name:string)=>{const p=path.join(root,name);fs.writeFileSync(p,'fixture');return p;};const asset=f('asset.png'),draft=f('draft.png'),scrub=f('scrub.png'),other=f('other.png'),lut=f('approved.cube'),secret=f('unrelated.cube');
  const p={assets:[{id:'asset',path:asset}],clips:[{grade:{look:lut}}]} as Project,d={assets:[{id:'draft',path:draft}],clips:[]} as unknown as Project;
  const s={asset:{rate:1,files:[scrub]},removed:{rate:1,files:[other]}};
  expect(authorizeProjectFile(asset,[p,d],s)).toBe(asset);expect(authorizeProjectFile(draft,[p,d],s)).toBe(draft);expect(authorizeProjectFile(scrub,[p,d],s)).toBe(scrub);
  expect(authorizeProjectFile(other,[p,d],s)).toBeUndefined();expect(authorizeProjectFile(draft,[p],s)).toBeUndefined();expect(authorizeProjectFile(secret,[p,d],s,'lut')).toBeUndefined();expect(authorizeProjectFile(lut,[p,d],s,'lut')).toBe(lut);
  const linked=path.join(root,'linked.png');fs.symlinkSync(other,linked);expect(authorizeProjectFile(linked,[{assets:[{id:'x',path:linked}],clips:[]} as unknown as Project],{})).toBeUndefined();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
it('mock public CDN preview preserves exact signed query/range, denies private DNS and private redirect before dialing',async()=>{
 const calls:any[]=[];const body=()=>new PassThrough() as unknown as IncomingMessage;
 const publicResolver=async()=>['93.184.216.34'];
 const good=makeMediaPreviewTransport(publicResolver,async r=>{calls.push(r);return {status:206,body:body(),contentType:'video/mp4'};});
 const signal=new AbortController().signal;
 const r=await good('https://cdn.public-fixture.com/video.mp4?sig=synthetic','bytes=0-1023',signal);expect(r.status).toBe(206);expect(calls[0].address).toBe('93.184.216.34');expect(calls[0].url.search).toBe('?sig=synthetic');expect(calls[0].range).toBe('bytes=0-1023');r.body.destroy();
 const privateDns=makeMediaPreviewTransport(async()=>['127.0.0.1'],async()=>{throw Error('Unexpected dial');});
 await expect(privateDns('https://cdn.public-fixture.com/video',undefined,signal)).rejects.toThrow(/restricted/);
 let redirects=0;const toPrivate=makeMediaPreviewTransport(publicResolver,async()=>{redirects++;return {status:302,body:body(),contentType:'',location:'http://127.0.0.1:1234/private'};});
 await expect(toPrivate('https://cdn.public-fixture.com/video',undefined,signal)).rejects.toThrow();expect(redirects).toBe(1);
});

it('remote grant expires and stale concurrent resolver completions cannot revive an earlier URL',()=>{
 let now=1000;const grants=new RemotePreviewGrant(()=>now),old=grants.begin(),fresh=grants.begin();
 grants.complete(old,['https://cdn.public-fixture.com/old']);expect(grants.allows('https://cdn.public-fixture.com/old')).toBe(false);
 grants.complete(fresh,['https://cdn.public-fixture.com/new?sig=synthetic']);expect(grants.allows('https://cdn.public-fixture.com/new?sig=synthetic')).toBe(true);
 expect(grants.allows('https://cdn.public-fixture.com/new')).toBe(false);now+=15*60*1000;expect(grants.allows('https://cdn.public-fixture.com/new?sig=synthetic')).toBe(false);
});
