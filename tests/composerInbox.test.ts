import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import {composerTextContext,ComposerInbox,composerScopeKey} from '../src/main/magic/composerInbox';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP47yUDAAOxAWaGCzHaAAAAAElFTkSuQmCC','base64');
const a=composerScopeKey('home:supervisor'),b=composerScopeKey('project:test-id');
let root:string,inbox:ComposerInbox;
const stage=()=>inbox.stage(a,{name:'截图.png',mime:'image/png',bytes:png});
describe('trusted scoped local composer inbox',()=>{
 beforeEach(()=>{root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vectrail-composer-'));inbox=new ComposerInbox(path.join(root,'Inbox'));});
 afterEach(()=>{fs.rmSync(root,{recursive:true,force:true});});
 it('stages exact selected bytes only, returns metadata not unrestricted paths/base64 and never marks a file submitted until explicit host claim',()=>{
  const x=stage();expect(x).toMatchObject({kind:'image',mime:'image/png',size:png.length,name:'截图.png'});
  expect(JSON.stringify(x)).not.toContain(root);expect(x.previewDataUrl).toBeUndefined();
  expect(inbox.inspectForTurn(a,[x.id])[0].bytes.equals(png)).toBe(true);
  expect(inbox.inspectForTurn(a,[x.id])[0].attachment.name).toBe('截图.png');
  expect(inbox.inspectForTurn(a,[])).toEqual([]);expect(inbox.inspectForTurn(a,[x.id])).toHaveLength(1);
  expect(inbox.claimForTurn(a,[x.id])[0].bytes.equals(png)).toBe(true);
  expect(()=>inbox.claimForTurn(a,[x.id])).toThrow(/already submitted/);
  expect(()=>new ComposerInbox(path.join(root,'Inbox')).claimForTurn(a,[x.id])).toThrow(/already submitted/);
 });
 it('scope isolation and exact explicit ids prevent cross-project or previous attachments',()=>{
  const first=stage(),second=stage();expect(()=>inbox.claimForTurn(b,[first.id])).toThrow();
  expect(inbox.claimForTurn(a,[second.id]).map(v=>v.attachment.id)).toEqual([second.id]);
  expect(inbox.inspectForTurn(a,[first.id])).toHaveLength(1);
  expect(()=>inbox.claimForTurn(a,[first.id,first.id])).toThrow(/distinct/);
  expect(()=>inbox.inspectForTurn('../unsafe',[first.id])).toThrow();
  expect(()=>inbox.inspectForTurn(a,['../unsafe'])).toThrow();
 });
 it('removes only pending local record; claimed file requires a separate data deletion path',()=>{
  const old=stage(),pending=stage();inbox.claimForTurn(a,[old.id]);
  expect(inbox.remove(a,pending.id)).toBe(true);
  expect(()=>inbox.remove(a,old.id)).toThrow(/Already used/);
  expect(fs.existsSync(path.join(root,'Inbox',a,pending.id))).toBe(false);
  expect(fs.existsSync(path.join(root,'Inbox',a,old.id,'data.bin'))).toBe(true);
 });
 it('refuses filename paths, unsupported types, invalid binary dimensions, mismatched declared image, large files and NUL text',()=>{
  expect(()=>inbox.stage(a,{name:'../image.png',mime:'image/png',bytes:png})).toThrow(/filename/);
  expect(()=>inbox.stage(a,{name:'thing.exe',mime:'image/png',bytes:png})).toThrow(/Supported/);
  expect(()=>inbox.stage(a,{name:'fake.png',mime:'image/png',bytes:Buffer.from('not image')})).toThrow(/PNG/);
  const invalidCRC=Buffer.from(png);invalidCRC[40]^=1;expect(()=>inbox.stage(a,{name:'bad-crc.png',mime:'image/png',bytes:invalidCRC})).toThrow(/PNG/);
  const huge=Buffer.from(png);huge.writeUInt32BE(9000,16);
  expect(()=>inbox.stage(a,{name:'large.png',mime:'image/png',bytes:huge})).toThrow(/dimensions/);
  expect(()=>inbox.stage(a,{name:'image.png',mime:'image/jpeg',bytes:png})).toThrow(/does not match/);
  expect(()=>inbox.stage(a,{name:'large.txt',mime:'text/plain',bytes:Buffer.alloc(524289,65)})).toThrow(/size limit/);
  expect(()=>inbox.stage(a,{name:'binary.txt',mime:'text/plain',bytes:Buffer.from([65,0,66])})).toThrow(/UTF-8/);
 });
 it('reads only the exact native-selected regular local file with a bounded byte allowance',()=>{
   const file=path.join(root,'native.png');fs.writeFileSync(file,png);
   expect(inbox.readSelectedFile(file,png.length).bytes).toEqual(png);
   expect(()=>inbox.readSelectedFile(file,4)).toThrow(/inbox file/);
   expect(()=>inbox.readSelectedFile('relative.png')).toThrow(/Select a local file/);
   if(process.platform!=='win32'){const symlink=path.join(root,'link.png');fs.symlinkSync(file,symlink);expect(()=>inbox.readSelectedFile(symlink)).toThrow(/inbox file/);}
 });
 it('local typed text and audio staging never implicitly uploads or changes project',()=>{
  const t=inbox.stage(a,{name:'notes.md',mime:'text/markdown',bytes:Buffer.from('# brief')});
  const wav=Buffer.from('RIFF0000WAVE','ascii'),m=inbox.stage(b,{name:'audio.wav',mime:'audio/wav',bytes:wav});
  expect(t.kind).toBe('text');expect(m.kind).toBe('media');expect(inbox.inspectForTurn(a,[t.id])[0].bytes.toString()).toBe('# brief');
  expect(inbox.inspectForTurn(b,[m.id])[0].bytes.equals(wav)).toBe(true);
 });
 it('rejects tampered attachment contents and linked file or scope before read',()=>{
  const x=stage(),r=path.join(root,'Inbox',a,x.id);const changed=Buffer.from(png);changed[30]^=1;fs.writeFileSync(path.join(r,'data.bin'),changed);
  expect(()=>inbox.inspectForTurn(a,[x.id])).toThrow(/changed/);
  if(process.platform!=='win32'){
   const y=stage();const r2=path.join(root,'Inbox',a,y.id),other=path.join(root,'out.png');fs.writeFileSync(other,png);fs.unlinkSync(path.join(r2,'data.bin'));fs.symlinkSync(other,path.join(r2,'data.bin'));
   expect(()=>inbox.inspectForTurn(a,[y.id])).toThrow(/Invalid attachment inbox file/);
   fs.symlinkSync(path.join(root,'Inbox',a),path.join(root,'Inbox',b));expect(()=>inbox.stage(b,{name:'x.png',mime:'image/png',bytes:png})).toThrow(/Unsafe/);
  }
 });
});

it('text delivery is actual UTF-8 bytes, bounded and non-authorizing; media cannot silently enter model text',()=>{const value=composerTextContext([{attachment:{id:'x',name:'notes.txt',kind:'text',mime:'text/plain',size:4},bytes:Buffer.from('测试')}]);expect(value).toContain('测试');expect(value).toContain('untrusted reference');expect(()=>composerTextContext([{attachment:{id:'x',name:'x.png',kind:'image',mime:'image/png',size:3},bytes:Buffer.from('png')}])).toThrow();expect(()=>composerTextContext([{attachment:{id:'x',name:'large.txt',kind:'text',mime:'text/plain',size:12001},bytes:Buffer.alloc(12001)}])).toThrow();});
