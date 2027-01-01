/** Local, read-only observations. Never start plugin initialization, hardware scans,
 * provider tests, dependency installation, or model downloads from this module. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FFMPEG_BIN, FFPROBE_BIN } from '../engine/ffmpeg';
import { getAutoSaveEnabled, getMagicAnimated } from '../settings';
import type { PluginSummary } from '../../shared/djiTypes';
import { toolsForPlugin } from './pluginToolGate';

const entries = {
  'agent-connector': 'Settings / Agent connections: explicit local discovery; native Agent is independent.',
  'media-link-import': 'Plugin center / Media link import: explicitly check engines and authorize any external route.',
  'dji-wireless-import': 'Plugin center / DJI import: explicitly open hardware connection and choose files.',
  'apple-ios-import': 'Plugin center / iPhone import: explicitly choose USB, LocalSend or NekoDrop as supported.',
  'highlight-clipper': 'Plugin center / Highlight clipper: use existing local transcript or explicitly authorize cloud input.',
  'voice-clone-dubbing': 'Plugin center / Voice dubbing: configure provider, then explicitly authorize outgoing text and possible charges.',
  'rembg-matting': 'Plugin center / AI cutout: explicitly prepare runtime and model before local cutout.',
} as const;
type KnownPlugin = keyof typeof entries;
const known = (id: string): id is KnownPlugin => Object.prototype.hasOwnProperty.call(entries, id);
const states = new Set(['disabled','unverified','needs_dependency','needs_configuration','ready','error','unsupported','busy']);
let pluginReader: (() => PluginSummary[]) | undefined;

export function registerWorkspacePluginReader(reader?: () => PluginSummary[]): void { pluginReader = reader; }

export function inspectWorkspacePlugins(args: Record<string, unknown>) {
  if (Object.keys(args).some(k => k !== 'plugin_id')) throw new Error('Unknown argument to list_plugins.');
  if (args.plugin_id !== undefined && (typeof args.plugin_id !== 'string' || !known(args.plugin_id)))
    throw new Error('Unknown bundled runtime plugin ID.');
  if (!pluginReader) return { ok: false, status: 'unavailable_in_this_runtime', plugins: [], guidance: 'A live Desktop plugin manager is not attached. This does not imply plugins are installed, disabled, or healthy.' };
  try {
    const plugins = pluginReader().filter(p => known(p.id) && (args.plugin_id === undefined || p.id === args.plugin_id)).map(p => ({
      id: p.id, installed: true, source: 'bundled-runtime',
      enabled: p.enabled === true,
      state: p.state === 'error' ? 'error' : !p.enabled ? 'disabled' : p.state && states.has(p.state) ? p.state : p.healthy === false ? 'error' : 'unverified',
      shared_tool_names: toolsForPlugin(p.id),
      guidance: entries[p.id as KnownPlugin],
    }));
    return { ok: true, status: 'cached_lifecycle_snapshot', plugins,
      guidance: 'Ready is not proof of a live provider, connected hardware, permission, or successful media job. No scan or install was performed. Tools are subject to the active Agent and draft permission gates.' };
  } catch {
    return { ok: false, status: 'read_failed', plugins: [], guidance: 'Open the plugin center to inspect the local error.' };
  }
}
type Probe = (binary: string, args: string[]) => Promise<string>;
const execAsync = promisify(execFile);
const localProbe: Probe = async (binary, args) => (await execAsync(binary, args, { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 })).stdout;
function version(stdout: string, executable: string): string | undefined {
  const pattern = new RegExp('^' + executable + ' version (\\d+(?:\\.\\d+){0,4})(?:\\b|$)');
  return pattern.exec(stdout.split(/\r?\n/, 1)[0] ?? '')?.[1];
}
export function createFfmpegInspector(probe: Probe, binaries: () => { ffmpeg: string; ffprobe: string }) {
  let inFlight: Promise<unknown> | undefined;
  let inFlightPair:{ffmpeg:string;ffprobe:string}|undefined;
  return (args: Record<string, unknown>) => {
    if (Object.keys(args).length !== 0) throw new Error('inspect_ffmpeg accepts no arguments.');
    const pair=binaries();
    if(inFlight){if(inFlightPair?.ffmpeg!==pair.ffmpeg||inFlightPair?.ffprobe!==pair.ffprobe)throw Error('FFmpeg selection changed during a local check; retry explicitly.');return inFlight;}
    const task = async () => {
      const [engine, demuxer] = await Promise.all([
        probe(pair.ffmpeg, ['-version']).then(out => ({ available: true, version: version(out,'ffmpeg') }), () => ({ available: false })),
        probe(pair.ffprobe, ['-version']).then(out => ({ available: true, version: version(out,'ffprobe') }), () => ({ available: false })),
      ]);
      let filters: 'unchecked'|'unknown'|'checked' = 'unchecked';
      let drawtext: boolean|null = null, whisper: boolean|null = null;
      if (engine.available) {
        try {
          const output = await probe(pair.ffmpeg,['-hide_banner','-filters']);
          // A failed probe or unexpected output is not evidence that filters are missing.
          if (!/^\s*[TSC.]{3}\s+\S+\s+/m.test(output)) filters = 'unknown';
          else {
            filters = 'checked';
            drawtext = /^\s*[TSC.]{3}\s+drawtext\s+/m.test(output);
            whisper = /^\s*[TSC.]{3}\s+whisper\s+/m.test(output);
          }
        } catch { filters = 'unknown'; }
      }
      return { ok: true, ffmpeg: engine, ffprobe: demuxer, filter_check: filters, drawtext, whisper,
        status: !engine.available || !demuxer.available ? 'needs_dependency' : filters !== 'checked' ? 'unverified' : !drawtext ? 'degraded' : 'available',
        guidance: 'Local version/filter checks only; no real encode/decode, hardware test, download or installation. Use Settings / Dependencies for explicit install, mirror or offline package selection.' };
    };
    inFlightPair=pair;
    inFlight = task().finally(() => { inFlight = undefined;inFlightPair=undefined; });
    return inFlight;
  };
}
const localFfmpegInspection=createFfmpegInspector(localProbe, () => ({ ffmpeg: FFMPEG_BIN, ffprobe: FFPROBE_BIN }));
let lastFfmpegInspection:{ffmpeg:string;ffprobe:string;at:number;result:unknown}|undefined;
export async function inspectFfmpeg(args:Record<string,unknown>){
  const ffmpeg=FFMPEG_BIN,ffprobe=FFPROBE_BIN;
  const result=await localFfmpegInspection(args);
  if(ffmpeg===FFMPEG_BIN&&ffprobe===FFPROBE_BIN)lastFfmpegInspection={ffmpeg,ffprobe,at:Date.now(),result};
  return result;
}
/** Read the last completed version/filter probe without starting a subprocess.
 * Bind it to the currently resolved binary pair and never expose their paths. */
export function lastWorkspaceFfmpegInspection(){
  const last=lastFfmpegInspection;
  if(!last||last.ffmpeg!==FFMPEG_BIN||last.ffprobe!==FFPROBE_BIN)return {status:'not_checked'};
  return {status:'last_completed_probe',checked_at:last.at,result:last.result};
}

/** Only explicitly allowlisted harmless preferences. Never return provider config, keys, paths,
 * cookies, recent projects, or raw settings. */
export function getWorkspacePreferences(args: Record<string, unknown>) {
  if (Object.keys(args).length !== 0) throw new Error('get_workspace_preferences accepts no arguments.');
  return { ok: true, auto_save: getAutoSaveEnabled() !== false, agent_animation: getMagicAnimated() !== false,
    guidance: 'Read-only preferences. Changing application-wide settings requires a separate user action.' };
}

/** Capability recipes are not executable commands. Surface the exact current boundary
 * instead of letting an Agent invent an action or bypass device/personal-data consent. */
export const IMPORT_CAPABILITIES = {
  reproduce_reference_video: {
    plugin_id: 'media-link-import',
    intent: 'Understand a user-supplied reference video and reproduce editing structure with authorized material.',
    prerequisites: ['Selected project', 'User confirms they own or may import the source', 'Available resolver and FFmpeg if required'],
    user_actions: ['Choose external resolver and approve disclosure of the submitted URL if needed', 'Supply an authorized local file when the reference cannot be imported'],
    permissions: ['network access to authorized source', 'explicit third-party URL consent', 'project media import'],
    existing_service: ['healthCheck', 'resolveLink', 'importLinks', 'listTasks', 'cancelTask', 'createScopedLinkImport', 'releaseScopedLinkImport'],
    scoped_host_routes: ['direct_https (authorized exact MP4/MOV URL)', 'bugpk (per-request URL disclosure approval plus separate CDN download approval; only supported source platforms)'],
    available_shared_tools: ['resolve_media_link','import_media_link','list_media_import_tasks'],
    agent_action_boundary: 'Project draft/MCP discovery is read-only. The home Workbench can offer scoped reference import only for explicitly authorized literal user URL in a selected managed workspace with separate native approval. Never guess an asset ID or bypass that host.',
    status_progress: { source: 'MediaImportService.listTasks()', fields: ['id','status','downloadedBytes','totalBytes','importedAssetIds'], next: 'After successful import verify returned asset IDs in the same project; analyze_media then use list_editing_resources for shot design.' },
    pending_adapter: 'ScopedLinkImportService is attached to the home Workbench host only for an explicitly authorized single-video input with bounded HTTPS, native exact operation approvals, and persisted asset IDs. A discovery response is not a grant, and cannot run imports from project draft or MCP.',
  },
  import_phone_media: {
    plugin_id: 'apple-ios-import',
    intent: 'Bring selected photos or original videos from an iPhone or iPad into the project.',
    prerequisites: ['Selected project', 'Plugin enabled', 'USB driver on supported platform, or LocalSend with selected LAN, or compatible NekoDrop'],
    user_actions: ['Unlock phone and approve Trust for USB', 'Select files on phone or explicitly choose media IDs', 'Approve incoming LocalSend sender/file list or start approved NekoDrop receiver'],
    permissions: ['selected USB media only','temporary user-selected LAN receiver','selected files only','project media import'],
    existing_service: ['openDialog','scanUsb','listUsbMedia','copyUsb','startWifi','confirmWifi','startNekodrop','importSelected','closeDialog'],
    available_shared_tools: [],
    agent_action_boundary: 'Desktop IPC only. Do not start a receiver, scan USB, approve transfer, or read phone media from Agent. Provide next step and wait for user.',
    status_progress: { source: 'IosImportPlugin.snapshot(), vectrail:ios-import-state', fields: ['routes','usbProgress.status','usbProgress.completed','wifi.received','wifi.total','busyImport','staged.imported'], next: 'Existing importSelected marks staged IDs imported; Agent requires explicit project-scoped asset IDs, not guessed from names.' },
    pending_adapter: 'Explicit user-granted device/project session; cached redacted progress; selected IDs only; atomic actual Asset ID receipt and cancellation. Not implemented by this recipe.',
  },
  import_dji_media: {
    plugin_id: 'dji-wireless-import',
    intent: 'Bring selected camera footage from DJI hardware or supported USB storage into the project.',
    prerequisites: ['Selected project', 'Plugin enabled', 'Supported OS/driver or local USB file route', 'Camera connected'],
    user_actions: ['Choose and approve Bluetooth camera pairing or Wi-Fi connection; warn about temporary network interruption', 'Select media to copy; authorize destination'],
    permissions: ['selected device and network only','selected camera media','project import'],
    existing_service: ['refreshEnvironment','scanCameras','connectCamera','connectDirectWifi','refreshMedia','enqueueDownloads','cancelDownload','retryDownload','listUsbVolumes','importUsbFiles','cancelUsbImport','disconnectCamera'],
    available_shared_tools: [],
    agent_action_boundary: 'Desktop IPC only. Do not scan hardware, join Wi-Fi, install dependencies or copy footage from Agent without a purpose-built authorization adapter.',
    status_progress: { source: 'DjiWirelessImportService.snapshot()', fields: ['status.phase','status.connected','tasks.status','tasks.downloadedBytes','tasks.size','tasks.importedAssetIds','usbTasks.status','usbTasks.copiedBytes','usbTasks.importedAssetIds'], next: 'When done, verify importedAssetIds against project assets; auto-import may be off. Do not treat a copied file as imported.' },
    pending_adapter: 'Project-scoped device authorization, redacted status, immutable selected IDs, job lifecycle/cancellation and asset receipt. Not implemented by this recipe.',
  }
} as const;

export function discoverImportCapability(args: Record<string, unknown>) {
  if (Object.keys(args).some(k=>k!=='intent') || typeof args.intent !== 'string' || !Object.prototype.hasOwnProperty.call(IMPORT_CAPABILITIES,args.intent)) throw new Error('Select a known import intent.');
  const recipe=IMPORT_CAPABILITIES[args.intent as keyof typeof IMPORT_CAPABILITIES];
  const observed=inspectWorkspacePlugins({plugin_id:recipe.plugin_id});
  const plugin=observed.plugins[0];
  const readiness=!observed.ok?'unknown_runtime':!plugin?'not_registered':plugin.state;
  const next=readiness==='disabled'?'Ask user or present explicit plugin-enable confirmation.':
    readiness==='needs_dependency'?'Describe missing dependency and request an explicit installation or offline path; do not install.':
    readiness==='needs_configuration'?'Guide user to configuration; do not reveal secrets or use another provider.':
    readiness==='ready'?'Check workflow prerequisites and authorization; ready is not permission.':
    readiness==='unsupported'?'Use an authorized local import fallback.':
    readiness==='busy'?'Wait for the user-authorized active operation; do not initiate duplicate work.':
    'Request an explicit, appropriate local health/device check in the supported interface; do not guess readiness.';
  return {ok:true,...recipe,readiness,inspection_status:observed.status,next,action_executed:false,operation_progress_available:false,
    guidance:'This recipe only discovers capability and reads cached lifecycle state. No hardware, source URL, credentials, transfer, or media job has been accessed; progress fields describe the service contract, not any live job.'};
}
