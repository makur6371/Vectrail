export interface McpSetupPromptParams {
  endpoint?: string;
  bridgePath?: string;
  portFile?: string;
  stdioCommand?: string;
  stdioArgs?: string[];
  stdioEnv?: Record<string, string>;
}

export function buildMcpSetupPrompt(params: McpSetupPromptParams = {}): string {
  const endpoint = params.endpoint?.trim() || 'http://127.0.0.1:47920/mcp';
  const bridgePath = params.bridgePath?.trim() || '%APPDATA%\\Vectrail\\Runtime\\vectrail-mcp-bridge.js';
  const portFile = params.portFile?.trim() || '%APPDATA%\\Vectrail\\Runtime\\mcp-port.json';
  const stdioCommand = params.stdioCommand?.trim() || 'node';
  const stdioArgs = params.stdioArgs?.length ? params.stdioArgs : [bridgePath];
  const stdioEnv = params.stdioEnv && Object.keys(params.stdioEnv).length ? params.stdioEnv : undefined;

  const lines = [
    'Connect to the running Vectrail Windows video editor via MCP ("vectrail"):',
    '',
    'Option 1 — Local stdio MCP (recommended for Claude Code, Codex, Antigravity (Gemini), WorkBuddy, Cursor, Windsurf, Cherry Studio, etc.):',
    '- name: vectrail',
    `- command: ${JSON.stringify(stdioCommand)}`,
    `- args: ${JSON.stringify(stdioArgs)}`,
    ...(stdioEnv ? [`- env: ${JSON.stringify(stdioEnv)}`] : []),
    `- runtime port discovery file: ${portFile}`,
    '',
    'Option 2 — Streamable HTTP JSON-RPC 2.0 MCP (if your client connects via URL):',
    `- URL: ${endpoint}`,
    '',
    'Instructions:',
    '1. Configure this "vectrail" MCP server using your current client\'s native MCP configuration format or CLI/tool without asking me to edit config files manually.',
    '2. Once connected, verify by calling `get_project` and `list_media`.',
    '3. For Code Motion / MV / AI Tech Creator scenes: inspect beats & transcripts with `analyze_media` / `get_transcript`, author modular HTML/Canvas/Three.js scenes using `html_path` + `window.__vectrailMotion` / `window.__vectrailAudio` / `window.__vectrailLyrics`, inspect keyframes first with `preview_code_motion`, render with `render_code_motion` or `compose_tech_split`, and verify output with `get_frame`.',
  ];
  return lines.join('\n');
}
