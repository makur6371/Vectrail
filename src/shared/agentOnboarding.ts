import type { AgentProviderStatus, AgentRuntimeId } from './agentTypes';
import type { FullPiRuntimeStatus } from './fullPiRuntimeTypes';

export interface AgentSetupDiscovery {
  candidates: Array<{ id: AgentRuntimeId; installed: boolean; usable: boolean; recentVectrailSessions?: number }>;
}
export function eligibleSetupRuntime(s: AgentProviderStatus): boolean {
  return s.installed && s.invocable !== false && s.loggedIn && s.discoveryStatus === 'ready' && s.availability === 'available' && s.turnSupported === true;
}
export function recommendSetup(scan: AgentSetupDiscovery, runtime?: FullPiRuntimeStatus) {
  const ready = scan.candidates.filter(c => c.usable);
  const familiar = ready.filter(c => (c.recentVectrailSessions ?? 0) >= 2);
  if (familiar.length) return { kind:'external' as const, candidates:familiar };
  if (ready.length && ready.some(c => c.recentVectrailSessions === undefined)) {
    return { kind:'choice' as const, candidates:ready };
  }
  if (runtime?.downloadAllowed && runtime.activationAllowed) return { kind:'full' as const, candidates:ready };
  // A usable existing local Agent is still an option, but never assert it is
  // the user's frequent choice merely because it is installed.
  return { kind:'blocked' as const, candidates:ready };
}
export const AGENT_SETUP_REVIEW_KEY='vectrail.agentSetup.v1';
