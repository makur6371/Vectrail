import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AgentSetupWizard} from '../src/renderer/components/AgentSetupWizard';
import {describe,it,expect,vi} from 'vitest';
import type { AgentProviderStatus } from '../src/shared/agentTypes';
import type { FullPiRuntimeStatus } from '../src/shared/fullPiRuntimeTypes';
import {eligibleSetupRuntime,recommendSetup,AGENT_SETUP_REVIEW_KEY} from '../src/shared/agentOnboarding';
import {validUiPreference} from '../src/shared/uiPreferences';
import {scanLocalAgentSetup} from '../src/main/magic/agentSetupScan';
const full={downloadAllowed:true,activationAllowed:true} as FullPiRuntimeStatus;
const denied={downloadAllowed:false,activationAllowed:false} as FullPiRuntimeStatus;
const ready:AgentProviderStatus={provider:'codex',installed:true,invocable:true,configured:true,loggedIn:true,models:[],discoveryStatus:'ready',checkedAt:1,availability:'available',turnSupported:true,binaryPath:'/fixture/private',authSummary:'fixture info'};
describe('first-use Agent setup',()=>{
 it('real renderer wizard initial view exposes two choices and honest Home limitation',()=>{
  const html=renderToStaticMarkup(createElement(AgentSetupWizard,{onDone:()=>{}}));
  for(const id of ['agent-setup-external','agent-setup-internal','agent-setup-later'])expect(html).toContain(id);
  expect(html).toContain('Home Little V still uses the built-in Agent and model API');
  expect(html).not.toContain('agent-setup-auto');
  expect(html).not.toContain('Lightweight');
 });

 it('only recommends frequent available Local when actual own metadata proves it',()=>{
  expect(recommendSetup({candidates:[{id:'codex',installed:true,usable:true,recentVectrailSessions:3}]},full).kind).toBe('external');
  expect(recommendSetup({candidates:[{id:'codex',installed:true,usable:true}]},full).kind).toBe('choice');
  expect(recommendSetup({candidates:[{id:'codex',installed:true,usable:true,recentVectrailSessions:1}]},full).kind).toBe('full');
  expect(recommendSetup({candidates:[]},full).kind).toBe('full');
  expect(recommendSetup({candidates:[]},denied).kind).toBe('blocked');
  expect(recommendSetup({candidates:[{id:'codex',installed:true,usable:false,recentVectrailSessions:8}]},denied).kind).toBe('blocked');
 });
 it('honest eligibility excludes discovery-only, missing, wrong binary, unavailable and unauthenticated',()=>{
  expect(eligibleSetupRuntime(ready)).toBe(true);
  for(const update of [{installed:false},{invocable:false},{loggedIn:false},{discoveryStatus:'error' as const},{availability:'installed' as const},{turnSupported:false}])expect(eligibleSetupRuntime({...ready,...update})).toBe(false);
 });
 it('explicit scan uses transient lifecycle, no account probe, exposes no raw path/account/model content',async()=>{
  const init=vi.fn(async()=>{}),dispose=vi.fn(async()=>{}),discoverAll=vi.fn(async()=>({codex:ready,antigravity:{...ready,provider:'antigravity' as const,turnSupported:false}}));
  const got=await scanLocalAgentSetup({codex:3},()=>({init,dispose,discoverAll}));
  expect(init).toHaveBeenCalledOnce();expect(discoverAll).toHaveBeenCalledWith(false);expect(dispose).toHaveBeenCalledOnce();
  expect(got.candidates.find(c=>c.id==='codex')).toEqual({id:'codex',installed:true,usable:true,recentVectrailSessions:3});
  expect(got.candidates.find(c=>c.id==='antigravity')).toMatchObject({usable:false});
  expect(JSON.stringify(got)).not.toContain('/fixture/private');expect(JSON.stringify(got)).not.toContain('fixture info');
 });
 it('scanner always disposes even if probe fails',async()=>{
  const dispose=vi.fn(async()=>{});await expect(scanLocalAgentSetup({},()=>({init:async()=>{},dispose,discoverAll:async()=>{throw Error('fixture')}}))).rejects.toThrow('fixture');expect(dispose).toHaveBeenCalledOnce();
 });
 it('only completion/dismissal marker is permitted, no credential or arbitrary preference content',()=>{
  expect(validUiPreference(AGENT_SETUP_REVIEW_KEY,'completed')).toBe(true);expect(validUiPreference(AGENT_SETUP_REVIEW_KEY,'dismissed')).toBe(true);expect(validUiPreference(AGENT_SETUP_REVIEW_KEY,'private token')).toBe(false);
 });
});
