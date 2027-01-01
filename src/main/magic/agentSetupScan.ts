import { AgentConnectorPlugin } from '../plugins/agent-connector/service';
import { AGENT_RUNTIMES } from '../../shared/agentRuntimes';
import type { AgentProviderId, AgentProviderStatus } from '../../shared/agentTypes';
import { eligibleSetupRuntime, type AgentSetupDiscovery } from '../../shared/agentOnboarding';

/** Explicit setup-only scanner: no persistent plugin enable, no model request,
 * no catalog secrets or conversation history, no Antigravity account probe.
 * Only sanitized availability and Vectrail-owned recent usage counts returned. */
export async function scanLocalAgentSetup(
  recent:Partial<Record<AgentProviderId, number>>,
  create:()=>Pick<AgentConnectorPlugin,'init'|'dispose'|'discoverAll'>=()=>new AgentConnectorPlugin(),
):Promise<AgentSetupDiscovery>{
  const probe=create();
  try {
    await probe.init();
    const statuses=await probe.discoverAll(false);
    return {candidates:AGENT_RUNTIMES.map(r=>{
      const s:AgentProviderStatus|undefined=statuses[r.id];
      return {id:r.id,installed:!!s?.installed,usable:!!s&&eligibleSetupRuntime(s),...(recent[r.id]!==undefined?{recentVectrailSessions:recent[r.id]}:{})};
    })};
  } finally {await probe.dispose();}
}
