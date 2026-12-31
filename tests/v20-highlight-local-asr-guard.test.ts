import {describe,it,expect,vi} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import https from 'node:https';
vi.mock('node:child_process',async()=>{
 const actual=await vi.importActual<typeof import('node:child_process')>('node:child_process');
 const {promisify}=await import('node:util');
 const fake=function(){throw new Error('Unexpected command');};
 Object.defineProperty(fake,promisify.custom,{value:async(_command:string,args:string[])=>{
  if(args?.includes('-filters'))return {stdout:'whisper',stderr:''};
  throw new Error('Unexpected command in model preparation check');
 }});
 return {...actual,execFile:fake};
});
import {transcribeMediaAsset} from '../src/main/engine/analyzer';
import {saveCloudAiConfig} from '../src/main/settings';
describe('local-only transcription with a supported filter but missing weights',()=>{
 it('returns explicit model dependency error without cloud fetch or HTTPS model download',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-local-asr-'));const prior=process.env.VECTRAIL_CACHE_DIR;
  const cloud=vi.fn().mockRejectedValue(new Error('Unexpected cloud request'));
  const download=vi.spyOn(https,'get').mockImplementation(()=>{throw new Error('Unexpected model download')});
  vi.stubGlobal('fetch',cloud);
  process.env.VECTRAIL_CACHE_DIR=root;
  try{
    const input=path.join(root,'synthetic.wav');fs.writeFileSync(input,'synthetic');
    saveCloudAiConfig({baseUrl:'https://example.invalid/v1',apiKey:'fake'});
    const asset={id:'source',name:'synthetic.wav',path:input,kind:'audio',duration:1,hasAudio:true} as any;
    await expect(transcribeMediaAsset(asset,'auto',{allowCloud:false,allowModelDownload:false})).rejects.toThrow(/Explicitly download/);
    expect(cloud).not.toHaveBeenCalled();expect(download).not.toHaveBeenCalled();
  }finally{if(prior)process.env.VECTRAIL_CACHE_DIR=prior;else delete process.env.VECTRAIL_CACHE_DIR;vi.unstubAllGlobals();vi.restoreAllMocks();fs.rmSync(root,{recursive:true,force:true});}
 });
});
