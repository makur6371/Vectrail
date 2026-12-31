import fs from 'node:fs';

export const SCOPED_MCP_UNAVAILABLE = 'No active private editing connection. Start a Vectrail Agent editing turn; the runtime was not launched.';

/** Never start an editing child with a legacy tokenless bridge configuration. */
export function hasScopedMcpCapability(req: {mcpPort?:number;mcpDraftCapabilityFile?:string}): boolean {
  try {
    return Number.isInteger(req.mcpPort) && req.mcpPort! > 0 && req.mcpPort! <= 65535 &&
      Boolean(req.mcpDraftCapabilityFile &&
      /^[0-9a-f]{64}$/.test(fs.readFileSync(req.mcpDraftCapabilityFile,'utf8').trim()));
  } catch {
    return false;
  }
}
