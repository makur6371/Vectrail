import {describe,it,expect} from 'vitest';
import {productAgentReadiness,recommendProductAgentMode} from '../src/shared/agentOperatingModes';
import type {FullPiRuntimeStatus} from '../src/shared/fullPiRuntimeTypes';
import type {AgentProviderStatus} from '../src/shared/agentTypes';
import type {ProviderDirectory} from '../src/shared/providerProfiles';
const runtime:FullPiRuntimeStatus={selected:'minimal',platform:'win32',arch:'x64',sdkVersion:'1.12.0',phase:'idle',busy:false,platformVerified:true,downloadAllowed:true,activationAllowed:true,reason:'',message:'',downloadBytes:29967069,installedBytes:125062178,minimumFreeBytes:615501416,done:0,total:0,candidateAvailable:false,canDownload:true,canInstallOffline:true,canActivate:false,canRollback:false,canDeactivate:false,canCancel:false,canRemoveCandidate:false};
const profile={id:'saved',name:'Saved',baseUrl:'https://example.test/v1',protocol:'openai-chat',models:['model'],credentialRef:'saved-reference',authKind:'api-key',source:'manual',enabled:true,verification:'untested',revision:1,credentialStatus:'configured'} as const;
const directory:ProviderDirectory={profiles:[{...profile,models:['model']}],selected:{providerId:'saved',model:'model'},secureStorageAvailable:true};
const full={...runtime,selected:'full-sdk',activeVersion:'1.12.0',phase:'active'} as const;
const codex:AgentProviderStatus={provider:'codex',installed:true,invocable:true,loggedIn:true,models:[{id:'model',displayName:'Model',source:'manual'}],discoveryStatus:'ready',checkedAt:1,availability:'available',turnSupported:true};
describe('Two product Agent modes; legacy configuration stays recoverable',()=>{
 it('legacy minimal never qualifies; public license gate blocked, but projects and settings remain accessible',()=>{
   const r=productAgentReadiness({full:{...runtime,activationAllowed:false,downloadAllowed:false,platformVerified:false},directory,connectorEnabled:false});
   expect(r.directorModes).toEqual([]);expect(r.internal.state).toBe('install-blocked');expect(r.homeMode).toBe('unavailable');expect(r.projectAccess).toBe('always');expect(r.repairSettingsAccess).toBe('always');expect(recommendProductAgentMode(r).kind).toBe('blocked');
 });
 it('external-only requires a real eligible adapter; the Home supervisor is not falsely marked supported',()=>{
   const input={connectorEnabled:true,externalStatuses:{codex},adapterRuntimeIds:['codex'] as const,full:{...runtime,downloadAllowed:false,activationAllowed:false,platformVerified:false}};
   const r=productAgentReadiness(input);expect(r.directorModes).toEqual(['external']);expect(r.homeMode).toBe('unavailable');expect(recommendProductAgentMode(r).kind).toBe('external');
   expect(productAgentReadiness({...input,adapterRuntimeIds:[]}).directorModes).toEqual([]);
   expect(productAgentReadiness({...input,externalStatuses:{codex:{...codex,turnSupported:false}}}).directorModes).toEqual([]);
   expect(productAgentReadiness({...input,connectorEnabled:false}).directorModes).toEqual([]);
 });
 it('preserves selected full when integrity/policy/active state fails; never silently downgrades',()=>{
   for(const x of [{platformVerified:false},{activationAllowed:false},{runtimeIntegrityFailed:true},{activeVersion:undefined},{activeVersion:'wrong'}]){
     const r=productAgentReadiness({full:{...full,...x},directory,connectorEnabled:true,adapterRuntimeIds:['codex'],externalStatuses:{codex}});
     expect(r.internal).toMatchObject({state:'repair-required',selectedFullRetained:true});expect(r.directorModes).toEqual(['external']);expect(r.homeMode).toBe('unavailable');
   }
 });
 it('a validated recorded full candidate needs explicit activation and selected usable model',()=>{
   expect(productAgentReadiness({full:{...runtime,candidateAvailable:true},directory}).internal.state).toBe('activation-required');
   expect(productAgentReadiness({full,directory:undefined}).internal.state).toBe('model-required');
   expect(productAgentReadiness({full,directory:{...directory,profiles:[{...directory.profiles[0],credentialStatus:'locked'}]}}).internal.state).toBe('credential-unlock-required');
   expect(productAgentReadiness({full,directory:{...directory,profiles:[{...directory.profiles[0],credentialStatus:'not-required'}]}}).internal.state).toBe('model-required');
   expect(productAgentReadiness({full,directory:{...directory,selected:{providerId:'missing',model:'model'}}}).internal.state).toBe('model-required');
   expect(productAgentReadiness({full,directory}).directorModes).toEqual(['internal-full']);
 });
 it('both modes coexist without switching or exposing provider credentials; running installation prevents new internal turns',()=>{
   const input={full,directory,connectorEnabled:true,externalStatuses:{codex},adapterRuntimeIds:['codex'] as const};
   const before=JSON.stringify(input),r=productAgentReadiness(input);
   expect(r.directorModes).toEqual(['external','internal-full']);expect(r.homeMode).toBe('internal-full');expect(recommendProductAgentMode(r,{codex:8}).kind).toBe('keep-current-full');
   expect(JSON.stringify(input)).toBe(before);expect(JSON.stringify(r)).not.toContain('saved-reference');expect(productAgentReadiness({...input,full:{...full,busy:true}}).directorModes).toEqual(['external']);
 });
 it('automatic recommends only, treats unknown use as unknown, and never turns absent status into ready',()=>{
   const input={full:runtime,directory,connectorEnabled:true,externalStatuses:{codex},adapterRuntimeIds:['codex'] as const};
   const r=productAgentReadiness(input);expect(recommendProductAgentMode(r).kind).toBe('choice');expect(recommendProductAgentMode(r,{codex:2}).kind).toBe('external');
   expect(recommendProductAgentMode(productAgentReadiness({full:runtime,connectorEnabled:false})).kind).toBe('configure-full');
   expect(productAgentReadiness({}).directorModes).toEqual([]);
 });
});
