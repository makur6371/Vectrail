import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import { it,expect,vi } from 'vitest';
import { spawn } from 'node:child_process';
import { ProjectStore } from '../src/main/state';
vi.mock('node:child_process', async importOriginal=>{const actual=await importOriginal<typeof import('node:child_process')>();return {...actual,spawn:vi.fn(()=>{throw Error('unexpected encoder launch')})};});
it('cancelling during async argument preparation never spawns an encoder or modifies existing output',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-export-cancel-'));const store=new ProjectStore();const output=path.join(root,'existing.mp4');fs.writeFileSync(output,'KEEP ORIGINAL');
 let unblock:()=>void=()=>{};const gate=new Promise<void>(r=>unblock=r);
 const exportManager=store.exports;
 vi.spyOn(exportManager as any,'buildFfmpegArgs').mockImplementation(async()=>{await gate;return ['synthetic'];});
 try{
  const pending=exportManager.startExport(store.project,{format:'video',shape:'original',height:180,codec:'h264',quality:'web',includeAudio:true,rangeOnly:false} as any,output);
  exportManager.cancel(exportManager.list()[0].id);unblock();
  const result=await pending;
  expect(result.status).toBe('cancelled');expect(spawn).not.toHaveBeenCalled();expect(fs.readFileSync(output,'utf8')).toBe('KEEP ORIGINAL');
 }finally{store.dispose();vi.restoreAllMocks();fs.rmSync(root,{recursive:true,force:true});}
});
