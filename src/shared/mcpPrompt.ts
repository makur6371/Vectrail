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
    'Option 1 — Local stdio MCP (recommended for Claude Code, Codex, WorkBuddy, Cursor, Windsurf, Cherry Studio, etc.):',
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
    '3. For maximum speed, use `run_mcp_batch` to bundle up to 32 editing steps (supporting "$prev.clip_id" / "$steps.0.id" refs) in ONE round-trip, use `list_templates` / `get_template` / `apply_template` for full multi-track creator blueprints (explainer boards, SFX, masks, rhythm keyframes), and verify multi-frame output with `inspect_timeline_strip` or `get_frame`.',
    '4. To inspect or synchronize live editor UI state (selected clips, active modal, inspector tab, timeline tool/flags/zoom), use `get_ui_state` and `ui_action` (`select_and_focus`, `open_template_studio`, etc.). When driving Vectrail via Windows GUI automation (`@oai/sky` / UIA), all panels, tabs, sliders, and timeline clips expose accessibility names/states, and `Ctrl+Shift+P` opens the searchable Command Palette.',
    '5. For Code Motion / MV / AI Tech Creator scenes: inspect beats & transcripts with `analyze_media` / `get_transcript`, author modular HTML/Canvas/Three.js scenes using `html_path` + `window.__vectrailMotion` / `window.__vectrailAudio` / `window.__vectrailLyrics`, inspect keyframes first with `preview_code_motion`, render with `render_code_motion` or `compose_tech_split`, and verify output with `get_frame`.',
  ];
  return lines.join('\n');
}
