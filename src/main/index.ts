import { SpecialistWorkbench,type SpecialistRequest } from './magic/specialists/workbench';
import { listProviderModels, cancelProviderModels } from './providerCatalog';
import { listProviders, saveProvider, deleteProvider, selectProvider, bindNativeProvider, acquireNativeProvider, markProviderVerification, setProviderSecretStorage } from './providerProfiles';
import { providerModelOptionId, type ProviderDraft } from '../shared/providerProfiles';
import { ProjectWorkspaceService } from './projectWorkspace';
import { SupervisorWorkbench, extractUserSourceUrls, type WorkbenchInput } from './magic/supervisor/workbench';
import { SupervisorImportCapabilityHandler, mediaImportLinkFactory, type ImportApprovalCard } from './magic/supervisor/importCapabilityHandler';
import { registerWorkspacePluginReader } from './mcp/workspaceCapabilityTools';
import type { ProjectCreateRequest, ProjectRenameRequest } from '../shared/projectWorkspace';
import { app, BrowserWindow, dialog, ipcMain, protocol, shell, safeStorage } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CloudAiConfig, ExportSettings, Project, ReplayRequest } from '../shared/types';
import type { EditorUiCommand, EditorUiState } from '../shared/types';
import type {
  AgentApprovalDecision,
  AgentProviderId,
  AgentSendTurnInput,
} from '../shared/agentTypes';
import type { DependencySourceId } from '../shared/dependencyTypes';
import type { DjiPluginSettings } from '../shared/djiTypes';
import type { MediaImportPluginSettings, VideoImportMedia } from '../shared/mediaImportTypes';
import type { ReferencePointerOptions, ReferenceTitleOptions } from '../shared/referenceLaunchEffects';
import { applyReferencePointer, applyReferenceTitle } from './engine/referenceLaunchEffects';
import { applyReferenceTutorialFull, type ReferenceTutorialFullInput } from './engine/referenceTutorialFull';
import type { ReferenceSound, ReferenceToolInput } from '../shared/referenceTools';
import { applyReferenceTool, previewReferenceSound } from './engine/referenceTools';
import type { ZhouReferenceOptions } from '../shared/referenceZhou';
import { applyZhouReference, previewZhouBackdrop } from './engine/referenceZhou';
import type { ReferenceGrid } from '../shared/referenceGrid';
import { placeReferenceGrid, referenceGridPng } from './engine/referenceGrid';
import type { CodeMotionSpec } from '../shared/codeMotionTemplates';
import { addTrack, computeExportRenderSize, makeClipsForAsset, resolveOverlaps, snapFrame } from '../shared/project';
import { previewCodeMotionFrames, renderCodeMotionVideo } from './engine/codeMotion';
import { placeOpenDesignMotion, previewOpenDesignMotion, openDesignPreviewDocument } from './engine/openDesignPlacement';
import { applyEditingResource } from './mcp/resourceTools';
import type { OpenDesignClipSettings } from '../shared/openDesignPresets';
import {
  deleteUserTemplate,
  importUserTemplates,
  listUserTemplates,
  saveUserTemplate,
} from './engine/templateStore';
import { loadSavedShortcuts, ProjectStore, saveShortcutsConfig } from './state';
import {
  checkForAppUpdates,
  clearRecentProjects,
  getAutoSaveEnabled,
  getCloudAiConfig,
  resolveCloudAsrConfig,
  getMagicAnimated,
  getRecentProjects,
  saveCloudAiConfig,
  setAutoSaveEnabled,
  setMagicAnimated,
} from './settings';
import { downloadWhisperModel, getWhisperStatus, WhisperStatus } from './engine/analyzer';
import { detectSpeechCutsCloudFirst } from './engine/cloudSpeech';
import { FfmpegStatus, getFfmpegStatus, installFfmpegWithWinget, getCacheDir } from './engine/ffmpeg';
import { DependencyManager } from './engine/dependencyManager';
import { buildFcpxml, exportJianyingDraft } from './engine/nleExport';
import { buildAssCaptionsDocument, buildCaptionBlocks, buildSrtCaptionsDocument } from '../shared/captions';
import { MCP_DEFAULT_PORT, MCPServer } from './mcp/server';
import { runStdioMcpBridge } from './mcp/bridge';
import {
  callMCPTool,
  registerHighlightClipperForMcp,
  registerMediaImportServiceForMcp,
  registerReplayDispatcherForMcp,
  registerVoiceDubbingForMcp,
  registerRembgMattingForMcp,
} from './mcp/tools';
import { ReplayCaptureController, ReplayCaptureResult } from './engine/replayRecorder';
import {
  cancelMagicRun,
  hasActiveMagicRun,
  getMcpStdioTarget,
  MagicBackend,
  runMagicPrompt,
  testCloudAiConnection,
} from './magic/agentConnect';
import { AgentSessionManager } from './magic/agentSessionManager';
import { PluginManager } from './plugins/manager';
import { IosImportPlugin } from './plugins/ios-import/service';
import { DjiWirelessImportService } from './plugins/dji-wireless-import/service';
import { MediaImportService } from './plugins/media-import/service';
import { HighlightClipperService } from './plugins/highlight-clipper/service';
import { VoiceDubbingService } from './plugins/voice-dubbing/service';
import { RembgCutoutRequest, RembgMattingService, RembgModel } from './plugins/rembg-matting/service';
import { AgentConnectorPlugin } from './plugins/agent-connector/service';

if (process.argv.includes('--mcp')) {
  const port = Number.parseInt(process.env.VECTRAIL_MCP_PORT || process.env.EDITROOM_MCP_PORT || '', 10) || MCP_DEFAULT_PORT;
  runStdioMcpBridge(port);
} else {
  const isolatedCache = process.env.VECTRAIL_CACHE_DIR ?? process.env.EDITROOM_CACHE_DIR;
  if (isolatedCache) {
    const userDataDir = path.join(isolatedCache, 'ElectronUserData');
    fs.mkdirSync(userDataDir, { recursive: true });
    app.setPath('userData', userDataDir);
  }
  if (process.platform === 'win32') {
    app.commandLine.appendSwitch('no-sandbox');
    app.commandLine.appendSwitch('disable-gpu-sandbox');
    app.commandLine.appendSwitch('disable-features', 'RendererCodeIntegrity');
  }
  if (process.env.VECTRAIL_DISABLE_A11Y !== '1') {
    app.commandLine.appendSwitch('force-renderer-accessibility');
  }
  const cdpPort = process.env.VECTRAIL_CDP_PORT?.trim();
  if (cdpPort && /^\d+$/.test(cdpPort)) {
    app.commandLine.appendSwitch('remote-debugging-port', cdpPort);
  }
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'vectrail-media',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
    },
    {
      scheme: 'vectrail-dji',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
    },
    {
      scheme: 'vectrail-webimport',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
    },
  ]);

  const store = new ProjectStore();
  const mcpServer = new MCPServer(store);
  const dependencyManager = new DependencyManager();
  const agentConnectorPlugin = new AgentConnectorPlugin();
  const agentManager = new AgentSessionManager(store, mcpServer, agentConnectorPlugin);
  agentConnectorPlugin.setOnDisabled(()=>agentManager.cancelExternalRun());
  const projectWorkspaces = new ProjectWorkspaceService(path.join(app.getPath('documents'), 'Vectrail Projects'));
  // One main-owned workbench instance. Lazily opened by explicit editor IPC,
  // never starts a background worker or reads history at process startup.
  let workbench:SupervisorWorkbench|undefined;
  let workbenchLease=false;
  let specialistWorkbench:SpecialistWorkbench|undefined;
  const assertNoWorkbench=()=>{if(workbenchLease||workbench?.isBusy()||specialistWorkbench?.isBusy())throw Error('Finish or stop the Workbench task before changing this project.');};
  const workbenchHostIdle=()=>!workbenchLease&&!store.isDirty&&!agentManager.hasWorkspaceLock()&&!hasActiveMagicRun()&&!store.replayCapture.active&&!store.exports.list().some(x=>x.status==='waiting'||x.status==='running');
  const getWorkbench=()=>{if(workbench)return workbench;
  const host:{isIdle:()=>boolean;prepareForSession:(target:import('../shared/projectWorkspace').ProjectWorkspaceRef)=>void;acquire:(target:import('./magic/supervisor/dispatchBridge').WorkspaceTarget)=>import('./magic/supervisor/dispatchBridge').WorkspaceGuard}={
    isIdle:workbenchHostIdle,
    prepareForSession(target){
      if(!workbenchHostIdle())throw Error('Project is busy or unsaved.');
      const current=projectWorkspaces.resolveProject(target.workspaceId);
      if(current.revision!==target.revision||current.canonicalProjectPath!==target.canonicalProjectPath)throw Error('Project changed.');
      if(store.filePath!==target.canonicalProjectPath)store.openFromFile(target.canonicalProjectPath);
    },
    acquire(target){
      if(!workbenchHostIdle()||store.filePath!==target.canonicalProjectPath||projectWorkspaces.resolveProject(target.workspaceId).revision!==target.revision)throw Error('Project is busy or changed.');
      workbenchLease=true;
      const live=JSON.stringify(store.project);
      return {assertCurrent:()=>{
        if(!workbenchLease||store.filePath!==target.canonicalProjectPath||store.isDirty||JSON.stringify(store.project)!==live||projectWorkspaces.resolveProject(target.workspaceId).revision!==target.revision)throw Error('Project changed.');
      },release:()=>{workbenchLease=false;}};
    },
  };
  workbench=new SupervisorWorkbench(projectWorkspaces,agentManager,host,getCacheDir('SupervisorWorkbench'),(scope,progress)=>
    new SupervisorImportCapabilityHandler(scope,projectWorkspaces,store,{
      ...host,
      approve:async(card:Readonly<ImportApprovalCard>)=>{
        if(!mainWindow||mainWindow.isDestroyed())return false;
        // Independent exact source or CDN approval, not the generic model
        // run confirmation. No grant/token returned to model or renderer.
        if(card.kind==='phone-staged-import')return false; // trusted staged selection UI not connected
        const r=card.request;
        const detail=[
          'Project: '+card.projectName,
          card.kind==='reference-resolve'?'Send this exact supplied URL to the external resolver:':'Download this exact approved media URL:',
          r.url,'Recipient: '+r.recipient,'Maximum bytes: '+r.maxBytes,
          'Only continue if you own or are authorized to import this material.',
          'No sign-in, cookies or private account access. Successful import is saved to this project.'
        ].join('\n');
        const result=await dialog.showMessageBox(mainWindow,{type:'warning',buttons:['Cancel','Confirm rights and allow'],defaultId:0,cancelId:0,
          title:card.kind==='reference-resolve'?'Authorize external link resolver':'Authorize exact reference download',message:'Approve this separate network operation?',detail});
        return result.response===1;
      },
      progress:event=>progress(event.status.state)
    },mediaImportLinkFactory(mediaImportPlugin),iosImport));

  workbench.onEvent(event=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:workbench-event',event);});
  return workbench;};
  const assertProjectIdle=(switching:boolean)=>{
    assertNoWorkbench();
    if((!switching&&agentManager.hasWorkspaceLock())||hasActiveMagicRun()||store.replayCapture.active||store.exports.list().some(x=>x.status==='waiting'||x.status==='running'))
      throw new Error('Finish or stop the current editing task, draft or export before changing projects.');
    if(switching&&store.isDirty)throw new Error('Save the current project before opening or creating another project.');
  };
  const openExplicitProject=(fp:string)=>{
    const ref=projectWorkspaces.inspectExplicitProject(fp);
    if(store.filePath&&path.resolve(store.filePath)===ref.canonicalProjectPath)return store.snapshot();
    assertProjectIdle(true);
    store.openFromFile(ref.canonicalProjectPath);return store.snapshot();
  };

  agentManager.onEvent((ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vectrail:agent-event', ev);
    }
  });
  const pluginManager = new PluginManager();
  registerWorkspacePluginReader(()=>pluginManager.list());
  pluginManager.register(agentConnectorPlugin);
  const djiPlugin = new DjiWirelessImportService(store);
  pluginManager.register(djiPlugin);
  const mediaImportPlugin = new MediaImportService(store);
  pluginManager.register(mediaImportPlugin);
  registerMediaImportServiceForMcp(mediaImportPlugin);
  const highlightClipperPlugin = new HighlightClipperService(store);
  pluginManager.register(highlightClipperPlugin);
  registerHighlightClipperForMcp(highlightClipperPlugin);
  const voiceDubbingPlugin = new VoiceDubbingService(store,async plan=>{
    if(!mainWindow||mainWindow.isDestroyed()||!mainWindow.isVisible())return false;
    const recipients=plan.recipients.map(route=>route.recipient+' ('+route.model+')').join('；');
    const operation=plan.operation==='voiceover'?'生成旁白':plan.operation==='translate'?'翻译字幕':'翻译字幕并合成配音';
    const choice=await dialog.showMessageBox(mainWindow,{
      type:'question',buttons:['取消 / Cancel','同意发送并执行 / Authorize'],cancelId:0,defaultId:0,
      message:operation+'：是否发送文本给云端供应商？',
      detail:`接收者及模型：${recipients}\n发送的文本约 ${plan.characters} 字符（文稿或字幕；译制时也发送生成的译文）。可能产生付费请求。\n内容预览：${plan.preview}`
    });
    return choice.response===1;
  });
  pluginManager.register(voiceDubbingPlugin);
  registerVoiceDubbingForMcp(voiceDubbingPlugin);
  const rembgPlugin = new RembgMattingService(store);
  pluginManager.register(rembgPlugin);
  registerRembgMattingForMcp(rembgPlugin);
  rembgPlugin.setProgressListener((ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vectrail:rembg-progress', ev);
    }
  });
  let mainWindow: BrowserWindow | null = null;
  const iosImport = new IosImportPlugin(store,path.join(app.getPath('videos'),'Vectrail Imports','iPhone'),state=>{
    if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:ios-import-state',state);
  });
  pluginManager.register(iosImport);

  const gotSingleInstanceLock = isolatedCache ? true : app.requestSingleInstanceLock();
  if (!gotSingleInstanceLock) {
    app.quit();
  } else {
    app.on('second-instance', (_e, argv) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
      const openArg = argv.find(
        (a) => (a.toLowerCase().endsWith('.vectrail') || a.toLowerCase().endsWith('.editroom')) && fs.existsSync(a)
      );
      if (openArg) {
        try {
          store.openFromFile(openArg);
        } catch {
          // ignore invalid project arg
        }
      }
    });
  }

  const broadcastSnapshot = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const snap = store.snapshot();
      mainWindow.setTitle(`Vectrail — ${snap.title}${snap.isDirty ? ' *' : ''}`);
      mainWindow.webContents.send('vectrail:snapshot', snap);
    }
  };

  store.onChange(broadcastSnapshot);
  store.onUiCommand((cmd: EditorUiCommand) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vectrail:ui-command', cmd);
    }
  });
  djiPlugin.onStateChange((djiSnap) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vectrail:dji-state', djiSnap);
    }
  });
  mediaImportPlugin.onTasks((tasks) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vectrail:media-import-tasks', tasks);
    }
  });
  mediaImportPlugin.onLogs((logs) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vectrail:media-import-logs', logs);
    }
  });
  mcpServer.setExternalToolListener((ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vectrail:mcp-activity', ev);
    }
  });

  const replayRecorder = new ReplayCaptureController(store);
  let pendingReplayWaiter: ((res: { ok: boolean; error?: string; capture?: ReplayCaptureResult }) => void) | null = null;
  let pendingReplayRequest: ReplayRequest | null = null;

  registerReplayDispatcherForMcp(async (req: ReplayRequest) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, error: 'Vectrail main window is not available.' };
    }
    const pair = store.getReplayPair(req.fromIndex, req.toIndex);
    if (!pair) return { ok: false, error: 'No action history available to replay.' };
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    const reqWithId: ReplayRequest = { ...req, requestId: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
    const donePromise = new Promise<{ ok: boolean; error?: string; capture?: ReplayCaptureResult }>((resolve) => {
      const timer = setTimeout(() => {
        pendingReplayWaiter = null;
        resolve({ ok: false, error: 'Replay timed out.' });
      }, 120000);
      pendingReplayWaiter = (payload) => {
        clearTimeout(timer);
        pendingReplayWaiter = null;
        resolve(payload);
      };
    });
    pendingReplayRequest = reqWithId;
    mainWindow.webContents.send('vectrail:replay-request', reqWithId);
    // Fire-and-forget: keep the MCP call short so renderer IPC keeps flowing.
    // Completion still resolves `donePromise` (recorded in the action log / capture folder).
    void donePromise;
    return { ok: true, started: true };
  });

  const getMcpStatus = () => ({
    running: mcpServer.running,
    enabled: mcpServer.enabled,
    endpoint: mcpServer.endpoint,
    ...getMcpStdioTarget(),
    problem: mcpServer.problem,
    clients: [...mcpServer.clients.values()],
  });

  const createWindow = () => {
    const iconPath = app.isPackaged
      ? path.join(process.resourcesPath, 'icon.png')
      : path.resolve(__dirname, '../../build/icon.png');
    mainWindow = new BrowserWindow({
      width: 1460,
      height: 920,
      minWidth: 1080,
      minHeight: 680,
      title: 'Vectrail',
      backgroundColor: '#0A0A0A',
      titleBarStyle: 'hidden',
      frame: false,
      show: false,
      icon: iconPath,
      webPreferences: {
        preload: path.resolve(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    const showTimer = setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    }, 2500);
    mainWindow.once('ready-to-show', () => {
      clearTimeout(showTimer);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setTitle(`Vectrail — ${store.title}${store.isDirty ? ' *' : ''}`);
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });

    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) {
      void mainWindow.loadURL(devUrl);
    } else {
      void mainWindow.loadFile(path.resolve(__dirname, '../../dist/index.html'));
    }
    mainWindow.webContents.on('console-message', (_e, level, message) => {
      if (level >= 2) console.error('[Renderer]', message);
    });
    mainWindow.on('close', (e) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (process.env.VECTRAIL_CDP_PORT || process.env.VECTRAIL_SKIP_CLOSE_PROMPT === '1') return;
      if (!store.isDirty) return;
      const choice = dialog.showMessageBoxSync(mainWindow, {
        type: 'question',
        buttons: ['Save & Exit', 'Discard Changes', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        title: 'Unsaved Changes',
        message: `Save changes to "${store.title}" before closing?`,
        detail: 'Unsaved timeline edits will be lost if discarded.',
      });
      if (choice === 2) {
        e.preventDefault();
        return;
      }
      if (choice === 0) {
        if (store.filePath) {
          store.saveToFile();
        } else {
          const saveRes = dialog.showSaveDialogSync(mainWindow, {
            title: 'Save Vectrail Project',
            defaultPath: `${store.title}.vectrail`,
            filters: [{ name: 'Vectrail Project', extensions: ['vectrail'] }],
          });
          if (!saveRes) {
            e.preventDefault();
            return;
          }
          store.saveToFile(saveRes);
        }
      } else {
        store.clearRecoverySnapshot();
      }
    });
  };

const MEDIA_MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

function openMediaRangeStream(filePath: string, start: number, end: number): ReadableStream<Uint8Array> {
  let handle: fs.promises.FileHandle | null = null;
  let offset = start;
  const chunkSize = 1024 * 1024;
  const closeHandle = async () => {
    const current = handle;
    handle = null;
    if (current) await current.close().catch(() => {});
  };
  return new ReadableStream<Uint8Array>({
    async start() {
      handle = await fs.promises.open(filePath, 'r');
    },
    async pull(controller) {
      if (!handle || offset > end) {
        await closeHandle();
        controller.close();
        return;
      }
      const remaining = end - offset + 1;
      const toRead = Math.min(chunkSize, remaining);
      const buffer = Buffer.allocUnsafe(toRead);
      try {
        const { bytesRead } = await handle.read(buffer, 0, toRead, offset);
        if (bytesRead <= 0) {
          await closeHandle();
          controller.close();
          return;
        }
        offset += bytesRead;
        controller.enqueue(new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead));
        if (offset > end) {
          await closeHandle();
          controller.close();
        }
      } catch (err) {
        await closeHandle();
        controller.error(err);
      }
    },
    async cancel() {
      await closeHandle();
    },
  });
}

async function serveMediaRequest(req: Request, filePath: string): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range',
      },
    });
  }
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    return new Response('Not Found', { status: 404 });
  }
  if (!stat.isFile()) return new Response('Not Found', { status: 404 });

  const size = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const mime = MEDIA_MIME_TYPES[ext] ?? 'application/octet-stream';
  const baseHeaders: Record<string, string> = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
  };

  const rangeHeader = req.headers.get('range');
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2]) || size === 0) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` },
      });
    }
    let start: number;
    let end: number;
    if (!match[1]) {
      const suffix = Number.parseInt(match[2], 10);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        return new Response(null, {
          status: 416,
          headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` },
        });
      }
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number.parseInt(match[1], 10);
      end = match[2] ? Math.min(size - 1, Number.parseInt(match[2], 10)) : size - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || end < start) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` },
      });
    }
    const headers = {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
    };
    if (req.method === 'HEAD') return new Response(null, { status: 206, headers });
    return new Response(openMediaRangeStream(filePath, start, end), { status: 206, headers });
  }

  const headers = { ...baseHeaders, 'Content-Length': String(size) };
  if (req.method === 'HEAD' || size === 0) return new Response(null, { status: 200, headers });
  return new Response(openMediaRangeStream(filePath, 0, size - 1), { status: 200, headers });
}

  app.whenReady().then(() => {
    protocol.handle('vectrail-media', async (req) => {
      const u = new URL(req.url);
      const filePath = u.searchParams.get('path') ?? '';
      if (!filePath || !fs.existsSync(filePath)) {
        return new Response('Not Found', { status: 404 });
      }
      return serveMediaRequest(req, filePath);
    });

    protocol.handle('vectrail-dji', async (req) => {
      const result = await djiPlugin.serveRemoteMedia(req.url);
      return new Response(result.body, {
        status: result.status,
        headers: { 'Content-Type': result.contentType },
      });
    });

    protocol.handle('vectrail-webimport', async (req) => {
      const mediaUrl = new URL(req.url).searchParams.get('url') ?? '';
      if (!/^https?:\/\//i.test(mediaUrl)) return new Response('Bad Request', { status: 400 });
      const range = req.headers.get('range') ?? undefined;
      const result = (await mediaImportPlugin.streamRemote(mediaUrl, range)) as {
        status: number;
        contentType: string;
        contentLength?: string;
        contentRange?: string;
        acceptRanges?: string;
        body: unknown;
      };
      const headers: Record<string, string> = {
        'Content-Type': result.contentType,
      };
      if (result.contentLength) headers['Content-Length'] = result.contentLength;
      if (result.contentRange) headers['Content-Range'] = result.contentRange;
      if (result.acceptRanges) headers['Accept-Ranges'] = result.acceptRanges;
      return new Response(result.body as ReadableStream, { status: result.status, headers });
    });

    const rawMcpPort = process.env.VECTRAIL_MCP_PORT ?? process.env.EDITROOM_MCP_PORT;
    const parsedMcpPort = rawMcpPort !== undefined ? Number.parseInt(rawMcpPort, 10) : Number.NaN;
    const startupMcpPort = Number.isFinite(parsedMcpPort) && parsedMcpPort >= 0 ? parsedMcpPort : MCP_DEFAULT_PORT;
    mcpServer.start(startupMcpPort);
    void pluginManager.initAll();
    if (process.env.VECTRAIL_DISABLE_A11Y !== '1') {
      app.setAccessibilitySupportEnabled(true);
    }
    createWindow();

    const openArg = process.argv.find(
      (a) => (a.toLowerCase().endsWith('.vectrail') || a.toLowerCase().endsWith('.editroom')) && fs.existsSync(a)
    );
    if (openArg) {
      try {
        store.openFromFile(openArg);
      } catch {
        // ignore invalid project arg
      }
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('before-quit', () => { void iosImport.dispose(); });
  app.on('window-all-closed', () => {
    store.dispose();
    void pluginManager.disposeAll();
    mcpServer.stop();
    if (process.platform !== 'darwin') app.quit();
  });

  ipcMain.handle('vectrail:get-snapshot', () => store.snapshot());
  ipcMain.handle('vectrail:mutate-project', (_e, nextProject: Project, recordHistory = true) => {
    assertNoWorkbench();
    store.replaceProject(nextProject, recordHistory);
    return store.snapshot();
  });
  ipcMain.handle('vectrail:undo', () => {
    assertNoWorkbench();
    store.undo();
    return store.snapshot();
  });
  ipcMain.handle('vectrail:redo', () => {
    assertNoWorkbench();
    store.redo();
    return store.snapshot();
  });
  ipcMain.handle('vectrail:undo-to', (_e, targetIndex: number) => {
    assertNoWorkbench();
    store.undoTo(targetIndex);
    return store.snapshot();
  });
  ipcMain.handle('vectrail:get-replay-pair', (_e, fromIndex = 0, toIndex?: number) => {
    return store.getReplayPair(fromIndex, toIndex);
  });
  ipcMain.handle('vectrail:poll-replay', () => {
    const next = pendingReplayRequest;
    pendingReplayRequest = null;
    return next;
  });
  ipcMain.handle('vectrail:start-replay-capture', async (_e, fps = 30) => {
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window unavailable.');
    const outputPath = await replayRecorder.start(mainWindow, fps);
    return { ok: true, outputPath };
  });
  ipcMain.handle('vectrail:stop-replay-capture', async (_e, importResult = false) => {
    const res = await replayRecorder.stop();
    if (res.ok && res.filePath && importResult) {
      await store.importFiles([res.filePath]).catch(() => undefined);
    }
    return res;
  });
  ipcMain.handle(
    'vectrail:replay-finished',
    (_e, payload: { ok: boolean; error?: string; capture?: ReplayCaptureResult }) => {
      if (pendingReplayWaiter) pendingReplayWaiter(payload);
    }
  );
  ipcMain.handle('vectrail:set-playhead', (_e, t: number) => {
    store.setPlayhead(t);
  });
  ipcMain.handle('vectrail:set-playing', (_e, playing: boolean) => {
    store.setPlaying(playing);
  });
  ipcMain.handle('vectrail:report-ui-state', (_e, patch: Partial<EditorUiState>) => {
    return store.updateUiState(patch);
  });
  ipcMain.handle('vectrail:get-ui-state', () => {
    return store.uiState;
  });
  ipcMain.handle('vectrail:import-dialog', async () => {
    if (!mainWindow) return store.snapshot();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Media',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Media Files',
          extensions: ['mp4', 'mov', 'mkv', 'webm', 'mxf', 'avi', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'png', 'jpg', 'jpeg', 'webp'],
        },
      ],
    });
    if (!res.canceled && res.filePaths.length) {
      await store.importFiles(res.filePaths);
    }
    return store.snapshot();
  });
  ipcMain.handle('vectrail:import-paths', async (_e, paths: string[]) => {
    await store.importFiles(paths);
    return store.snapshot();
  });
  ipcMain.handle('vectrail:import-folder-dialog', async () => {
    if (!mainWindow) return store.snapshot();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Folder',
      properties: ['openDirectory', 'multiSelections'],
    });
    if (!res.canceled && res.filePaths.length) {
      await store.importFiles(res.filePaths);
    }
    return store.snapshot();
  });
  ipcMain.handle('vectrail:show-in-explorer', (_e, filePath: string) => {
    if (filePath && fs.existsSync(filePath)) shell.showItemInFolder(filePath);
  });
  ipcMain.handle('vectrail:reload-asset', async (_e, assetID: string) => {
    assertNoWorkbench();
    await store.reloadAsset(assetID);
    return store.snapshot();
  });
  ipcMain.handle('vectrail:delete-asset', (_e, assetID: string) => {
    assertNoWorkbench();
    store.deleteAsset(assetID);
    return store.snapshot();
  });
  ipcMain.handle('vectrail:open-dialog', async () => {
    if (!mainWindow) return store.snapshot();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Open Vectrail Project',
      filters: [{ name: 'Vectrail Project', extensions: ['vectrail', 'editroom', 'json'] }],
      properties: ['openFile'],
    });
    if (!res.canceled && res.filePaths[0]) {
      return openExplicitProject(res.filePaths[0]);
    }
    return store.snapshot();
  });
  ipcMain.handle('vectrail:open-path', (_e, filePath: string) => openExplicitProject(filePath));
  ipcMain.handle('vectrail:project-workspace-context', ()=>({defaultParent:projectWorkspaces.defaultParent}));
  ipcMain.handle('vectrail:project-workspace-list', ()=>projectWorkspaces.list());
  ipcMain.handle('vectrail:project-workspace-resolve', (_e,key:string)=>projectWorkspaces.resolveProject(key));
  ipcMain.handle('vectrail:project-workspace-artifacts', (_e,id:string)=>projectWorkspaces.listProjectArtifacts(id));
  ipcMain.handle('vectrail:project-workspace-parent', async()=>{
    if(!mainWindow)return null;
    const result=await dialog.showOpenDialog(mainWindow,{title:'Choose project parent folder',properties:['openDirectory','createDirectory']});
    return result.canceled||!result.filePaths[0]?null:projectWorkspaces.authorizeParent(result.filePaths[0]);
  });
  ipcMain.handle('vectrail:project-workspace-create', (_e,request:ProjectCreateRequest)=>{
    assertProjectIdle(true);
    const ref=projectWorkspaces.createProject(request);
    store.openFromFile(ref.canonicalProjectPath);return store.snapshot();
  });
  ipcMain.handle('vectrail:project-workspace-rename', (_e,request:ProjectRenameRequest)=>{
    assertProjectIdle(false);
    const ref=projectWorkspaces.renameProject(request);
    if(store.filePath&&path.resolve(store.filePath)===ref.canonicalProjectPath){
      store.adoptWorkspaceMetadata({id:ref.workspaceId,name:ref.displayName,...(ref.managed?{layoutVersion:1 as const}:{})});
    }
    return ref;
  });
  ipcMain.handle('vectrail:project-workspace-open', (_e,key:string)=>{
    const ref=projectWorkspaces.resolveProject(key);
    return openExplicitProject(ref.canonicalProjectPath);
  });
  ipcMain.handle('vectrail:project-workspace-reveal', async(_e,key:string)=>{
    const ref=projectWorkspaces.resolveProject(key);const error=await shell.openPath(ref.rootPath);
    if(error)throw new Error('Could not open the project folder. '+error);
  });
  ipcMain.handle('vectrail:get-recovery-info', () => store.getRecoveryInfo());
  ipcMain.handle('vectrail:restore-recovery', () => {
    assertNoWorkbench();
    store.restoreRecoverySnapshot();
    return store.snapshot();
  });
  ipcMain.handle('vectrail:discard-recovery', () => {
    store.clearRecoverySnapshot();
    return null;
  });
  ipcMain.handle('vectrail:relink-asset-dialog', async (_e, assetID: string) => {
    if (!mainWindow) return store.snapshot();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Locate Missing Media File',
      properties: ['openFile'],
      filters: [
        {
          name: 'Media Files',
          extensions: ['mp4', 'mov', 'mkv', 'webm', 'mxf', 'avi', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'png', 'jpg', 'jpeg', 'webp'],
        },
      ],
    });
    if (!res.canceled && res.filePaths[0]) {
      await store.relinkAsset(assetID, res.filePaths[0]);
    }
    return store.snapshot();
  });
  ipcMain.handle('vectrail:relink-asset', async (_e, assetID: string, nextPath: string) => {
    await store.relinkAsset(assetID, nextPath);
    return store.snapshot();
  });
  ipcMain.handle('vectrail:get-recents', () => getRecentProjects());
  ipcMain.handle('vectrail:get-recent-cards', () => projectWorkspaces.list(getRecentProjects()));
  ipcMain.handle('vectrail:clear-recents', () => clearRecentProjects());
  ipcMain.handle('vectrail:save-dialog', async (_e, saveAs = false) => {
    if (!mainWindow) return store.snapshot();
    if (!saveAs && store.filePath) {
      store.saveToFile();
      return store.snapshot();
    }
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Vectrail Project',
      defaultPath: `${store.title}.vectrail`,
      filters: [{ name: 'Vectrail Project', extensions: ['vectrail'] }],
    });
    if (!res.canceled && res.filePath) {
      store.saveToFile(res.filePath);
    }
    return store.snapshot();
  });
  ipcMain.handle('vectrail:new-project', () => {
    assertProjectIdle(true);
    store.newProject();
    return store.snapshot();
  });
  ipcMain.handle('vectrail:pick-cube', async () => {
    if (!mainWindow) return undefined;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose 3D LUT (.cube)',
      filters: [{ name: '3D LUT', extensions: ['cube'] }],
      properties: ['openFile'],
    });
    return res.canceled ? undefined : res.filePaths[0];
  });
  ipcMain.handle('vectrail:read-text', (_e, filePath: string) => {
    try {
      return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : undefined;
    } catch {
      return undefined;
    }
  });
  ipcMain.handle('vectrail:start-export', async (_e, settings: ExportSettings) => {
    if (!mainWindow) return;
    const ext = settings.format === 'audio' ? 'wav' : 'mp4';
    const size = computeExportRenderSize(store.project, settings.shape, settings.height);
    void size;
    let managedOutput:string|undefined;
    if(store.filePath){try{managedOutput=projectWorkspaces.inspectExplicitProject(store.filePath).folders?.output;}catch{/* existing user-chosen project path fallback */}}
    const defaultDir = settings.outputDir ?? managedOutput ?? (store.filePath ? path.dirname(store.filePath) : path.join(os.homedir(), 'Videos'));
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Video',
      defaultPath: path.join(defaultDir, `${settings.name || store.title}.${ext}`),
      filters: [{ name: settings.format === 'audio' ? 'WAV Audio' : 'MP4 Video', extensions: [ext] }],
    });
    if (res.canceled || !res.filePath) return;
    void store.exports.startExport(store.project, settings, res.filePath, store.transcripts, store.waveforms);
  });
  ipcMain.handle('vectrail:cancel-export', (_e, id: string) => {
    store.exports.cancel(id);
  });
  ipcMain.handle('vectrail:export-nle', async (_e, format: 'fcpxml' | 'jianying', name?: string) => {
    if (!mainWindow) return { canceled: true };
    const title = (name || store.title || 'Vectrail-Project').replace(/[\\/:*?"<>|]/g, '-').trim() || 'Vectrail-Project';
    const defaultDir = store.filePath ? path.dirname(store.filePath) : path.join(os.homedir(), 'Videos');
    if (format === 'fcpxml') {
      const res = await dialog.showSaveDialog(mainWindow, {
        title: 'Export FCPXML (DaVinci Resolve / Final Cut Pro / Premiere)',
        defaultPath: path.join(defaultDir, `${title}.fcpxml`),
        filters: [{ name: 'Final Cut Pro XML', extensions: ['fcpxml'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      fs.writeFileSync(res.filePath, buildFcpxml(store.project, title), 'utf8');
      return { canceled: false, path: res.filePath };
    }
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Folder for Jianying / CapCut Draft',
      defaultPath: defaultDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return { canceled: true };
    const out = exportJianyingDraft(store.project, title, path.join(res.filePaths[0], `${title}-draft`), store.transcripts);
    return { canceled: false, path: out.dir };
  });
  ipcMain.handle('vectrail:export-captions', async (_e, format: 'srt' | 'ass', name?: string) => {
    if (!mainWindow) return { canceled: true };
    const blocks = buildCaptionBlocks(store.project, store.transcripts);
    if (!blocks.length) throw new Error('No caption blocks found. Transcribe and enable captions first.');
    const title = (name || store.title || 'Vectrail-Captions').replace(/[\\/:*?"<>|]/g, '-').trim() || 'Vectrail-Captions';
    const defaultDir = store.filePath ? path.dirname(store.filePath) : path.join(os.homedir(), 'Videos');
    const ext = format === 'ass' ? 'ass' : 'srt';
    const res = await dialog.showSaveDialog(mainWindow, {
      title: `Export Captions (.${ext.toUpperCase()})`,
      defaultPath: path.join(defaultDir, `${title}.${ext}`),
      filters: [{ name: `${ext.toUpperCase()} Subtitles`, extensions: [ext] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    const content =
      ext === 'ass'
        ? buildAssCaptionsDocument(store.project, store.transcripts, {
            width: store.project.width,
            height: store.project.height,
          })
        : buildSrtCaptionsDocument(store.project, store.transcripts);
    fs.writeFileSync(res.filePath, content, 'utf8');
    return { canceled: false, path: res.filePath };
  });
  ipcMain.handle(
    'vectrail:find-highlights',
    async (event, assetID: string, options?: { minDuration?: number; maxDuration?: number; maxClips?: number; preferCloud?:boolean }) => {
      if (!pluginManager.isEnabled(highlightClipperPlugin.id)) {
        throw new Error('Highlight Clipper plugin is disabled.');
      }
      if(options?.preferCloud===true) {
        if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame) throw new Error('Cloud highlights require confirmation in the visible editor.');
        const cfg=getCloudAiConfig();const projectBefore=store.project;
        const provider=new URL(cfg.baseUrl).origin;
        const choice=await dialog.showMessageBox(mainWindow,{type:'question',buttons:['取消 / Cancel','发送转录文本并分析 / Analyze using cloud'],defaultId:0,cancelId:0,message:'Send the asset name and timestamped transcript to the configured cloud AI provider?',detail:`这会向 ${provider}（${cfg.model}）发送素材名称和带时间戳的转录文本，可能产生费用。不会发送视频或音频。`});
        const latest=getCloudAiConfig();
        if(store.project!==projectBefore||latest.baseUrl!==cfg.baseUrl||latest.model!==cfg.model)throw new Error('Project or provider changed; confirm the updated request again.');
        if(choice.response!==1) throw new Error('Cloud highlight request cancelled.');
        if(!pluginManager.isEnabled(highlightClipperPlugin.id)) throw new Error('Highlight Clipper plugin is disabled.');
      }
      return highlightClipperPlugin.extractHighlightsCloudFirst(assetID, options);
    }
  );
  ipcMain.handle('vectrail:highlight-transcribe-local', (_e, assetID:string)=>{
    if(!pluginManager.isEnabled(highlightClipperPlugin.id)) throw new Error('Highlight Clipper plugin is disabled.');
    return store.transcribeAsset(assetID,'auto',{localOnly:true});
  });
  ipcMain.handle('vectrail:highlight-transcribe-cloud', async(event,assetID:string)=>{
    if(!pluginManager.isEnabled(highlightClipperPlugin.id))throw new Error('Highlight Clipper plugin is disabled.');
    if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw new Error('Cloud transcription requires confirmation in the visible editor.');
    const cfg=getCloudAiConfig(); const projectBefore=store.project;
    const asr=resolveCloudAsrConfig(cfg);const provider=new URL(asr.baseUrl).origin;
    const choice=await dialog.showMessageBox(mainWindow,{type:'question',buttons:['取消 / Cancel','发送音频并转写 / Transcribe using cloud'],defaultId:0,cancelId:0,message:'Send selected asset audio to the cloud ASR provider?',detail:`这会向 ${provider}（${asr.model}）发送所选音频，可能产生费用。不执行自动本地模型下载。`});
    const now=resolveCloudAsrConfig(getCloudAiConfig());
    if(choice.response!==1)throw new Error('Cloud transcription cancelled.');
    if(store.project!==projectBefore||now.baseUrl!==asr.baseUrl||now.model!==asr.model)throw new Error('Project or provider changed; confirm again.');
    if(!pluginManager.isEnabled(highlightClipperPlugin.id))throw new Error('Highlight Clipper plugin is disabled.');
    return highlightClipperPlugin.transcribeCloud(assetID);
  });
  ipcMain.handle('vectrail:highlight-cancel-cloud', ()=>highlightClipperPlugin.cancelCloud());
  ipcMain.handle(
    'vectrail:detect-speech-cuts',
    async (
      _e,
      options?: { removeSilence?: boolean; removeFillers?: boolean; removeRetakes?: boolean; minGapSec?: number }
    ) => detectSpeechCutsCloudFirst(store.project, store.transcripts, { ...options, preferCloud: true })
  );
  ipcMain.handle('vectrail:voice-dubbing-status',()=>voiceDubbingPlugin.getStatus());
  ipcMain.handle('vectrail:voice-dubbing-cancel',()=>voiceDubbingPlugin.cancel());
  ipcMain.handle(
    'vectrail:generate-voiceover',
    async (
      _e,
      req: {
        text: string;
        provider?: 'openai' | 'elevenlabs';
        voice?: string;
        model?: string;
        speed?: number;
        start?: number;
        trackName?: string;
        duckMusic?: boolean;
      }
    ) => {
      if (!pluginManager.isEnabled(voiceDubbingPlugin.id)) {
        throw new Error('Voice Dubbing plugin is disabled.');
      }
      return voiceDubbingPlugin.generateVoiceover(req);
    }
  );
  ipcMain.handle(
    'vectrail:translate-captions',
    async (
      _e,
      req: { targetLanguage: string; bilingual?: boolean; alsoGenerateDubbing?: boolean; voice?: string;provider?:'openai'|'elevenlabs' }
    ) => {
      if (!pluginManager.isEnabled(voiceDubbingPlugin.id)) {
        throw new Error('Voice Dubbing plugin is disabled.');
      }
      return voiceDubbingPlugin.translateProjectCaptions(req);
    }
  );
  ipcMain.handle(
    'vectrail:insert-highlights',
    (
      _e,
      assetID: string,
      segments: Array<{ start: number; end: number; title?: string }>,
      options?: { fadeSec?: number; appendToEnd?: boolean; gapSec?: number }
    ) => {
      if (!pluginManager.isEnabled(highlightClipperPlugin.id)) {
        throw new Error('Highlight Clipper plugin is disabled.');
      }
      return highlightClipperPlugin.insertHighlightsToTimeline(assetID, segments, options);
    }
  );
  ipcMain.handle('vectrail:rembg-status', () => rembgPlugin.getStatus());
  ipcMain.handle('vectrail:rembg-install', () => {
    if (!pluginManager.isEnabled(rembgPlugin.id)) {
      throw new Error('AI Cutout (rembg) plugin is disabled.');
    }
    return rembgPlugin.installRuntime();
  });
  ipcMain.handle('vectrail:rembg-prepare-model', (_e, model:RembgModel) => {
    if (!pluginManager.isEnabled(rembgPlugin.id)) throw new Error('AI Cutout (rembg) plugin is disabled.');
    return rembgPlugin.prepareModel(model);
  });
  ipcMain.handle('vectrail:rembg-cancel', () => rembgPlugin.cancel());
  ipcMain.handle('vectrail:rembg-cutout', (_e, req: RembgCutoutRequest) => {
    if (!pluginManager.isEnabled(rembgPlugin.id)) {
      throw new Error('AI Cutout (rembg) plugin is disabled.');
    }
    return rembgPlugin.removeBackground(req);
  });
  ipcMain.handle('vectrail:mcp-status', () => getMcpStatus());
  ipcMain.handle('vectrail:mcp-enabled', (_e, enabled: boolean) => {
    mcpServer.setEnabled(enabled);
    return getMcpStatus();
  });
  ipcMain.handle(
    'vectrail:run-magic',
    (
      _e,
      prompt: string,
      backend: MagicBackend,
      selectedClipIds: string[],
      runId?: string,
      extra?: { model?: string; effort?: string }
    ) =>
      runMagicPrompt(prompt, backend, store, selectedClipIds, {
        runId,
        mcpServer,
        model: extra?.model,
        effort: extra?.effort,
        onProgress: (ev) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('vectrail:magic-progress', ev);
          }
        },
      })
  );
  ipcMain.handle('vectrail:cancel-magic', (_e, runId?: string) => cancelMagicRun(runId));
  ipcMain.handle('vectrail:commit-magic', (_e, nextProject: Project, prompt?: string, tab?: string) => {
    store.commitMagicProject(nextProject, prompt, tab);
    return store.snapshot();
  });
  ipcMain.handle('vectrail:get-magic-animated', () => getMagicAnimated());
  ipcMain.handle('vectrail:set-magic-animated', (_e, enabled: boolean) => setMagicAnimated(enabled));
  ipcMain.handle('vectrail:agent-discover-provider', (_e, provider: AgentProviderId, forceRefresh = false) =>
    agentManager.discoverProvider(provider, forceRefresh)
  );
  ipcMain.handle('vectrail:agent-discover-all', (_e, forceRefresh = false) =>
    agentManager.discoverAllProviders(forceRefresh)
  );
  ipcMain.handle('vectrail:agent-get-connector-state', () => ({
    enabled: agentConnectorPlugin.isEnabled(),
    pluginId: agentConnectorPlugin.id,
    providers: agentConnectorPlugin.runtimeMeta(),
  }));
  ipcMain.handle('vectrail:agent-get-model-catalog', () => agentConnectorPlugin.catalog());
  ipcMain.handle('vectrail:agent-test-model', (_e, provider: AgentProviderId, model?: string, effort?: string) =>
    agentConnectorPlugin.testModel(provider, model, effort)
  );
  ipcMain.handle('vectrail:agent-list-sessions', (_e, projectOnly = false) =>
    agentManager.listSessions(projectOnly)
  );
  ipcMain.handle('vectrail:agent-get-session', (_e, sessionId: string) =>
    agentManager.getSession(sessionId)
  );
  ipcMain.handle('vectrail:agent-create-session', (_e, provider: AgentProviderId, model?: string, effort?: string) =>
    agentManager.createSession(provider, model, effort)
  );
  ipcMain.handle('vectrail:agent-delete-session', (_e, sessionId: string) =>
    agentManager.deleteSession(sessionId)
  );
  ipcMain.handle('vectrail:agent-send-turn', (_e, input: AgentSendTurnInput) => {
    assertNoWorkbench();return agentManager.sendTurn(input);
  });
  // Safe entry point for a future homepage UI. Only the visible editor may
  // call; a single confirmation authorizes at most the selected two turns
  // and the explicitly selected workspace create/brief scope, no fallback.
  const registerWorkbench=(name:string,handler:(...args:any[])=>unknown)=>ipcMain.handle('vectrail:workbench-'+name,(event,...args)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw Error('Only editor may control Workbench');
    return handler(...args);
  });
  registerWorkbench('create-session',(model:string)=>getWorkbench().createHomeSession(model));
  registerWorkbench('list-sessions',()=>getWorkbench().listHomeSessions());
  registerWorkbench('get-session',(id:string)=>getWorkbench().getHomeSession(id));
  registerWorkbench('get-active',()=>getWorkbench().getActive());
  registerWorkbench('get-draft-preview',(taskId:string)=>getWorkbench().getDraftPreview(taskId));
  registerWorkbench('get-task',(id:string)=>getWorkbench().getTask(id));
  registerWorkbench('send',async(input:WorkbenchInput)=>{
    if(!input||typeof input.sessionId!=='string'||typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>8000||
      (input.selectedWorkspaceId!==undefined&&typeof input.selectedWorkspaceId!=='string')||
      typeof input.allowCreate!=='boolean'||typeof input.allowBrief!=='boolean'||typeof input.allowHandoff!=='boolean'||(input.allowReferenceImport!==undefined&&typeof input.allowReferenceImport!=='boolean'))throw Error('Invalid workbench request');
    if(input.allowReferenceImport&&(!input.selectedWorkspaceId||!extractUserSourceUrls(input.prompt).length))throw Error('Reference import requires selected project and the literal HTTPS URL.');
    if(specialistWorkbench?.isBusy())throw Error('Finish specialist workbench first');
    const wb=getWorkbench(),home=wb.getHomeSession(input.sessionId);
    if(!home||wb.isBusy())throw Error('Workbench is unavailable or busy.');
    const workspaceName=input.selectedWorkspaceId?projectWorkspaces.resolveProject(input.selectedWorkspaceId).displayName:input.allowCreate?'One new project in the default Vectrail workspace directory':'No selected project';
    const detail=['Model: '+home.binding.model,'Project: '+workspaceName,input.allowBrief?'Allow one new brief file.':'Do not write a brief.',input.allowHandoff?'Allow one follow-up project Agent turn on this same provider.':'Home turn only.',input.allowReferenceImport?'Reference URL may be imported only after an independent exact-network authorization.':'Reference import not enabled.','No model fallback.','Request: '+input.prompt.slice(0,500)].join('\n');
    const decided=await dialog.showMessageBox(mainWindow!,{type:'question',buttons:['Cancel','Continue'],defaultId:0,cancelId:0,title:'Run Workbench request',message:'Run the selected Agent? This may use model credits.',detail});
    if(decided.response!==1)return {ok:false,homeSessionId:home.id,summary:'User declined the workbench turn.',state:'cancelled'};
    return wb.run(input);
  });
  registerWorkbench('review',(taskId:string,decision:'commit'|'discard')=>{if(decision!=='commit'&&decision!=='discard')throw Error('Invalid review decision');return getWorkbench().review(taskId,decision);});
  registerWorkbench('stop',(sessionId:string)=>getWorkbench().stop(sessionId));
  // Separate opt-in specialist group; regular project Agent turns do not launch
  // these roles. Shares the same main process resource lease.
  const getSpecialists=()=>{
    if(specialistWorkbench)return specialistWorkbench;
    const idle=()=>workbenchHostIdle()&&!workbench?.isBusy();
    specialistWorkbench=new SpecialistWorkbench(store,projectWorkspaces,agentManager,{
      isIdle:idle,
      acquire:()=>{if(!idle())throw Error('Another edit is active');workbenchLease=true;return()=>{workbenchLease=false;};},
      approve:async(input,binding)=>{
        if(!mainWindow||mainWindow.isDestroyed()||!mainWindow.isVisible())return false;
        const target=projectWorkspaces.resolveProject(input.workspaceId);
        const choice=await dialog.showMessageBox(mainWindow,{type:'warning',title:'Run specialist group',message:'Authorize the selected role agents on this provider?',defaultId:0,cancelId:0,buttons:['Cancel','Run selected roles'],
          detail:['Project: '+target.displayName,'Provider: '+binding.providerId,'Model: '+binding.model,'Roles: '+input.roles.join(', '),
            'Approved clips: '+input.clipIds.length+'; approved assets: '+input.assetIds.length,
            input.userBrief?'User request (sent to selected roles; do not include secrets): '+input.userBrief.slice(0,280)+(input.userBrief.length>280?'…':''):'No additional user request.',
            'Maximum workers: '+input.maxParallel+'; total specialist attempts: '+input.maxTasks,
            'Each role sends only its own selected facts. Up to 12 model requests per worker; actual billing depends on provider.',
            'No fallback, no automatic retry; all edits require separate review.'].join('\n')});
        return choice.response===1;
      }
    },getCacheDir('SpecialistWorkbench'));
    specialistWorkbench.onEvent(event=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:specialist-event',event);});
    return specialistWorkbench;
  };
  const registerSpecialist=(name:string,handler:(...args:any[])=>unknown)=>ipcMain.handle('vectrail:specialist-'+name,(event,...args)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw Error('Only editor may control specialist group');
    return handler(...args);
  });
  registerSpecialist('start',(input:SpecialistRequest)=>getSpecialists().start(input));
  registerSpecialist('list',(workspaceId:string)=>getSpecialists().list(workspaceId));
  registerSpecialist('get-active',()=>getSpecialists().getActive());
  registerSpecialist('get-preview',(groupId:string)=>getSpecialists().getPreview(groupId));
  registerSpecialist('stop',(groupId:string)=>getSpecialists().stop(groupId));
  registerSpecialist('review',async(groupId:string,planId:string,revision:string,decision:'commit'|'discard')=>{
    if(decision!=='commit'&&decision!=='discard')throw Error('Invalid review decision');
    const sw=getSpecialists(), active=sw.getActive();
    if(!active||active.groupId!==groupId||active.plan?.planId!==planId||active.revision!==revision||active.status!=='review')throw Error('No matching specialist draft');
    if(decision==='commit'){
      const result=await dialog.showMessageBox(mainWindow!,{type:'question',title:'Commit specialist draft',message:'Apply and save reviewed specialist edits?',detail:'Operations: '+active.plan.operations.length+'; Project: '+projectWorkspaces.resolveProject(active.workspaceId).displayName,buttons:['Cancel','Apply and save'],defaultId:0,cancelId:0});
      if(result.response!==1)return active;
    }
    return sw.review(groupId,planId,revision,decision);
  });

  ipcMain.handle('vectrail:agent-cancel-run', (_e, sessionId?: string) =>
    agentManager.cancelActiveRun(sessionId)
  );
  ipcMain.handle(
    'vectrail:agent-resolve-approval',
    (_e, sessionId: string, requestId: string, decision: AgentApprovalDecision) =>
      agentManager.resolveApproval(sessionId, requestId, decision)
  );
  ipcMain.handle('vectrail:agent-commit-draft', (_e, sessionId: string) => {assertNoWorkbench();return {...agentManager.commitDraft(sessionId),snapshot:store.snapshot()};});
  ipcMain.handle('vectrail:agent-discard-draft', (_e, sessionId: string) => {assertNoWorkbench();return {...agentManager.discardDraft(sessionId),snapshot:store.snapshot()};});
  ipcMain.handle('vectrail:auto-edit', async () => {
    assertNoWorkbench();
    await callMCPTool('auto_edit', {}, store, 'Vectrail');
  });
  ipcMain.handle('vectrail:transcribe-asset', async (_e, assetID: string, language?: string) => {
    return store.transcribeAsset(assetID, language);
  });
  ipcMain.handle('vectrail:whisper-status', async (): Promise<WhisperStatus> => {
    return getWhisperStatus();
  });
  ipcMain.handle('vectrail:download-whisper', async (_e, size: 'tiny' | 'base' = 'tiny') => {
    return downloadWhisperModel(size);
  });
  ipcMain.handle('vectrail:ffmpeg-status', async (): Promise<FfmpegStatus> => {
    return getFfmpegStatus();
  });
  ipcMain.handle('vectrail:install-ffmpeg', async () => {
    return installFfmpegWithWinget();
  });
  ipcMain.handle('vectrail:deps-doctor', () => dependencyManager.runDoctor());
  ipcMain.handle('vectrail:deps-probe-speed', () => dependencyManager.probeSourcesSpeed());
  ipcMain.handle('vectrail:deps-install', (_e, sourceId: DependencySourceId) =>
    dependencyManager.installFromSource(sourceId, (ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('vectrail:deps-progress', ev);
      }
    })
  );
  ipcMain.handle('vectrail:deps-cancel', () => dependencyManager.cancelInstall());
  ipcMain.handle('vectrail:deps-use-system', () => dependencyManager.useSystemFfmpeg());
  ipcMain.handle('vectrail:deps-import-offline', async (_e, localPath?: string) => {
    let chosen = localPath;
    if (!chosen) {
      if (!mainWindow) return null;
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Import FFmpeg Archive (.zip) or Folder',
        properties: ['openFile'],
        filters: [
          { name: 'FFmpeg ZIP Archive', extensions: ['zip'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      if (res.canceled || !res.filePaths[0]) return null;
      chosen = res.filePaths[0];
    }
    return dependencyManager.importOfflineFfmpeg(chosen, (ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('vectrail:deps-progress', ev);
      }
    });
  });
  ipcMain.handle('vectrail:deps-import-offline-dir', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Folder Containing ffmpeg & ffprobe',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return dependencyManager.importOfflineFfmpeg(res.filePaths[0], (ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('vectrail:deps-progress', ev);
      }
    });
  });
  ipcMain.handle('vectrail:get-shortcuts', () => loadSavedShortcuts());
  ipcMain.handle('vectrail:save-shortcuts', (_e, map: Record<string, string>) => {
    saveShortcutsConfig(map);
    return loadSavedShortcuts();
  });
  setProviderSecretStorage({
    available: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
    encrypt: value => safeStorage.encryptString(value).toString('base64'),
    decrypt: value => safeStorage.decryptString(Buffer.from(value, 'base64')),
  });
  const redactCloud = (cfg: CloudAiConfig) => ({
    ...cfg, apiKeyConfigured: Boolean(cfg.apiKey), asrApiKeyConfigured: Boolean(cfg.asrApiKey),
    apiKey: '', asrApiKey: '',
  });
  ipcMain.handle('vectrail:get-cloud-ai', () => redactCloud(getCloudAiConfig()));
  ipcMain.handle('vectrail:provider-list', () => listProviders());
  ipcMain.handle('vectrail:provider-models', (e,draft:ProviderDraft,requestId:string) => {
    if(!mainWindow||e.sender!==mainWindow.webContents||e.senderFrame!==mainWindow.webContents.mainFrame) throw Error('Only the editor can request model catalogs.');
    return listProviderModels(draft,requestId);
  });
  ipcMain.handle('vectrail:provider-models-cancel', (e,requestId:string) => {
    if(!mainWindow||e.sender!==mainWindow.webContents||e.senderFrame!==mainWindow.webContents.mainFrame) throw Error('Only the editor can cancel model catalogs.');
    return cancelProviderModels(requestId);
  });
  ipcMain.handle('vectrail:provider-save', (_e, draft: ProviderDraft) => saveProvider(draft));
  ipcMain.handle('vectrail:provider-delete', (_e, id: string) => deleteProvider(id));
  ipcMain.handle('vectrail:provider-select', (_e, id: string, model: string) => selectProvider(id, model));
  ipcMain.handle('vectrail:provider-test', async (_e, id: string, model: string) => {
    const binding = bindNativeProvider(providerModelOptionId(id, model));
    const lease = acquireNativeProvider(binding);
    try {
      const result = await testCloudAiConnection(lease.config);
      markProviderVerification(binding, result.ok);
      // Model/server-controlled errors can contain private request material.
      return { ok: result.ok, message: result.ok ? 'Native function calling verified.' : 'Connection or function-calling test failed.' };
    } finally { lease.release(); }
  });
  ipcMain.handle('vectrail:save-cloud-ai', (_e, cfg: Partial<CloudAiConfig>) => redactCloud(saveCloudAiConfig({ asrProvider: cfg.asrProvider, asrModel: cfg.asrModel, asrBaseUrl: cfg.asrBaseUrl, asrApiKey: cfg.asrApiKey })));
  ipcMain.handle('vectrail:test-cloud-ai', () => { throw new Error('Use the explicit Native Agent provider connection test.'); });
  ipcMain.handle('vectrail:get-auto-save', () => getAutoSaveEnabled());
  ipcMain.handle('vectrail:set-auto-save', (_e, enabled: boolean) => setAutoSaveEnabled(enabled));
  ipcMain.handle('vectrail:check-updates', () => checkForAppUpdates(app.getVersion()));
  ipcMain.handle('vectrail:open-external', (_e, url: string) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
  });
  ipcMain.handle('vectrail:list-plugins', () => pluginManager.list());
  ipcMain.handle('vectrail:set-plugin-enabled', (_e, pluginId: string, enabled: boolean) =>
    pluginManager.setEnabled(pluginId, enabled)
  );
  // Device reads / LAN listening require the visible editor's explicit UI invocation.
  const registerIos = (name:string,handler:(...args:any[])=>unknown)=>ipcMain.handle('vectrail:ios-'+name,(event,...args)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw new Error('Only the editor may control device import');
    return handler(...args);
  });
  registerIos('open',()=>iosImport.openDialog());
  registerIos('close',()=>iosImport.closeDialog());
  registerIos('state',()=>iosImport.snapshot());
  registerIos('scan-usb',()=>iosImport.scanUsb());
  registerIos('list-media',(deviceId:string)=>iosImport.listUsbMedia(deviceId));
  registerIos('copy',(deviceId:string,ids:string[])=>iosImport.copyUsb(deviceId,ids));
  registerIos('cancel-usb',()=>iosImport.cancelUsb());
  registerIos('start-wifi',(host:string)=>iosImport.startWifi(host));
  registerIos('approve',(sessionId:string)=>iosImport.confirmWifi(sessionId,true));
  registerIos('reject',(sessionId:string)=>iosImport.confirmWifi(sessionId,false));
  registerIos('stop-wifi',()=>iosImport.stopWifi());
  registerIos('import',(ids:string[])=>iosImport.importSelected(ids));
  registerIos('start-nekodrop',(inboxDir?:string)=>iosImport.startNekodrop(inboxDir));
  registerIos('scan-nekodrop',()=>iosImport.scanNekodrop());
  registerIos('stop-nekodrop',()=>iosImport.stopNekodrop());
  registerIos('pick-nekodrop-dir',async()=>{
    if(!mainWindow)return iosImport.snapshot();
    const res=await dialog.showOpenDialog(mainWindow,{title:'Select NekoDrop 3.8.6 Output Folder',properties:['openDirectory','createDirectory'],defaultPath:iosImport.snapshot().nekodrop?.inboxDir});
    if(!res.canceled&&res.filePaths[0])return iosImport.startNekodrop(res.filePaths[0]);
    return iosImport.snapshot();
  });
  ipcMain.handle('vectrail:dji-get-state', () => djiPlugin.snapshot());
  ipcMain.handle('vectrail:dji-refresh-env', () => djiPlugin.refreshEnvironment());
  ipcMain.handle('vectrail:dji-install-bleak', () => djiPlugin.installBleakDependency());
  ipcMain.handle('vectrail:dji-scan', (_e, includeSimulated = false) => djiPlugin.scanCameras(includeSimulated));
  ipcMain.handle('vectrail:dji-connect', (_e, cameraId: string) => djiPlugin.connectCamera(cameraId));
  ipcMain.handle('vectrail:dji-connect-wifi', (_e, port = 9004, cameraIp = '192.168.2.1') =>
    djiPlugin.connectDirectWifi(port, cameraIp)
  );
  ipcMain.handle('vectrail:dji-refresh-media', () => djiPlugin.refreshMedia());
  ipcMain.handle('vectrail:dji-disconnect', () => djiPlugin.disconnectCamera());
  ipcMain.handle('vectrail:dji-enqueue-downloads', (_e, mediaIds: string[]) => djiPlugin.enqueueDownloads(mediaIds));
  ipcMain.handle('vectrail:dji-cancel-download', (_e, taskId: string) => djiPlugin.cancelDownload(taskId));
  ipcMain.handle('vectrail:dji-retry-download', (_e, taskId: string) => djiPlugin.retryDownload(taskId));
  ipcMain.handle('vectrail:dji-clear-downloads', () => djiPlugin.clearFinishedDownloads());
  ipcMain.handle('vectrail:dji-update-settings', (_e, patch: Partial<DjiPluginSettings>) =>
    djiPlugin.updateSettings(patch)
  );
  ipcMain.handle('vectrail:dji-pick-download-dir', async () => {
    if (!mainWindow) return djiPlugin.snapshot();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose DJI Download Directory',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: djiPlugin.snapshot().settings.downloadDir,
    });
    if (!res.canceled && res.filePaths[0]) {
      return djiPlugin.updateSettings({ downloadDir: res.filePaths[0] });
    }
    return djiPlugin.snapshot();
  });
  ipcMain.handle('vectrail:dji-list-usb', () => djiPlugin.listUsbVolumes());
  ipcMain.handle('vectrail:dji-import-usb', (_e, fileIds: string[]) => djiPlugin.importUsbFiles(fileIds));
  ipcMain.handle('vectrail:dji-cancel-usb', (_e, taskId: string) => djiPlugin.cancelUsbImport(taskId));
  ipcMain.handle('vectrail:dji-clear-usb', () => djiPlugin.clearFinishedUsbImports());
  ipcMain.handle('vectrail:media-import-health', () => mediaImportPlugin.healthCheck());
  ipcMain.handle('vectrail:media-import-resolve', (_e, input: string) => mediaImportPlugin.resolveLink(input));
  ipcMain.handle('vectrail:media-import-resolved', (_e, media: VideoImportMedia, formatId: string) =>
    mediaImportPlugin.importResolved(media, formatId)
  );
  ipcMain.handle('vectrail:media-import-links', (_e, input: string, formatId?: string) =>
    mediaImportPlugin.importLinks(input, formatId)
  );
  ipcMain.handle('vectrail:media-import-tasks', () => mediaImportPlugin.listTasks());
  ipcMain.handle('vectrail:media-import-cancel', (_e, taskId: string) => {
    mediaImportPlugin.cancelTask(taskId);
    return mediaImportPlugin.listTasks();
  });
  ipcMain.handle('vectrail:media-import-retry', (_e, taskId: string) => mediaImportPlugin.retryTask(taskId));
  ipcMain.handle('vectrail:media-import-clear', () => {
    mediaImportPlugin.clearFinishedTasks();
    return mediaImportPlugin.listTasks();
  });
  ipcMain.handle('vectrail:media-import-settings-get', () => mediaImportPlugin.getSettings());
  ipcMain.handle('vectrail:media-import-settings-save', (_e, patch: Partial<MediaImportPluginSettings>) =>
    mediaImportPlugin.saveSettings(patch)
  );
  ipcMain.handle('vectrail:media-import-logs', () => mediaImportPlugin.getLogs());
  ipcMain.handle('vectrail:media-import-logs-clear', () => mediaImportPlugin.clearLogs());
  ipcMain.handle('vectrail:media-import-install-dtk', () => mediaImportPlugin.installDtkDependencies());
  ipcMain.handle('vectrail:media-import-update-ytdlp', () => mediaImportPlugin.updateYtDlp());
  ipcMain.handle('vectrail:media-import-pick-cookies', async () => {
    if (!mainWindow) return mediaImportPlugin.getSettings();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select cookies.txt (Netscape format)',
      properties: ['openFile'],
      filters: [
        { name: 'Cookies Text', extensions: ['txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return mediaImportPlugin.getSettings();
    return mediaImportPlugin.saveSettings({ cookiesFilePath: res.filePaths[0] });
  });
  ipcMain.handle('vectrail:media-import-pick-dir', async () => {
    if (!mainWindow) return mediaImportPlugin.getSettings();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Media Import Download Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return mediaImportPlugin.getSettings();
    return mediaImportPlugin.saveSettings({ downloadDir: res.filePaths[0] });
  });
  ipcMain.handle('vectrail:list-user-templates', () => listUserTemplates());
  ipcMain.handle('vectrail:save-user-template', (_e, raw: unknown) => saveUserTemplate(raw));
  ipcMain.handle('vectrail:delete-user-template', (_e, id: string) => deleteUserTemplate(id));
  ipcMain.handle('vectrail:export-user-templates-dialog', async () => {
    if (!mainWindow) return { canceled: true };
    const templates = listUserTemplates();
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Vectrail Templates',
      defaultPath: path.join(os.homedir(), 'Documents', 'vectrail-templates.json'),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    fs.writeFileSync(
      res.filePath,
      JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), templates }, null, 2),
      'utf8'
    );
    return { canceled: false, filePath: res.filePath };
  });
  ipcMain.handle('vectrail:import-user-templates-dialog', async () => {
    if (!mainWindow) return { canceled: true, importedCount: 0, templates: listUserTemplates() };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Vectrail Templates',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePaths[0]) {
      return { canceled: true, importedCount: 0, templates: listUserTemplates() };
    }
    const parsed = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')) as unknown;
    const out = importUserTemplates(parsed);
    return { canceled: false, ...out };
  });
  ipcMain.handle('vectrail:apply-reference-tutorial-full', (_e, options: ReferenceTutorialFullInput) => applyReferenceTutorialFull(store, options));
  ipcMain.handle('vectrail:apply-reference-tool', (_e, options: ReferenceToolInput) => applyReferenceTool(store, options));
  ipcMain.handle('vectrail:preview-reference-sound', (_e, sound: ReferenceSound) => previewReferenceSound(sound));
  ipcMain.handle('vectrail:apply-zhou-reference', (_e, options: ZhouReferenceOptions) => applyZhouReference(store, options));
  ipcMain.handle('vectrail:preview-zhou-backdrop', (_e, options: ZhouReferenceOptions) => {
    const { width, height } = store.project;
    const k = Math.min(1, 480 / Math.max(width, height));
    return previewZhouBackdrop(Math.max(2, Math.round(width * k)), Math.max(2, Math.round(height * k)), options).toString('base64');
  });
  ipcMain.handle('vectrail:apply-reference-pointer', (_e, options: ReferencePointerOptions) => applyReferencePointer(store, options));
  ipcMain.handle('vectrail:apply-reference-title', (_e, options: ReferenceTitleOptions) => applyReferenceTitle(store, options));
  ipcMain.handle('vectrail:preview-reference-grid', (_e, grid: ReferenceGrid, time?: number) => {
    const { width, height } = store.project;
    const k = Math.min(1, 480 / Math.max(width, height));
    return referenceGridPng(Math.max(2, Math.round(width * k)), Math.max(2, Math.round(height * k)), grid, Number.isFinite(time) ? time : 0).toString('base64');
  });
  ipcMain.handle('vectrail:place-reference-grid', (_e, grid: ReferenceGrid, duration: number, name: string, updateClipId?: string) =>
    placeReferenceGrid(store, grid, duration, typeof name === 'string' ? name : 'Grid',
      typeof updateClipId === 'string' ? updateClipId : undefined));
  ipcMain.handle('vectrail:preview-open-design-motion', (_e, settings: OpenDesignClipSettings) => previewOpenDesignMotion(store, settings));
  ipcMain.handle('vectrail:open-design-preview-document', (_e, settings: OpenDesignClipSettings) => openDesignPreviewDocument(store, settings));
  ipcMain.handle('vectrail:apply-editing-resource', async (_e, args: Record<string, unknown>, zh?:boolean) => {
    const result=await applyEditingResource(store,args,zh===true);
    return {snapshot:store.snapshot(),clipId:result.clip_id};
  });
  ipcMain.handle('vectrail:render-open-design-motion', (_e, settings: OpenDesignClipSettings, options?: { start?: number; replaceClipId?: string }) => placeOpenDesignMotion(store, settings, options));
  ipcMain.handle('vectrail:preview-code-motion', async (_e, spec: CodeMotionSpec) => {
    const p = store.project;
    return previewCodeMotionFrames({
      ...spec,
      width: spec.width ?? p.width,
      height: spec.height ?? p.height,
      fps: spec.fps ?? p.fps,
    });
  });
  ipcMain.handle(
    'vectrail:render-code-motion',
    async (_e, spec: CodeMotionSpec, options?: { start?: number; trackIndex?: number }) => {
      const p = store.project;
      const normalizedSpec: CodeMotionSpec = {
        ...spec,
        width: spec.width ?? p.width,
        height: spec.height ?? p.height,
        fps: spec.fps ?? p.fps,
      };
      const rendered = await renderCodeMotionVideo(normalizedSpec);
      const imported = await store.importFiles([rendered.filePath]);
      const asset = imported[0] ?? store.project.assets.find((a) => a.path === rendered.filePath);
      if (!asset) throw new Error('Failed to import rendered code motion asset.');
      const start = snapFrame(Math.max(0, options?.start ?? store.playhead), p.fps);
      let clipId = '';
      store.mutate(
        (draft) => {
          while (draft.videoTracks.length < 2) addTrack(draft, 'video');
          const idx = options?.trackIndex ?? (draft.clips.some((c) => c.kind !== 'audio') ? 1 : 0);
          const vTrack = draft.videoTracks[Math.max(0, Math.min(draft.videoTracks.length - 1, idx))];
          const aTrackId = draft.audioTracks[0]?.id ?? addTrack(draft, 'audio').id;
          const made = makeClipsForAsset(draft, asset, start, vTrack.id, aTrackId, 0, rendered.duration);
          const vOnly = made.filter((c) => c.kind !== 'audio');
          for (const c of vOnly) {
            delete c.linkID;
            clipId = c.id;
            draft.clips.push(c);
          }
          resolveOverlaps(draft, new Set(vOnly.map((c) => c.id)));
        },
        true,
        { role: 'Motion', actor: 'Template Studio', label: `Code Motion: ${spec.title || spec.template}`, toolName: 'render_code_motion' }
      );
      return { snapshot: store.snapshot(), rendered, assetId: asset.id, clipId };
    }
  );
  ipcMain.on('vectrail:win-minimize', () => mainWindow?.minimize());
  ipcMain.on('vectrail:win-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('vectrail:win-close', () => mainWindow?.close());
}
