import { describe, expect, it } from 'vitest';
import { PLUGIN_MARKETPLACE_CATALOG, filterMarketplacePlugins } from '../src/shared/pluginMarketplace';
import { fullPiRuntimeLabel } from '../src/renderer/components/FullPiRuntimeSettings';
import type { FullPiRuntimeStatus } from '../src/shared/fullPiRuntimeTypes';

const base:FullPiRuntimeStatus={selected:'minimal',platform:'linux',arch:'x64',sdkVersion:'1.12.0',phase:'idle',busy:false,platformVerified:false,downloadAllowed:false,activationAllowed:false,reason:'gate not approved',message:'',downloadBytes:29967069,installedBytes:125062178,minimumFreeBytes:615501416,done:0,total:0,candidateAvailable:false,canDownload:false,canInstallOffline:false,canActivate:false,canRollback:false,canDeactivate:false,canCancel:false,canRemoveCandidate:false};
describe('managed runtime marketplace semantics',()=>{
 it('searchable independently from seven ordinary registered plugins, without generic enable semantics',()=>{
   const found=filterMarketplacePlugins(PLUGIN_MARKETPLACE_CATALOG,'workflow','Pi SDK').find(p=>p.id==='full-pi-runtime');
   expect(found).toMatchObject({status:'managed_runtime',actionType:'open_full_pi_runtime',category:'workflow'});
   expect(found?.runtimePluginId).toBeUndefined();
   expect(PLUGIN_MARKETPLACE_CATALOG.filter(p=>p.runtimePluginId)).toHaveLength(7);
 });
 it('never reports available from an unknown, locked, or incomplete state',()=>{
   expect(fullPiRuntimeLabel()[0]).toBe('状态待确认');
   expect(fullPiRuntimeLabel(base)[0]).toBe('平台暂不可安装');
   expect(fullPiRuntimeLabel({...base,selected:'full-sdk',activeVersion:'1.12.0'})[0]).toBe('已选完整版 · 不可确认可用');
   expect(fullPiRuntimeLabel({...base,selected:'full-sdk',activationAllowed:true})[0]).toBe('已选完整版 · 不可确认可用');
 });
 it('distinguishes busy, optional uninstalled, validated candidate, enabled and retained rollback',()=>{
   const supported={...base,platformVerified:true,downloadAllowed:true,activationAllowed:true};
   expect(fullPiRuntimeLabel({...supported,busy:true})[0]).toBe('正在处理');
   expect(fullPiRuntimeLabel(supported)[0]).toBe('尚未安装');
   expect(fullPiRuntimeLabel({...supported,candidateAvailable:true})[0]).toBe('已安装记录 · 未启用');
   expect(fullPiRuntimeLabel({...supported,selected:'full-sdk',activeVersion:'1.12.0'})[0]).toBe('完整版已启用');
   expect(fullPiRuntimeLabel({...supported,selected:'full-sdk',activeVersion:'1.12.0',runtimeIntegrityFailed:true})[0]).toBe('已选完整版 · 不可确认可用');
   expect(fullPiRuntimeLabel({...supported,selected:'full-sdk',activeVersion:'1.12.0',platformVerified:false})[0]).toBe('已选完整版 · 不可确认可用');
   expect(fullPiRuntimeLabel({...supported,previousVersion:'1.12.0'})[0]).toBe('已安装记录 · 未启用');
 });
});
