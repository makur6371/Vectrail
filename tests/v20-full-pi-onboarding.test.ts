import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it,vi} from 'vitest';
import {fullPiOnboardingState,setupModelState} from '../src/shared/fullPiOnboarding';
import type {FullPiRuntimeStatus} from '../src/shared/fullPiRuntimeTypes';
import type {ProviderDirectory,ProviderProfile} from '../src/shared/providerProfiles';
import {FullPiRuntimePanel} from '../src/renderer/components/FullPiRuntimeSettings';
import {FullPiOnboarding} from '../src/renderer/components/FullPiOnboarding';
type P=Partial<FullPiRuntimeStatus>;
const base:FullPiRuntimeStatus={selected:'minimal',platform:'linux',arch:'x64',sdkVersion:'1.12.0',phase:'idle',busy:false,platformVerified:true,downloadAllowed:true,activationAllowed:true,reason:'',message:'',downloadBytes:29967069,installedBytes:125069923,minimumFreeBytes:615501416,done:0,total:0,candidateAvailable:false,canDownload:true,canInstallOffline:true,canActivate:false,canRollback:false,canDeactivate:false,canCancel:false,canRemoveCandidate:false};
const profile:ProviderProfile={id:'fixture',name:'Fixture',baseUrl:'http://127.0.0.1:12345/v1',protocol:'openai-chat',models:['fixture-model'],credentialRef:'not-real-key',authKind:'api-key',source:'manual',enabled:true,verification:'untested',revision:1,credentialStatus:'configured'};
const dir=(p:P|Partial<ProviderProfile>={})=>({profiles:[{...profile,...p}],selected:{providerId:'fixture',model:'fixture-model'},secureStorageAvailable:true} as ProviderDirectory);
const view=(s:P={},models:'unknown'|'missing'|'configured'|'verified'|'failed'='missing')=>renderToStaticMarkup(createElement(FullPiOnboarding,{management:{status:{...base,...s},busy:false,error:'',call:vi.fn(async()=>{}),refresh:vi.fn(async()=>{})},modelState:models,refreshModels:vi.fn(),onConfigureModels:vi.fn(),onContinue:vi.fn()}));
describe('actual Full Pi installer phase projection and first-launch presentation',()=>{
 it('never marks progress or displays a completed engine during confirmation or unapproved state',()=>{
  const s=fullPiOnboardingState({...base,busy:true,phase:'awaiting-approval'});
  expect(s.states).toEqual(['active','pending','pending','pending','pending']);expect(s.active).toBe(false);
  const html=view({phase:'awaiting-approval',busy:true,canDownload:false,canCancel:true});
  expect(html).toContain('full-pi-cancel');expect(html).not.toContain('agent-setup-full-done');expect(html).not.toContain('full-pi-phase-progress');
  const blocked=view({downloadAllowed:false,activationAllowed:false,canDownload:false,canInstallOffline:false,reason:'NO_RELEASE_APPROVAL'});
  expect(blocked).toContain('NO_RELEASE_APPROVAL');expect(blocked).not.toContain('full-pi-download');expect(blocked).not.toContain('agent-setup-full-done');expect(blocked).not.toContain('Automatically use lightweight');
 });
 it('uses valid real counters for download only, no invented total for offline npm ci',()=>{
  const download={...base,busy:true,phase:'downloading-sdk' as const,done:24,total:121};
  expect(fullPiOnboardingState(download).count).toEqual({done:24,total:121});
  expect(fullPiOnboardingState({...download,done:122}).count).toBeUndefined();
  expect(view(download)).toContain('value="24"');expect(view(download)).toContain('max="121"');
  const unpack={...base,busy:true,phase:'offline-install' as const,done:121,total:121,npmDiagnostic:{stage:'ci' as const,state:'running' as const,elapsedMs:45000,progressEvents:0}};
  expect(fullPiOnboardingState(unpack).count).toBeUndefined();expect(fullPiOnboardingState(unpack).states).toEqual(['done','done','active','pending','pending']);
  const html=view(unpack);expect(html).toContain('Unpacking offline; no reliable percentage');expect(html).not.toContain('full-pi-phase-progress');expect(html).toContain('45s');
 });
 it('distinguishes validated candidate, activating and verified active; never equates ready with enabled',()=>{
  const candidate={...base,phase:'ready' as const,candidateAvailable:true,canActivate:true};
  expect(fullPiOnboardingState(candidate).states).toEqual(['done','done','done','done','pending']);
  expect(fullPiOnboardingState({...candidate,candidateAvailable:false}).unconfirmed).toBe(true);
  expect(fullPiOnboardingState({...candidate,candidateAvailable:false}).states.every(p=>p==='pending')).toBe(true);
  expect(view(candidate)).toContain('full-pi-activate');expect(view(candidate)).not.toContain('agent-setup-full-done');
  const activating={...candidate,busy:true,phase:'activating' as const};expect(fullPiOnboardingState(activating).states.at(-1)).toBe('active');
  const active={...candidate,phase:'active' as const,selected:'full-sdk' as const,activeVersion:'1.12.0'};
  expect(fullPiOnboardingState(active).states).toEqual(['done','done','done','done','done']);
  expect(view(active,'missing')).toContain('Enter workspace, configure model later');expect(view(active,'verified')).toContain('Selected model has a recorded successful verification');
  for(const invalid of [{activeVersion:undefined},{activeVersion:'wrong'},{activationAllowed:false},{platformVerified:false},{runtimeIntegrityFailed:true},{busy:true}])expect(fullPiOnboardingState({...active,...invalid}).active).toBe(false);
  const repair={...active,runtimeIntegrityFailed:true,reason:'Synthetic integrity fail'};
  expect(fullPiOnboardingState(repair).states.every(p=>p==='pending')).toBe(true);
  expect(view(repair,'verified')).not.toContain('agent-setup-full-done');
  expect(view(repair,'verified')).toContain('Synthetic integrity fail');
 });
 it('retains real error/cancel reason, never silently activates or retries',()=>{
  for(const phase of ['failed','cancelled'] as const){const s={...base,phase,message:'Synthetic diagnostic',canDownload:true};const html=view(s);expect(html).toContain('Synthetic diagnostic');expect(html).toContain('Retry installation');expect(html).not.toContain('agent-setup-full-done');expect(fullPiOnboardingState(s).states.every(p=>p==='pending')).toBe(true);}
  const retained=view({phase:'failed',candidateAvailable:true,canActivate:true,message:'Previous candidate retained'});
  expect(retained).toContain('full-pi-activate');expect(retained).not.toContain('full-pi-download');expect(retained).not.toContain('agent-setup-full-done');
 });
 it('shares the same stage graphic with settings and identifies retained candidate vs offline installation',()=>{
  const settings=(s:P)=>{vi.stubGlobal('window',{vectrail:{}});try{return renderToStaticMarkup(createElement(FullPiRuntimePanel,{management:{status:{...base,...s},busy:false,error:'',call:vi.fn(async()=>{}),refresh:vi.fn(async()=>{})}}));}finally{vi.unstubAllGlobals();}};
  const retained={operation:'activate' as const,phase:'activating' as const,busy:true,candidateAvailable:true};
  expect(fullPiOnboardingState({...base,...retained}).states).toEqual(['done','skipped','skipped','active','pending']);
  for(const html of [view(retained),settings(retained)]){expect(html).toContain('full-pi-install-progress');expect(html).toContain('Revalidate local candidate and enable');expect(html).toContain('Not needed');expect(html).not.toContain('full-pi-phase-progress');}
  const offline={operation:'offline' as const,phase:'downloading-sdk' as const,busy:true,done:2,total:4};
  for(const html of [view(offline),settings(offline)]){expect(html).toContain('Read and validate offline package');expect(html).toContain('value="2"');}
  expect(settings({selected:'full-sdk',activeVersion:'old',runtimeIntegrityFailed:true,canInstallOffline:true})).toContain('Reinstall offline');
 });
 it('configuration is not authentication success, profile verification alone does not certify selected model',()=>{
  expect(setupModelState()).toBe('unknown');
  expect(setupModelState({...dir(),selected:undefined})).toBe('missing');
  expect(setupModelState(dir({credentialStatus:'locked'}))).toBe('missing');
  expect(setupModelState(dir({credentialStatus:'not-required'}))).toBe('missing');
  expect(setupModelState(dir({enabled:false}))).toBe('missing');
  expect(setupModelState(dir({verification:'verified'}))).toBe('configured');
  expect(setupModelState(dir({modelVerification:{'fixture-model':'verified'}}))).toBe('verified');
  expect(setupModelState(dir({modelVerification:{'fixture-model':'failed'}}))).toBe('failed');
  expect(view({},'configured')).toContain('Model configured; requests not yet verified');
  expect(view({},'configured')).not.toContain('not-real-key');
 });
});
