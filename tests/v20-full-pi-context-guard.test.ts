import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {describe,it,expect} from 'vitest';
import {terminalLengthStop,archivedLengthStop} from '../src/main/magic/fullPiContextGuard';
const scope={id:'director-example',providerKey:'provider-123',model:'codebuddy/deepseek-v4.1-flash'};
const rec=(changes={})=>JSON.stringify({type:'message',message:{role:'assistant',provider:scope.providerKey,model:scope.model,stopReason:'length',usage:{totalTokens:42465,output:1},...changes}});
describe('scope-local repeated length protection, no model calls',()=>{
 it('blocks only a terminal length stop reaching the actual configured local window',()=>{
  const l=rec();
  expect(terminalLengthStop(l,scope,undefined)).toEqual({inputTokens:42464,contextWindow:32000,contextKnown:false});
  expect(terminalLengthStop(l,scope,{source:'manual',observedAt:1,contextWindow:40000})?.contextKnown).toBe(true);
  expect(terminalLengthStop(l,scope,{source:'manual',observedAt:1,contextWindow:1000000})).toBeUndefined();
  for(const changes of [{stopReason:'stop'},{provider:'other'},{model:'other'},{usage:{totalTokens:42465,output:1000}},{usage:{totalTokens:20000,output:1}},{usage:{totalTokens:'42465',output:1}},{role:'user'}])expect(terminalLengthStop(rec(changes),scope,undefined)).toBeUndefined();
 });
 it('only reads the last exact session archive record; newer compaction/new message escapes stale stop',()=>{
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vt-context-guard-'));
  try{const dirs=path.join(root,'sessions');fs.mkdirSync(dirs);const file=path.join(dirs,'a.jsonl'),binding={scopeId:scope.id,file:'a.jsonl'};
   fs.writeFileSync(file,'{"type":"session"}\n'+rec()+'\n');expect(archivedLengthStop(root,binding,scope,undefined)?.inputTokens).toBe(42464);
   expect(archivedLengthStop(root,{...binding,scopeId:'other'},scope,undefined)).toBeUndefined();
   expect(archivedLengthStop(root,{...binding,file:'../a.jsonl'},scope,undefined)).toBeUndefined();
   fs.appendFileSync(file,'{"type":"compaction"}\n');expect(archivedLengthStop(root,binding,scope,undefined)).toBeUndefined();
  } finally{fs.rmSync(root,{recursive:true,force:true});}
 });
});
