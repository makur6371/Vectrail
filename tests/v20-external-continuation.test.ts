import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {describe,it,expect} from 'vitest';
import {ExternalContinuationAuthority,ExternalContinuationReceiptStore,type ExternalWorkbenchBinding,type ExternalWorkbenchRuntime,type ExternalContinuationScope} from '../src/main/magic/externalWorkbenchRuntime';

const binding:ExternalWorkbenchBinding={runtimeId:'qwen',executableIdentity:'exe',version:'0.36.1',providerModel:'model',configGeneration:1,bindingId:'b',candidateId:'c',recipientFingerprint:'r',resumeVerified:false,binaryPath:'/fixture/qwen',resolvedLaunchTarget:{binaryPath:'/fixture/qwen',argsPrefix:[]}};
describe('External continuation authority',()=>{
 it('uses one explicit approval only for same original native scope; change, clear and denial fail closed',async()=>{
  const auth=new ExternalContinuationAuthority();let active={...binding},calls=0,allow=true;
  const runtime={activeBinding:()=>active,validateBinding:async()=>true,approveContinuation:async()=>{calls++;return allow;}} as unknown as ExternalWorkbenchRuntime;
  const scope:ExternalContinuationScope={binding,logicalSessionId:'director1',nativeSessionId:'native1',role:'director',signal:new AbortController().signal};
  expect(await auth.authorize(runtime,scope)).toBe(true);expect(await auth.authorize(runtime,scope)).toBe(true);expect(calls).toBe(1);
  expect(await auth.authorize(runtime,{...scope,logicalSessionId:'home1',role:'supervisor'})).toBe(true);expect(calls).toBe(2);
  auth.clear('director','director1');allow=false;await expect(auth.authorize(runtime,scope)).rejects.toThrow();expect(calls).toBe(3);
  active={...binding,recipientFingerprint:'changed'};await expect(auth.authorize(runtime,scope)).rejects.toThrow();expect(calls).toBe(3);
 });
 it('crash/cancel marker survives reopen, and only matching successful native ID can resume',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'external-continuation-'));
  try{let store=new ExternalContinuationReceiptStore(root);expect(store.ready('d',binding,'n')).toBe(false);store.write('d',binding,'n','interrupted');store=new ExternalContinuationReceiptStore(root);expect(store.ready('d',binding,'n')).toBe(false);store.write('d',binding,'n','ready');store=new ExternalContinuationReceiptStore(root);expect(store.ready('d',binding,'n')).toBe(true);expect(store.ready('d',binding,'different')).toBe(false);expect(store.ready('d',{...binding,configGeneration:2},'n')).toBe(false);store.write('d',binding,'n','interrupted');expect(new ExternalContinuationReceiptStore(root).ready('d',binding,'n')).toBe(false);}finally{fs.rmSync(root,{recursive:true,force:true});}
 });
});
