import {sameExternalBinding,type ExternalWorkbenchRuntime} from './magic/externalWorkbenchRuntime';
import {DesktopExternalOnboardingHost} from './magic/desktopExternalOnboardingHost';
import {ExternalOnboardingManager} from './magic/externalAgentOnboardingManager';
import {registerExternalAgentSetupIpc} from './ipc/externalAgentSetupIpc';
import {AGENT_RUNTIMES} from '../shared/agentRuntimes';
import { scanLocalAgentSetup } from './magic/agentSetupScan';
import {Readable} from 'node:stream';
import {authorizeProjectFile,RemotePreviewGrant} from './projectMediaAccess';
import {editorDocumentUrl,assertTrustedEditorSender,matchesEditorDocument} from './editorSecurity';
import { FullPiRuntimeManager,fullPiRuntimeReleasePolicy,setOfficialLocalPiRuntimeManager } from './magic/fullPiRuntimeManager';
import { registerFullPiRuntimeIpc } from './ipc/fullPiRuntimeIpc';
import { locateNodeBootstrap } from './magic/nodeBootstrap';
import { getFullPiRuntimeSelection,setFullPiSdkEnabled } from './settings';
import {MediaCapabilitySettings,type MediaCapabilityDraft} from './media/capabilitySettings';
import {createDraftMediaHost} from './media/draftMediaHost';
import {DurableMediaLedger} from './media/ledger';
import {PublicSearchSettings} from './magic/publicSearchSettings';
import {createPublicWebCapability,createCurrentMessagePublicWebApprover,type WebReadScope} from './magic/publicWeb';
import {ComposerInbox,composerScopeKey} from './magic/composerInbox';
import type {ComposerScopeKind,ComposerStageInput} from '../shared/composerAttachments';
import {registerDataManagementHost} from './backup/dataManagementHost';
import {ProfilePointerStore,ProfileActivationService} from './storage/profileActivation';
import {registerProfileActivationIpc} from './storage/profileActivationIpc';
import { WorkMemoryRuntime } from './magic/workMemoryRuntime';
import type {WorkMemoryScope} from '../shared/workMemory';
import {WorkbenchPermissionGate,type WorkbenchRequest} from './magic/supervisor/permissionGate';
import {openProfileWriter,runGuardedIpc} from './storage/profileWriterAdmission';
import { classifyCloseReadiness, waitForCloseReadiness, finishCleanDesktopQuit, hasNativeCloseDialog } from './storage/closeReadiness';
import { readUiPreferences,patchUiPreferences } from './storage/uiPreferencesStore';
import { SpecialistWorkbench,type SpecialistRequest } from './magic/specialists/workbench';
import { listProviderModels, cancelProviderModels } from './providerCatalog';
import { listProviders, saveProvider, deleteProvider, selectProvider, acquireNativeProvider, setProviderSecretStorage, unlockNativeProvider } from './providerProfiles';
import { type ProviderDraft } from '../shared/providerProfiles';
import {DetachedSavedProjectViews} from './magic/supervisor/detachedProjectView';
import {DETACHED_MEDIA_PREFIX,type DetachedProjectViewRequest} from '../shared/detachedProjectView';
import { ProjectWorkspaceService } from './projectWorkspace';
import { ProjectCoverCache } from './engine/projectCoverCache';
import {answerSavedWorkspaceQuery} from './magic/supervisor/savedWorkspaceQuery';
import { SupervisorWorkbench, extractUserSourceUrls } from './magic/supervisor/workbench';
import {resolveWorkspaceRenameTarget} from './magic/supervisor/workspaceInventory';
import {connectTaskActivity} from './magic/supervisor/taskActivityBridge';
import { SupervisorImportCapabilityHandler, mediaImportLinkFactory, type ImportApprovalCard } from './magic/supervisor/importCapabilityHandler';
import { registerWorkspacePluginReader } from './mcp/workspaceCapabilityTools';
import type { ProjectCreateRequest, ProjectRenameRequest } from '../shared/projectWorkspace';
import { app, BrowserWindow, dialog, ipcMain, protocol, shell, safeStorage, nativeImage } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CloudAiConfig, ExportSettings, Project, ReplayRequest } from '../shared/types';
import type { EditorUiCommand, EditorUiState } from '../shared/types';
import type {
  AgentApprovalDecision,
  AgentProviderId,
  AgentSendTurnInput,
  AgentSession,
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
import { FfmpegStatus, probeMediaAsset, getFfmpegStatus, installFfmpegWithWinget, getCacheDir,getDurableDataDir,FFMPEG_BIN,FFPROBE_BIN,activeDataProfile,resolveVectrailAppDataRoot,resolveAppDataRoot } from './engine/ffmpeg';
import { DependencyManager,listSourceCandidates } from './engine/dependencyManager';
import {HomeEnvironmentAction} from './magic/supervisor/homeEnvironmentAction';
import type {HomeEnvironmentMessage} from '../shared/homeEnvironmentActions';
import {findOnPath} from './magic/agentConnect';
import { buildFcpxml, exportJianyingDraft } from './engine/nleExport';
import { buildAssCaptionsDocument, buildCaptionBlocks, buildSrtCaptionsDocument } from '../shared/captions';
import { MCP_DEFAULT_PORT, MCPServer } from './mcp/server';
import { runStdioMcpBridge } from './mcp/bridge';
import {
  callMCPTool,
  hasPendingMcpDataWrites,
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
  // Explicitly bind the read-only bridge to the one selected profile Runtime.
  // The bridge itself never follows profile pointers or falls back to a port.
  runStdioMcpBridge(undefined,path.join(resolveAppDataRoot(),'Runtime'));
} else {
  const dataWriteLease=(()=>{try{return openProfileWriter('desktop');}catch(e){const reason=e instanceof Error?e.message:String(e);dialog.showErrorBox('Vectrail 数据保护 / Data protected',reason+'\n\n若另一个备份或资料切换正在运行，请先等待完成。若系统曾异常退出，请先核实所有 Vectrail、CLI 及后台写入进程均停止，保留原资料及写锁记录，再进行人工诊断恢复。软件不会自动删除任何锁、工程或资料。');app.exit(1);throw e;}})();
  const editorFile=path.resolve(__dirname, '../../dist/index.html');
  const expectedEditor=editorDocumentUrl(editorFile,app.isPackaged,process.env.VITE_DEV_SERVER_URL);
  const assertEditor=(event:Electron.IpcMainInvokeEvent|Electron.IpcMainEvent)=>assertTrustedEditorSender(event,mainWindow,expectedEditor);
  let closeWaiting=false;
  const nativeCloseDialogs=()=>hasNativeCloseDialog(process.platform,app.commandLine.hasSwitch('headless'),process.env);
  // Every existing renderer command is covered, including future channels by default.
  const registerDataIpc:typeof ipcMain.handle=(channel,handler)=>ipcMain.handle(channel,(event,...args)=>{
    assertEditor(event);
    // The one waitable status IPC still takes the same real admission lease.
    const waitable=channel==='vectrail:ffmpeg-status'||channel==='vectrail:project-cover';
    if(waitable&&closeWaiting&&!nativeCloseDialogs())throw Error('Closing is waiting for existing startup checks; no new probe started.');
    return waitable?dataWriteLease.runCloseWaitableProbe(()=>handler(event,...args)):runGuardedIpc(dataWriteLease,channel,()=>handler(event,...args));
  });
  const registerDataEvent=(channel:string,handler:(event:Electron.IpcMainEvent,...args:any[])=>void)=>ipcMain.on(channel,(event,...args)=>{
    try{assertEditor(event);runGuardedIpc(dataWriteLease,channel,()=>handler(event,...args));}
    catch(e){event.returnValue={ok:false,message:e instanceof Error?e.message:String(e)};}
  });
  let pluginInitializationComplete=false;
  const isolatedCache = process.env.VECTRAIL_CACHE_DIR ?? process.env.EDITROOM_CACHE_DIR;
  // Writer registration above pins active profile before any mutable service.
  const selectedDataProfile=activeDataProfile();
  if (selectedDataProfile.mode!=='default') {
    const userDataDir = path.join(selectedDataProfile.dataRoot, 'ElectronUserData');
    fs.mkdirSync(userDataDir, { recursive: true });
    app.setPath('userData', userDataDir);
  }
  if (process.env.VECTRAIL_DISABLE_A11Y !== '1') {
    app.commandLine.appendSwitch('force-renderer-accessibility');
  }
  const cdpPort = process.env.VECTRAIL_CDP_PORT?.trim();
  if (cdpPort && /^\d+$/.test(cdpPort)) {
    app.commandLine.appendSwitch('remote-debugging-port', cdpPort);
  }
  protocol.registerSchemesAsPrivileged([
    {scheme:'vectrail-motion',privileges:{standard:true,secure:true,supportFetchAPI:true}},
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
  mcpServer.setDataWriteAdmission(()=>dataWriteLease.enter());
  const dependencyManager = new DependencyManager();
  const agentConnectorPlugin = new AgentConnectorPlugin();
  const agentManager = new AgentSessionManager(store, mcpServer, agentConnectorPlugin);
  const publicAgentSession=(session:AgentSession)=>{let readOnly=true;try{readOnly=!sameExternalBinding(agentManager.getExternalRuntime()?.activeBinding(),agentManager.getExternalBinding(session.id));}catch{} return {...session,readOnly};};
  agentConnectorPlugin.setOnDisabled(()=>agentManager.cancelExternalRun());
  const projectWorkspaces = new ProjectWorkspaceService(path.join(app.getPath('documents'), 'Vectrail Projects'));
  const detachedViews=new DetachedSavedProjectViews(projectWorkspaces,(homeId,workspaceId)=>{
    const wb=getWorkbench(),home=wb.getHomeSession(homeId);
    if(!home||wb.listHomeSessions()[0]?.id!==homeId)return;
    return {linked:!!home.workspaceSessions[workspaceId]};
  });
  const projectCovers=new ProjectCoverCache(resolveAppDataRoot());
  let attachmentPending=false;
  const composerInbox=new ComposerInbox(path.join(resolveAppDataRoot(),'ComposerInbox'));
  const attachmentScope=(kind:ComposerScopeKind)=>{
    if(kind==='home')return composerScopeKey('home:supervisor');
    if(kind!=='project')throw Error('Unknown attachment scope');
    if(!store.filePath)return null;
    const ref=projectWorkspaces.inspectExplicitProject(store.filePath);
    return composerScopeKey('project:'+ref.workspaceId);
  };
  const requireAttachmentScope=(kind:ComposerScopeKind,key:string)=>{
    if(attachmentScope(kind)!==key)throw Error('Attachment scope changed. Choose files in the current conversation/project.');
    return key;
  };
  const workMemory=new WorkMemoryRuntime(store,projectWorkspaces);
  agentManager.setWorkMemory(workMemory);
  store.onProjectPersisted(()=>{try{workMemory.reconcileSaved();if(workbench&&store.filePath)workbench.publishSavedNotices(projectWorkspaces.resolveProject(store.filePath).workspaceId);}catch{console.warn('Saved project retained; working memory receipt could not be recorded.');}});
  workMemory.onChange(scope=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:work-memory-event',scope);});

  // One main-owned workbench instance. Lazily opened by explicit editor IPC,
  // never starts a background worker or reads history at process startup.
  let workbench:SupervisorWorkbench|undefined;
  let taskActivity:ReturnType<typeof connectTaskActivity>|undefined;
  let workbenchPermissions:WorkbenchPermissionGate|undefined;
  let workbenchLease=false;
  let specialistWorkbench:SpecialistWorkbench|undefined;
  const assertNoWorkbench=()=>{if(attachmentPending||workbenchLease||workbench?.isBusy()||specialistWorkbench?.isBusy()||workbenchPermissions?.isPending()||dataWriteLease.busy||dataWriteLease.writesSealed)throw Error('Finish or stop the Workbench task before changing this project.');};
  const publicSearch=new PublicSearchSettings({available:()=>safeStorage.isEncryptionAvailable()&&(process.platform!=='linux'||safeStorage.getSelectedStorageBackend()!=='basic_text'),encrypt:key=>safeStorage.encryptString(key).toString('base64'),decrypt:blob=>safeStorage.decryptString(Buffer.from(blob,'base64'))});
  const makePublicWeb=(scope:Omit<WebReadScope,'approve'|'getSearchProvider'>,trustedCurrentUserPrompt:string)=>createPublicWebCapability({...scope,getSearchProvider:()=>publicSearch.provider(),getSearchProviderRef:()=>publicSearch.providerRef(),approve:createCurrentMessagePublicWebApprover(scope,trustedCurrentUserPrompt,async request=>{if(!mainWindow||mainWindow.isDestroyed()||!mainWindow.isVisible())return false;const r=await dialog.showMessageBox(mainWindow,{type:'question',title:'公开网页访问 / Public web access',message:request.action==='search'?'允许公开搜索？':'允许读取此公开网页？',detail:['Recipient: '+request.recipient,'Target: '+request.target,'Public read only; no private token, file upload, login or media import.',request.mayIncurCost?'The search provider may charge.':'Same-origin redirects only.'].join('\n'),buttons:['取消','允许一次'],cancelId:0,defaultId:0});return r.response===1;})});
  agentManager.setPublicWebFactory(makePublicWeb);
  const mediaSettings=new MediaCapabilitySettings();
  agentManager.setMediaFactory((session,draft,signal,isCurrent)=>{
    if(!store.filePath||store.isDirty||!session.nativeBinding)return;
    const ref=projectWorkspaces.resolveProject(store.filePath);if(!ref.managed||ref.canonicalProjectPath!==session.projectKey||draft.project.workspace?.id!==ref.workspaceId)return;
    const ledger=new DurableMediaLedger(path.join(getDurableDataDir('MediaJobs'),'jobs.json'));
    if(!mediaSettings.active().length&&!fs.existsSync(projectWorkspaces.resolveProjectPath(ref.workspaceId,'Assets/.media-staging/jobs.json'))&&!ledger.load().some(j=>j.scope.workspaceId===ref.workspaceId))return;
    const scope={workspaceId:ref.workspaceId,sessionId:session.id,revision:ref.revision};
    const assertScope=(s:typeof scope)=>{if(JSON.stringify(s)!==JSON.stringify(scope)||signal.aborted||!isCurrent()||store.filePath!==ref.canonicalProjectPath||store.isDirty||projectWorkspaces.resolveProject(ref.workspaceId).revision!==ref.revision||agentManager.getSession(session.id)?.status!=='running')throw Error('Media generation scope changed');};
    return createDraftMediaHost({capabilities:()=>mediaSettings.active(),acquire:acquireNativeProvider,assertScope,resolvePath:(s,relative)=>{assertScope(s);return projectWorkspaces.resolveProjectPath(ref.workspaceId,relative);},ffmpeg:FFMPEG_BIN,ffprobe:FFPROBE_BIN,
      readReference:async(s,id)=>{assertScope(s);const asset=store.project.assets.find(a=>a.id===id&&a.kind==='image');if(!asset||path.extname(asset.path).toLowerCase()!=='.png')throw Error('Choose an existing PNG image asset in this project.');const stat=fs.lstatSync(asset.path);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>8*1024*1024)throw Error('Reference image exceeds approved limits');return fs.readFileSync(asset.path);},
      approve:async(s,plan,cap,reference)=>{assertScope(s);if(!mainWindow||mainWindow.isDestroyed()||!mainWindow.isVisible())return false;const profile=listProviders().profiles.find(p=>p.id===cap.binding.providerId);if(!profile)return false;const r=await dialog.showMessageBox(mainWindow,{type:'warning',title:'确认生成媒体 / Generate media',message:'是否授权向所选供应商提交一次媒体生成？',detail:['Project: '+ref.displayName,'Provider: '+profile.name,'Recipient: '+profile.baseUrl,'Model: '+cap.binding.model,'Adapter: '+cap.adapter,'Size: '+plan.size,...(plan.seconds?['Seconds: '+plan.seconds]:[]),'Prompt: '+plan.prompt,'Price: '+cap.priceLabel+' (actual provider billing; not a guaranteed cap)',...(reference?['Reference asset: '+reference.assetId,'SHA256: '+reference.sha256,'Bytes sent: '+reference.bytes]:[]),'只提交一次；生成媒体先暂存，再引用到待审草稿。不会自动保存、导出或重试。停止本地等待不代表供应商取消计费。'].join('\n'),buttons:['取消','授权一次生成'],cancelId:0,defaultId:0});return r.response===1;}
    },ledger,scope,draft,store,signal,{root:ref.rootPath,approveRecovery:async(s,receipt)=>{assertScope(s);if(!mainWindow||mainWindow.isDestroyed()||!mainWindow.isVisible())return false;const r=await dialog.showMessageBox(mainWindow,{type:'question',title:'恢复本地生成素材 / Recover generated media',message:'将之前已生成并保留的素材引用到当前待审草稿？',detail:['Project: '+ref.displayName,'Job: '+receipt.id,'Type: '+receipt.kind,'SHA256: '+receipt.sha256,'Bytes: '+receipt.bytes,'仅读取本项目已验证的本地素材；不调用外部API、不新增费用、不自动提交或保存。'].join('\n'),buttons:['取消','恢复到草稿'],cancelId:0,defaultId:0});return r.response===1;},approveCancel:async(s,id)=>{assertScope(s);if(!mainWindow||mainWindow.isDestroyed()||!mainWindow.isVisible())return false;const r=await dialog.showMessageBox(mainWindow,{type:'warning',title:'停止等待 / Stop local waiting',message:'停止此媒体任务的本地等待？',detail:'Job: '+id+'\n无法保证供应商已取消生成或退款。已验证产物和任务收据将继续保留。',buttons:['继续等待','停止本地等待'],cancelId:0,defaultId:0});return r.response===1;}});

  });
  const workbenchHostIdle=()=>!attachmentPending&&!workbenchLease&&!store.isDirty&&!agentManager.hasWorkspaceLock()&&!hasActiveMagicRun()&&!store.replayCapture.active&&!store.exports.list().some(x=>x.status==='waiting'||x.status==='running');
  const getWorkbench=()=>{if(workbench)return workbench;
  const host:{publicWeb:typeof makePublicWeb;isIdle:()=>boolean;canRebind:()=>boolean;isCurrentWorkspace:(target:import('../shared/projectWorkspace').ProjectWorkspaceRef)=>boolean;prepareForSession:(target:import('../shared/projectWorkspace').ProjectWorkspaceRef)=>void;refreshIntakeWorkspace?:(target:import('../shared/projectWorkspace').ProjectWorkspaceRef)=>void;acquire:(target:import('./magic/supervisor/dispatchBridge').WorkspaceTarget)=>import('./magic/supervisor/dispatchBridge').WorkspaceGuard}={
    publicWeb:makePublicWeb,
    isIdle:workbenchHostIdle,
    canRebind:()=>!workbenchPermissions?.isPending()&&!specialistWorkbench?.isBusy(),
    isCurrentWorkspace:target=>store.filePath===target.canonicalProjectPath,
    prepareForSession(target){
      if(!workbenchHostIdle())throw Error('Project is busy or unsaved.');
      const current=projectWorkspaces.resolveProject(target.workspaceId);
      if(current.revision!==target.revision||current.canonicalProjectPath!==target.canonicalProjectPath)throw Error('Project changed.');
      if(store.filePath!==target.canonicalProjectPath)store.openFromFile(target.canonicalProjectPath);
    },
    refreshIntakeWorkspace(target){if(store.filePath===target.canonicalProjectPath){if(!workbenchHostIdle()||projectWorkspaces.resolveProject(target.workspaceId).revision!==target.revision)throw Error('工程已变化，已保存素材将保留。');store.openFromFile(target.canonicalProjectPath);}},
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
    },mediaImportLinkFactory(mediaImportPlugin),iosImport),workMemory,externalRuntime);

  workbench.onEvent(event=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:workbench-event',event);});
  taskActivity=connectTaskActivity(getCacheDir('SupervisorWorkbench'),workbench,projectWorkspaces,event=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:task-activity-event',event);});
  taskActivity.recoverKnownHomes();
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

  let authorizedDraftMedia:Project|undefined;
  store.onProjectReplacing(()=>{authorizedDraftMedia=undefined;});
  agentManager.onEvent((ev) => {
    if(ev.type==='draft_preview')authorizedDraftMedia=ev.draftProject;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vectrail:agent-event', ev.session?{...ev,session:publicAgentSession(ev.session)}:ev);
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
          dataWriteLease.run(()=>store.openFromFile(openArg));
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
        sandbox: true,
        webSecurity: true,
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

    // A navigation must never carry the privileged preload into an arbitrary document.
    mainWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    mainWindow.webContents.on('will-navigate',event=>event.preventDefault());
    mainWindow.webContents.on('will-redirect',(event,url)=>{if(!matchesEditorDocument(url,expectedEditor))event.preventDefault();});
    mainWindow.webContents.on('will-attach-webview',event=>event.preventDefault());
    if(expectedEditor.startsWith('file:'))void mainWindow.loadFile(editorFile);
    else void mainWindow.loadURL(expectedEditor);
    mainWindow.webContents.on('console-message', (_e, level, message) => {
      if (level >= 2) console.error('[Renderer]', message);
    });
    const closeState=()=>classifyCloseReadiness(dataWriteLease.inFlight,dataWriteLease.closeWaitableInFlight,Boolean(dataWriteLease.busy||dataWriteLease.writesSealed||store.exports.hasPendingWrites()||mediaImportPlugin.hasPendingWrites()||djiPlugin.hasPendingWrites()||iosImport.hasPendingWrites()||agentManager.hasWorkspaceLock()||hasActiveMagicRun()||workbench?.isBusy()||specialistWorkbench?.isBusy()||workbenchPermissions?.isPending()||replayRecorder.isActive()||hasPendingMcpDataWrites()||voiceDubbingPlugin.getHealth().state==='busy'||highlightClipperPlugin.getHealth().state==='busy'||rembgPlugin.getHealth().state==='busy'));
    let pendingClose:AbortController|undefined,closeNotice=false;
    const blockedClose=(win:BrowserWindow,message:string)=>{
      if(closeNotice||win.isDestroyed())return;
      console.info('[Close] blocked:',message);
      if(!nativeCloseDialogs())return;
      closeNotice=true;
      void dialog.showMessageBox(win,{type:'info',title:'Vectrail',message}).catch(()=>undefined).finally(()=>{closeNotice=false;});
    };
    mainWindow.on('close', (e) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if(pendingClose){e.preventDefault();pendingClose.abort();return;}
      const state=closeState();
      if(state==='blocked'){
        e.preventDefault();blockedClose(mainWindow,'Finish the active backup, import, Agent or export before closing.');return;
      }
      if(state==='waiting'){
        e.preventDefault();const win=mainWindow,controller=new AbortController();pendingClose=controller;closeWaiting=true;
        const prompt=new AbortController();
        console.info('[Close] waiting for startup or FFmpeg checks');
        // A cancellable notice. Never approve closing a dirty project or interrupt a write.
        void (async()=>{
          const answer=nativeCloseDialogs()?dialog.showMessageBox(win,{type:'info',title:'Vectrail',message:'Waiting for startup or FFmpeg checks to finish before closing.',detail:'The window will close when the checks finish. You can cancel closing.',buttons:['Cancel closing'],cancelId:0,signal:prompt.signal}):undefined;
          if(answer)void answer.then(()=>{if(!prompt.signal.aborted)controller.abort();},()=>controller.abort());
          const result=await waitForCloseReadiness(closeState,controller.signal);
          prompt.abort();
          const dismissed=!answer||await Promise.race([answer.then(()=>true,()=>false),new Promise<boolean>(resolve=>setTimeout(()=>resolve(false),2000))]);
          if(pendingClose===controller){pendingClose=undefined;closeWaiting=false;}
          if(!dismissed){console.info('[Close] waiting dialog did not settle; close cancelled');return;}
          console.info('[Close] readiness:',result);
          if(win.isDestroyed()||controller.signal.aborted)return;
          if(result==='ready'){win.close();return;}
          if(result==='blocked')blockedClose(win,'A backup, import, Agent or export is active. Finish the task and close again.');
          else if(result==='timeout')blockedClose(win,'Startup or FFmpeg checks are still running. Closing was cancelled; try again when they finish.');
        })().catch(error=>{prompt.abort();if(pendingClose===controller){pendingClose=undefined;closeWaiting=false;}console.error('[Close] wait failed:',error);});
        return;
      }
      if (!store.isDirty) return;
      if(!nativeCloseDialogs()){e.preventDefault();blockedClose(mainWindow,'This headless window has unsaved changes; save explicitly before closing.');return;}
      if (process.env.VECTRAIL_CDP_PORT || process.env.VECTRAIL_SKIP_CLOSE_PROMPT === '1') return;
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
    'Cache-Control': 'no-store',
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

  const remotePreview=new RemotePreviewGrant();
  app.whenReady().then(() => {
    protocol.handle('vectrail-media', async (req) => {
      const u = new URL(req.url);
      const requested=u.searchParams.get('path')??'';
      if(requested.startsWith(DETACHED_MEDIA_PREFIX))return detachedViews.serve(req,requested);
      const filePath = authorizeProjectFile(requested,[store.project,authorizedDraftMedia],store.scrubStrips);
      if (!filePath) {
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
      if (!/^https?:\/\//i.test(mediaUrl)||!remotePreview.allows(mediaUrl)) return new Response('Not authorized', { status: 403 });
      const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, HEAD, OPTIONS','Access-Control-Allow-Headers':'Range','Access-Control-Expose-Headers':'Content-Length, Content-Range, Accept-Ranges','Cache-Control':'no-store'};
      if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
      if(req.method!=='GET'&&req.method!=='HEAD')return new Response(null,{status:405});
      const range = req.headers.get('range') ?? undefined;
      const result = (await mediaImportPlugin.streamRemote(mediaUrl, range, req.signal)) as {
        status: number;
        contentType: string;
        contentLength?: string;
        contentRange?: string;
        acceptRanges?: string;
        body: unknown;
      };
      const headers: Record<string, string> = {
        'Content-Type': result.contentType,
        ...cors,
      };
      if (result.contentLength) headers['Content-Length'] = result.contentLength;
      if (result.contentRange) headers['Content-Range'] = result.contentRange;
      if (result.acceptRanges) headers['Accept-Ranges'] = result.acceptRanges;
      if(!(result.body instanceof Readable))return new Response(null,{status:502,headers:cors});
      if(req.method==='HEAD'){result.body.destroy();return new Response(null,{status:result.status,headers});}
      return new Response(Readable.toWeb(result.body) as unknown as ReadableStream, { status: result.status, headers });
    });

    const rawMcpPort = process.env.VECTRAIL_MCP_PORT ?? process.env.EDITROOM_MCP_PORT;
    const parsedMcpPort = rawMcpPort !== undefined ? Number.parseInt(rawMcpPort, 10) : Number.NaN;
    const startupMcpPort = Number.isFinite(parsedMcpPort) && parsedMcpPort >= 0 ? parsedMcpPort : MCP_DEFAULT_PORT;
    mcpServer.start(startupMcpPort);
    void dataWriteLease.runCloseWaitableProbe(()=>pluginManager.initAll()).then(()=>{pluginInitializationComplete=true;}).catch(()=>{pluginInitializationComplete=false;});
    if (process.env.VECTRAIL_DISABLE_A11Y !== '1') {
      app.setAccessibilitySupportEnabled(true);
    }
    createWindow();

    const openArg = process.argv.find(
      (a) => (a.toLowerCase().endsWith('.vectrail') || a.toLowerCase().endsWith('.editroom')) && fs.existsSync(a)
    );
    if (openArg) {
      try {
        dataWriteLease.run(()=>store.openFromFile(openArg));
      } catch {
        // ignore invalid project arg
      }
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // The exclusive admission is granted only with main-owned, synchronous idle
  // evidence. No status probes, network or renderer busy hint as authority.
  const proveDataWritesIdle=()=>{
    const reasons:string[]=[];
    if(!pluginInitializationComplete)reasons.push('Plugin startup has not settled.');
    if(store.isDirty)reasons.push('Save the current project first.');
    if(store.playing||store.hasPendingStorageWrites())reasons.push('Wait for preview, autosave, export or media warmup to finish.');
    if(workbenchLease||workbench?.isBusy()||specialistWorkbench?.isBusy()||workbenchPermissions?.isPending()||agentManager.hasWorkspaceLock()||hasActiveMagicRun()||mcpServer.hasPendingDataWrites())reasons.push('Finish the Agent or pending draft first.');
    if(store.replayCapture.active||pendingReplayRequest||pendingReplayWaiter||replayRecorder.isActive())reasons.push('Finish replay capture first.');
    if(mediaImportPlugin.hasPendingWrites()||hasPendingMcpDataWrites())reasons.push('Finish media-link import first.');
    if(djiPlugin.hasPendingWrites())reasons.push('Finish transfers and disconnect the DJI camera first.');
    if(iosImport.hasPendingWrites())reasons.push('Close iPhone import and finish transfers first.');
    if(voiceDubbingPlugin.getHealth().state==='busy'||highlightClipperPlugin.getHealth().state==='busy'||rembgPlugin.getHealth().state==='busy')reasons.push('Finish voice, highlight or cutout work first.');
    if(dataWriteLease.inFlight)reasons.push('Another application command is running.');
    return {verified:reasons.length===0,reasons};
  };
  const idleForData=()=>{const proof=proveDataWritesIdle();return proof.verified&&proof.reasons.length===0;};
  const trustedDataWindow=()=>{if(!mainWindow||mainWindow.isDestroyed()||!mainWindow.isVisible())throw Error('Only the editor window may manage data');return mainWindow;};
  const trustDataSender=(event:unknown)=>{trustedDataWindow();assertEditor(event as Electron.IpcMainInvokeEvent);};
  // Main-owned optional official local full SDK route. The generic data IPC
  // writer wrapper must not acquire a second in-flight admission around these
  // routes; install holds a real writer admission, activation acquires exclusive.
  const runtimeProfileRoot=resolveAppDataRoot();
  const runtimeAgentIdle=()=>!attachmentPending&&!workbenchLease&&!workbench?.isBusy()&&!specialistWorkbench?.isBusy()&&!workbenchPermissions?.isPending()&&!agentManager.hasWorkspaceLock()&&!hasActiveMagicRun()&&!mcpServer.hasPendingDataWrites();
  const runtimeManager=new FullPiRuntimeManager({
    runtimeRoot:()=>path.join(runtimeProfileRoot,'Runtime','FullPiLocal'),planDirectory:()=>app.isPackaged?path.join(process.resourcesPath,'full-pi-plan'):path.resolve(__dirname,'../../resources/full-pi-plan'),
    bundledNode:()=>locateNodeBootstrap(),getSelected:()=>getFullPiRuntimeSelection(),setSelected:v=>{setFullPiSdkEnabled(v==='full-sdk');},
    isAgentIdle:runtimeAgentIdle,isProfileCurrent:()=>resolveAppDataRoot()===runtimeProfileRoot,
    onAvailabilityChange:()=>{void agentManager.discoverProvider('cloud',true).catch(()=>{});},
    beginInstall:()=>dataWriteLease.enter(),acquireExclusive:async()=>dataWriteLease.acquireExclusive(proveDataWritesIdle),
    policy:fullPiRuntimeReleasePolicy,
    approveInstall:async d=>{const result=await dialog.showMessageBox(trustedDataWindow(),{type:'question',title:'安装完整内置 Agent',message:d.offline?'从官方离线文件安装完整版？':'从官方 npm 下载并安装完整版？',detail:`${d.offline?'离线安装，不访问网络。':`仅官方 ${d.registry}，约 ${(d.downloadBytes/1e6).toFixed(1)} MB。`} 预留至少 ${Math.ceil(d.minimumFreeBytes/1e6)} MB 磁盘。首次安装需数分钟（Windows 可能更长）。这是用户自行从原官方 npm 获取的独立运行时，不在软件安装包内；软件保留原许可通知。校验后若空闲则启用；失败保留原设置和会话，不自动切换其他引擎，不扣模型额度。`,buttons:['下载/安装','取消'],defaultId:1,cancelId:1});return result.response===0;},
    selectOfflineDirectory:async()=>{const result=await dialog.showOpenDialog(trustedDataWindow(),{title:'选择官方固定离线 tarball 文件目录',properties:['openDirectory']});return result.canceled?undefined:result.filePaths[0];},
    approveAction:async action=>{const label=action==='activate'?'启用已核验完整版':action==='rollback'?'回退至上一个已验证完整版':action==='minimal'?'停用内置 Agent':'移除未启用的完整版候选';const result=await dialog.showMessageBox(trustedDataWindow(),{type:'question',title:'内置 Agent 引擎',message:label+'？',detail:'保留项目、用户配置及会话；不会启动其它本机 Agent。',buttons:['确认','取消'],defaultId:1,cancelId:1});return result.response===0;},
  });setOfficialLocalPiRuntimeManager(runtimeManager);
  registerFullPiRuntimeIpc({manager:runtimeManager,handle:(channel,handler)=>ipcMain.handle(channel,(event,...args)=>{if(channel!=='vectrail:full-pi-runtime-status'){trustDataSender(event);throw Error('The retired built-in Agent is read-only. Connect an external Agent instead.');}return handler(event,...args);}),assertTrustedSender:trustDataSender});
  const externalSetupRoot=fs.realpathSync(getDurableDataDir('ExternalAgentRuntime'));
  const externalOnboardingHost=new DesktopExternalOnboardingHost({
    probe:()=>new AgentConnectorPlugin(),
    activeRegistry:agentConnectorPlugin,
    runtimeLabel:id=>AGENT_RUNTIMES.find(r=>r.id===id)?.label??({qwen:'Qwen Code',codebuddy:'CodeBuddy Code'} as Record<string,string>)[id]??id,
    enableConnector:async()=>{assertNoWorkbench();return pluginManager.isEnabled('agent-connector')?pluginManager.list():pluginManager.setEnabled('agent-connector',true);},
    listPlugins:()=>pluginManager.list(),
    confirmInstall:async plan=>{assertNoWorkbench();if(agentManager.hasWorkspaceLock())throw Error('Finish or stop the current director before installing an Agent.');
      const result=await dialog.showMessageBox(trustedDataWindow(),{type:'question',title:'安装外部 Agent / Install external Agent',message:'下载并校验 '+plan.runtimeId+' '+plan.version+'？',detail:'只使用固定官方文件；校验 SHA 后解压到 Vectrail 独立目录，不修改已有 Agent、PATH 或账号。不会自动登录、发送模型请求或消耗额度。大小 '+(plan.bytes?Math.ceil(plan.bytes/1048576)+' MB':'未知')+'。',buttons:['取消','安装'],defaultId:0,cancelId:0});return result.response===1;},
    confirmLogin:async label=>{assertNoWorkbench();const reply=await dialog.showMessageBox(trustedDataWindow(),{type:'question',title:'打开原版 Agent 登录 / Original Agent login',message:'在 '+label+' 官方终端中自行登录？',detail:'使用该 Agent 的专用本机配置。Vectrail 不读取密码、验证码或登录输入，不复制账号令牌。登录成功后返回本向导重新检测。',buttons:['取消','打开终端'],defaultId:0,cancelId:0});return reply.response===1;},
    confirmModelCheck:async(label,model)=>{assertNoWorkbench();if(agentManager.hasWorkspaceLock())throw Error('Finish or stop the current director first.');const reply=await dialog.showMessageBox(trustedDataWindow(),{type:'question',title:'实际模型验证 / Verify model',message:'验证 '+label+' · '+model+'？',detail:'本次仅使用独立空项目和只读 get_project 工具，不传任何用户项目、附件或历史；60秒内单次受控模型连接检查，可能消耗该 Agent 自身额度。不会自动重试或换模型。',buttons:['取消','实际验证'],defaultId:0,cancelId:0});return reply.response===1;},
    openOfficial:async url=>{await shell.openExternal(url);}
  },path.join(externalSetupRoot,'activation.json'));
  const externalOnboarding=new ExternalOnboardingManager(externalSetupRoot,externalOnboardingHost,undefined,undefined,undefined,fn=>dataWriteLease.run(fn));
  registerExternalAgentSetupIpc((channel,handler)=>registerDataIpc(channel,(event,...args)=>handler(event,...args)),externalOnboarding,trustDataSender);
  const boundRegistry=agentConnectorPlugin;
  const externalRuntime:ExternalWorkbenchRuntime={
    activeBinding:()=>externalOnboardingHost.activeBinding(),
    validateBinding:binding=>boundRegistry.validateBinding?.(binding)??Promise.resolve(false),
    runBoundTurn:(binding,request)=>{if(!boundRegistry.runBoundTurn)throw Error('External Agent turn bridge unavailable');return boundRegistry.runBoundTurn(binding,request);},
    approveContinuation:async({binding,signal})=>{if(signal.aborted||!sameExternalBinding(binding,externalOnboardingHost.activeBinding()))return false;const reply=await dialog.showMessageBox(trustedDataWindow(),{type:'question',title:'继续原版 Agent 会话',message:'继续同一 Agent 的原版会话？',detail:binding.runtimeId+' · '+binding.providerModel+'。当前登录身份不能独立完全核验，继续将使用同一个已验证配置和原版会话，可能消耗该 Agent 额度。Vectrail 不重发旧聊天或附件，授权仅当前会话，15分钟内有效，停止或失败后失效。',buttons:['取消','继续原会话'],defaultId:0,cancelId:0});return reply.response===1&&!signal.aborted&&sameExternalBinding(binding,externalOnboardingHost.activeBinding());},
    mcp:mcpServer
  };
  agentManager.setExternalRuntime(externalRuntime);
  registerDataManagementHost({dataRoot:resolveAppDataRoot(),window:()=>mainWindow,defaultProjectRoot:projectWorkspaces.defaultParent,electronPreferencesRoot:()=>app.getPath('userData'),
    resolveProject:id=>projectWorkspaces.resolveProject(id),registeredPlugins:()=>pluginManager.list(),isIdle:idleForData,
    recoveryAvailable:()=>dataWriteLease.run(()=>!!store.getRecoveryInfo()),
    acquire:()=>dataWriteLease.acquireExclusive(proveDataWritesIdle),
    openProject:file=>dataWriteLease.run(()=>openExplicitProject(file))});
  const profileService=new ProfileActivationService(new ProfilePointerStore(resolveVectrailAppDataRoot()),{
    acquireExclusive:()=>dataWriteLease.acquireExclusive(proveDataWritesIdle),proveIdle:idleForData,
    sealWrites:async()=>dataWriteLease.sealWrites(),
    verificationProgress:progress=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:profile-verification-progress',progress);},
    restart:release=>{void (async()=>{
      // All new IPC/MCP writes are sealed; wait for the old services to settle
      // before releasing the fixed-root gate and letting the new process start.
      mcpServer.stop();store.dispose();await store.waitForIdle();await pluginManager.disposeAll();
      if(store.hasPendingStorageWrites()||hasPendingMcpDataWrites()||mediaImportPlugin.hasPendingWrites()||djiPlugin.hasPendingWrites()||iosImport.hasPendingWrites()||agentManager.hasWorkspaceLock()||hasActiveMagicRun()||workbench?.isBusy()||specialistWorkbench?.isBusy()||workbenchPermissions?.isPending()||replayRecorder.isActive())throw Error('A background writer has not settled.');
      const portable=process.env.PORTABLE_EXECUTABLE_FILE;
      if(portable&&fs.existsSync(portable))app.relaunch({execPath:portable});else app.relaunch();
      release();dataWriteLease.close();app.exit(0);
    })().catch(e=>{console.error('Profile restart blocked',e);dialog.showErrorBox('Restart blocked','New profile selection was saved but the previous process could not safely settle. Current writes remain blocked; close all Vectrail instances and restart only after resolving the writer.');});}
    },selectedDataProfile.mode==='isolated');
  registerProfileActivationIpc(profileService,{handle:(channel,fn)=>ipcMain.handle(channel,event=>fn(event)),assertTrustedSender:trustDataSender,status:()=>activeDataProfile(),
    pickRestoredRoot:async()=>{const res=await dialog.showOpenDialog(trustedDataWindow(),{title:'Choose completed restored profile folder',properties:['openDirectory']});return res.canceled?undefined:res.filePaths[0];},
    confirm:async preview=>{const activated=preview.action==='activate';const res=await dialog.showMessageBox(trustedDataWindow(),{type:'warning',title:activated?'Use restored profile and restart':'Return to previous profile and restart',message:activated?'Activate this verified restored data after restarting?':'Restart using the previous data profile?',detail:['Data directory: '+preview.dataRoot,'Restored projects: '+preview.projects,'Existing data is retained; no overwrite.','Models require reauthorization. Restored history is read-only. Plugins and skills require review.','Verify files before committing the profile pointer.'].join('\n'),buttons:['Cancel','Confirm and restart'],cancelId:0,defaultId:0});return res.response===1;}});
  let shutdownComplete=false,shuttingDown=false;
  app.on('before-quit',event=>{detachedViews.closeCurrent();if(!shutdownComplete&&(dataWriteLease.busy||dataWriteLease.inFlight)){event.preventDefault();}});
  app.on('window-all-closed', () => {if(process.platform!=='darwin')app.quit();});
  app.on('will-quit',event=>{
    if(shutdownComplete)return;
    event.preventDefault();if(shuttingDown)return;
    if(dataWriteLease.busy||dataWriteLease.inFlight)return;
    // After all windows close, no new mutating IPC or live tool may start.
    const unseal=dataWriteLease.writesSealed?undefined:dataWriteLease.sealWrites();shuttingDown=true;
    void (async()=>{
      mcpServer.stop();store.dispose();await store.waitForIdle();await pluginManager.disposeAll();
      // A detached worker that cannot prove settlement retains the writer marker.
      if(store.hasPendingStorageWrites()||hasPendingMcpDataWrites()||mediaImportPlugin.hasPendingWrites()||djiPlugin.hasPendingWrites()||iosImport.hasPendingWrites()||agentManager.hasWorkspaceLock()||hasActiveMagicRun()||workbench?.isBusy()||specialistWorkbench?.isBusy()||workbenchPermissions?.isPending()||replayRecorder.isActive())throw Error('A background writer has not settled.');
      finishCleanDesktopQuit(process.platform,dataWriteLease,app,()=>{shutdownComplete=true;console.info('[Close] writer released; exiting');});
    })().catch(e=>{shuttingDown=false;unseal?.();console.error('Data writer shutdown blocked:',e);});
  });

  registerDataIpc('vectrail:get-snapshot', () => store.snapshot());
  registerDataIpc('vectrail:mutate-project', (_e, nextProject: Project, recordHistory = true) => {
    assertNoWorkbench();
    store.replaceProject(nextProject, recordHistory);
    return store.snapshot();
  });
  registerDataIpc('vectrail:undo', () => {
    assertNoWorkbench();
    store.undo();
    return store.snapshot();
  });
  registerDataIpc('vectrail:redo', () => {
    assertNoWorkbench();
    store.redo();
    return store.snapshot();
  });
  registerDataIpc('vectrail:undo-to', (_e, targetIndex: number) => {
    assertNoWorkbench();
    store.undoTo(targetIndex);
    return store.snapshot();
  });
  registerDataIpc('vectrail:get-replay-pair', (_e, fromIndex = 0, toIndex?: number) => {
    return store.getReplayPair(fromIndex, toIndex);
  });
  registerDataIpc('vectrail:poll-replay', () => {
    const next = pendingReplayRequest;
    pendingReplayRequest = null;
    return next;
  });
  registerDataIpc('vectrail:start-replay-capture', async (_e, fps = 30) => {
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window unavailable.');
    const outputPath = await replayRecorder.start(mainWindow, fps);
    return { ok: true, outputPath };
  });
  registerDataIpc('vectrail:stop-replay-capture', async (_e, importResult = false) => {
    const res = await replayRecorder.stop();
    if (res.ok && res.filePath && importResult) {
      await store.importFiles([res.filePath]).catch(() => undefined);
    }
    return res;
  });
  registerDataIpc(
    'vectrail:replay-finished',
    (_e, payload: { ok: boolean; error?: string; capture?: ReplayCaptureResult }) => {
      if (pendingReplayWaiter) pendingReplayWaiter(payload);
    }
  );
  registerDataIpc('vectrail:set-playhead', (_e, t: number) => {
    store.setPlayhead(t);
  });
  registerDataIpc('vectrail:set-playing', (_e, playing: boolean) => {
    store.setPlaying(playing);
  });
  registerDataIpc('vectrail:report-ui-state', (_e, patch: Partial<EditorUiState>) => {
    return store.updateUiState(patch);
  });
  registerDataIpc('vectrail:get-ui-state', () => {
    return store.uiState;
  });
  registerDataIpc('vectrail:import-dialog', async () => {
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
  registerDataIpc('vectrail:import-paths', async (_e, paths: string[]) => {
    await store.importFiles(paths);
    return store.snapshot();
  });
  registerDataIpc('vectrail:import-folder-dialog', async () => {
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
  registerDataIpc('vectrail:show-in-explorer', (_e, filePath: string) => {
    if (filePath && fs.existsSync(filePath)) shell.showItemInFolder(filePath);
  });
  registerDataIpc('vectrail:reload-asset', async (_e, assetID: string) => {
    assertNoWorkbench();
    await store.reloadAsset(assetID);
    return store.snapshot();
  });
  registerDataIpc('vectrail:delete-asset', (_e, assetID: string) => {
    assertNoWorkbench();
    store.deleteAsset(assetID);
    return store.snapshot();
  });
  registerDataIpc('vectrail:open-dialog', async () => {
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
  registerDataIpc('vectrail:open-path', (_e, filePath: string) => openExplicitProject(filePath));
  // Register exactly one user-picked project's managed root. No recursive
  // discovery, sibling inspection, or replacing existing data.
  registerDataIpc('vectrail:open-project-directory', async(event)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)return store.snapshot();
    const result=await dialog.showOpenDialog(mainWindow,{title:'选择已有 Vectrail 工程目录 / Open project directory',properties:['openDirectory']});
    if(result.canceled||!result.filePaths[0])return store.snapshot();
    const candidate=path.join(result.filePaths[0],'project.vectrail');
    try{projectWorkspaces.inspectExplicitProject(candidate);}catch{throw Error('所选目录没有可打开的 project.vectrail，请选择具体工程目录或打开工程文件。 / No valid project.vectrail in this folder.');}
    return openExplicitProject(candidate);
  });

  registerDataIpc('vectrail:project-workspace-context', ()=>({defaultParent:projectWorkspaces.defaultParent}));
  registerDataIpc('vectrail:project-workspace-list', ()=>projectWorkspaces.list());
  registerDataIpc('vectrail:project-workspace-resolve', (_e,key:string)=>projectWorkspaces.resolveProject(key));
  registerDataIpc('vectrail:project-workspace-artifacts', (_e,id:string)=>projectWorkspaces.listProjectArtifacts(id));
  registerDataIpc('vectrail:project-workspace-parent', async()=>{
    if(!mainWindow)return null;
    const result=await dialog.showOpenDialog(mainWindow,{title:'Choose project parent folder',properties:['openDirectory','createDirectory']});
    return result.canceled||!result.filePaths[0]?null:projectWorkspaces.authorizeParent(result.filePaths[0]);
  });
  registerDataIpc('vectrail:project-workspace-create', (_e,request:ProjectCreateRequest)=>{
    assertProjectIdle(true);
    const ref=projectWorkspaces.createProject(request);
    store.openFromFile(ref.canonicalProjectPath);return store.snapshot();
  });
  registerDataIpc('vectrail:project-workspace-rename', (_e,request:ProjectRenameRequest)=>{
    assertProjectIdle(false);
    const ref=projectWorkspaces.renameProject(request);
    if(store.filePath&&path.resolve(store.filePath)===ref.canonicalProjectPath){
      store.adoptWorkspaceMetadata({id:ref.workspaceId,name:ref.displayName,...(ref.managed?{layoutVersion:1 as const}:{})});
    }
    return ref;
  });
  registerDataIpc('vectrail:project-workspace-open', (_e,key:string)=>{
    const ref=projectWorkspaces.resolveProject(key);
    return openExplicitProject(ref.canonicalProjectPath);
  });
  registerDataIpc('vectrail:project-workspace-reveal', async(_e,key:string)=>{
    const ref=projectWorkspaces.resolveProject(key);const error=await shell.openPath(ref.rootPath);
    if(error)throw new Error('Could not open the project folder. '+error);
  });
  registerDataIpc('vectrail:get-recovery-info', () => store.getRecoveryInfo());
  registerDataIpc('vectrail:restore-recovery', () => {
    assertNoWorkbench();
    store.restoreRecoverySnapshot();
    return store.snapshot();
  });
  registerDataIpc('vectrail:discard-recovery', () => {
    store.discardLatestRecoverySnapshot();
    return null;
  });
  registerDataIpc('vectrail:relink-asset-dialog', async (_e, assetID: string) => {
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
  registerDataIpc('vectrail:relink-asset', async (_e, assetID: string, nextPath: string) => {
    await store.relinkAsset(assetID, nextPath);
    return store.snapshot();
  });
  registerDataIpc('vectrail:get-recents', () => getRecentProjects());
  registerDataIpc('vectrail:get-recent-cards', () => projectWorkspaces.list(getRecentProjects()));
  registerDataIpc('vectrail:project-cover', (event,filePath:string,revision:string)=>{
    if(!mainWindow||mainWindow.isDestroyed()||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw Error('Only editor may request project covers');
    const card=projectWorkspaces.coverCard(filePath,revision);if(!card)return {status:'unavailable'};
    return projectCovers.request(card,()=>projectWorkspaces.readCoverProject(card),()=>!!projectWorkspaces.coverCard(card.filePath,revision));
  });
  registerDataIpc('vectrail:clear-recents', () => clearRecentProjects());
  registerDataIpc('vectrail:save-dialog', async (_e, saveAs = false) => {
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
  registerDataIpc('vectrail:new-project', () => {
    assertProjectIdle(true);
    store.newProject();
    return store.snapshot();
  });
  registerDataIpc('vectrail:pick-cube', async () => {
    if (!mainWindow) return undefined;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose 3D LUT (.cube)',
      filters: [{ name: '3D LUT', extensions: ['cube'] }],
      properties: ['openFile'],
    });
    return res.canceled ? undefined : res.filePaths[0];
  });
  registerDataIpc('vectrail:read-text', (_e, filePath: string) => {
    try {
      if(typeof filePath==='string'&&filePath.startsWith(DETACHED_MEDIA_PREFIX))return detachedViews.readLut(filePath);
      const approved=authorizeProjectFile(filePath,[store.project,authorizedDraftMedia],store.scrubStrips,'lut');
      return approved?fs.readFileSync(approved,'utf8'):undefined;
    } catch {
      return undefined;
    }
  });
  registerDataIpc('vectrail:start-export', async (_e, settings: ExportSettings) => {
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
  registerDataIpc('vectrail:cancel-export', (_e, id: string) => {
    store.exports.cancel(id);
  });
  registerDataIpc('vectrail:export-nle', async (_e, format: 'fcpxml' | 'jianying', name?: string) => {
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
  registerDataIpc('vectrail:export-captions', async (_e, format: 'srt' | 'ass', name?: string) => {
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
  registerDataIpc(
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
  registerDataIpc('vectrail:highlight-transcribe-local', (_e, assetID:string)=>{
    if(!pluginManager.isEnabled(highlightClipperPlugin.id)) throw new Error('Highlight Clipper plugin is disabled.');
    return store.transcribeAsset(assetID,'auto',{localOnly:true});
  });
  registerDataIpc('vectrail:highlight-transcribe-cloud', async(event,assetID:string)=>{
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
  registerDataIpc('vectrail:highlight-cancel-cloud', ()=>highlightClipperPlugin.cancelCloud());
  registerDataIpc(
    'vectrail:detect-speech-cuts',
    async (
      _e,
      options?: { removeSilence?: boolean; removeFillers?: boolean; removeRetakes?: boolean; minGapSec?: number }
    ) => detectSpeechCutsCloudFirst(store.project, store.transcripts, { ...options, preferCloud: true })
  );
  registerDataIpc('vectrail:voice-dubbing-status',()=>voiceDubbingPlugin.getStatus());
  registerDataIpc('vectrail:voice-dubbing-cancel',()=>voiceDubbingPlugin.cancel());
  registerDataIpc(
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
  registerDataIpc(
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
  registerDataIpc(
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
  registerDataIpc('vectrail:rembg-status', () => rembgPlugin.getStatus());
  registerDataIpc('vectrail:rembg-install', () => {
    if (!pluginManager.isEnabled(rembgPlugin.id)) {
      throw new Error('AI Cutout (rembg) plugin is disabled.');
    }
    return rembgPlugin.installRuntime();
  });
  registerDataIpc('vectrail:rembg-prepare-model', (_e, model:RembgModel) => {
    if (!pluginManager.isEnabled(rembgPlugin.id)) throw new Error('AI Cutout (rembg) plugin is disabled.');
    return rembgPlugin.prepareModel(model);
  });
  registerDataIpc('vectrail:rembg-cancel', () => rembgPlugin.cancel());
  registerDataIpc('vectrail:rembg-cutout', (_e, req: RembgCutoutRequest) => {
    if (!pluginManager.isEnabled(rembgPlugin.id)) {
      throw new Error('AI Cutout (rembg) plugin is disabled.');
    }
    return rembgPlugin.removeBackground(req);
  });
  registerDataIpc('vectrail:mcp-status', () => getMcpStatus());
  registerDataIpc('vectrail:mcp-enabled', (_e, enabled: boolean) => {
    mcpServer.setEnabled(enabled);
    return getMcpStatus();
  });
  registerDataIpc('vectrail:run-magic',event=>{trustDataSender(event);throw Error('Legacy Magic execution is retired; use a verified external director conversation.');});
  registerDataIpc('vectrail:cancel-magic', (_e, runId?: string) => cancelMagicRun(runId));
  registerDataIpc('vectrail:commit-magic', (_e, nextProject: Project, prompt?: string, tab?: string) => {
    store.commitMagicProject(nextProject, prompt, tab);
    return store.snapshot();
  });
  registerDataIpc('vectrail:get-magic-animated', () => getMagicAnimated());
  registerDataIpc('vectrail:set-magic-animated', (_e, enabled: boolean) => setMagicAnimated(enabled));
  let setupScan: ReturnType<typeof scanLocalAgentSetup>|undefined;
  registerDataIpc('vectrail:agent-setup-scan', (_e,...args:unknown[])=>{
    if(args.length)throw Error('Setup scan accepts no paths or account credentials');
    if(!setupScan)setupScan=scanLocalAgentSetup(agentManager.recentSetupUsage()).finally(()=>{setupScan=undefined;});
    return setupScan;
  });
  registerDataIpc('vectrail:agent-discover-provider', (_e, provider: AgentProviderId, forceRefresh = false) =>
    agentManager.discoverProvider(provider, forceRefresh)
  );
  registerDataIpc('vectrail:agent-discover-all', (_e, forceRefresh = false) =>
    agentManager.discoverAllProviders(forceRefresh)
  );
  registerDataIpc('vectrail:agent-get-connector-state', () => ({
    enabled: agentConnectorPlugin.isEnabled(),
    pluginId: agentConnectorPlugin.id,
    providers: agentConnectorPlugin.runtimeMeta(),
  }));
  registerDataIpc('vectrail:agent-get-model-catalog', () => agentConnectorPlugin.catalog());
  registerDataIpc('vectrail:agent-test-model',event=>{trustDataSender(event);throw Error('Use the explicit actual model verification in external Agent setup.');});
  registerDataIpc('vectrail:agent-list-sessions', (_e, projectOnly = false) =>
    agentManager.listSessions(projectOnly).map(publicAgentSession)
  );
  registerDataIpc('vectrail:agent-get-session', (_e, sessionId: string) =>
    (()=>{const session=agentManager.getSession(sessionId);return session?publicAgentSession(session):session;})()
  );
  registerDataIpc('vectrail:agent-create-session', async (_e, provider: AgentProviderId, model?: string, effort?: string) =>{
    await externalOnboardingHost.requireBinding(provider,model);
    return publicAgentSession(agentManager.createSession(provider,model,effort));
  });
  registerDataIpc('vectrail:agent-rebind-native-session',(event,input:import('../shared/agentTypes').DirectorNativeRebindInput)=>{
    trustDataSender(event);assertNoWorkbench();
    void input;throw Error('Retired native conversations are read-only; start a verified external Agent session.');
  });
  registerDataIpc('vectrail:agent-compact-history',(event)=>{trustDataSender(event);throw Error('Retired native conversations are read-only; connect an external Agent.');});
  registerDataIpc('vectrail:agent-delete-session', (_e,sessionId:string)=>{const session=agentManager.getSession(sessionId);if(session&&publicAgentSession(session).readOnly)throw Error('Retired conversation archive is read-only.');return agentManager.deleteSession(sessionId);});

  // Selected files are staged only after trusted editor IPC; all writes use
  // existing data admission. No renderer may invoke the host-only turn claim.
  registerDataIpc('vectrail:media-capability-list',event=>{trustDataSender(event);return mediaSettings.list();});
  registerDataIpc('vectrail:media-capability-save',(event,draft:MediaCapabilityDraft)=>{trustDataSender(event);assertNoWorkbench();return mediaSettings.save(draft);});
  registerDataIpc('vectrail:media-capability-remove',(event,id:string)=>{trustDataSender(event);assertNoWorkbench();return mediaSettings.remove(id);});
  registerDataIpc('vectrail:public-search-config',event=>{trustDataSender(event);return publicSearch.status();});
  registerDataIpc('vectrail:save-public-search-config',(event,input)=>{trustDataSender(event);assertNoWorkbench();return publicSearch.save(input);});
  registerDataIpc('vectrail:composer-attachment-context',(event,kind:ComposerScopeKind)=>{
    trustDataSender(event);
    const scopeKey=attachmentScope(kind);
    return {scopeKey,imageSendReady:false,localReferenceReady:false,textSendReady:false,creativeIntakeReady:kind==='home'&&!!scopeKey,explanation:scopeKey?(kind==='home'?'所选图片、视频和音频仅作为本机项目素材准备，不自动发送文件字节。外置 Agent 直传聊天附件暂未验证。':'外置 Agent 直传聊天附件暂未验证。请导入当前项目素材库，选择素材引用；模型不会自动获得原文件字节。'):'Save the project first to create its local attachment inbox.'};
  });
  // Native file selection: paths come from dialog, not renderer. Scope is
  // rechecked after the user returns, then selected bytes are copied locally.
  registerDataIpc('vectrail:composer-pick-attachments',async(event,kind:ComposerScopeKind,key:string,remaining:number,remainingBytes:number)=>{
    trustDataSender(event);requireAttachmentScope(kind,key);
    if(!Number.isInteger(remaining)||remaining<1||remaining>4||!Number.isInteger(remainingBytes)||remainingBytes<1||remainingBytes>20*1024*1024)throw Error('Invalid remaining attachment limits.');
    const win=mainWindow;if(!win)throw Error('Editor is unavailable');
    const result=await dialog.showOpenDialog(win,{title:'添加附件 / Add attachments',properties:['openFile','multiSelections'],filters:[{name:'Local image, video or audio project inputs',extensions:['png','jpg','jpeg','webp','mp4','mov','webm','wav','mp3']}]});
    if(result.canceled)return [];
    requireAttachmentScope(kind,key);
    if(result.filePaths.length>remaining)throw Error('Choose fewer attachments (up to four total).');
    const inputs:ComposerStageInput[]=[];let remainingTotal=remainingBytes;
    for(const p of result.filePaths){if(!/\.(?:png|jpe?g|webp|mp4|mov|webm|wav|mp3)$/i.test(p))throw Error('仅支持本机项目图片、视频、音频；聊天文档直传暂未验证。');const i=composerInbox.readSelectedFile(p,remainingTotal);remainingTotal-=i.bytes.length;inputs.push(i);}
    const made:import('../shared/composerAttachments').ComposerAttachment[]=[];
    try{for(const i of inputs){
      const item=composerInbox.stage(key,i);made.push(item);
      if(item.kind==='image'){try{const img=nativeImage.createFromBuffer(Buffer.from(i.bytes));
        if(!img.isEmpty())item.previewDataUrl=img.resize({width:96}).toDataURL();
        else if(item.mime==='image/webp')item.previewDataUrl='data:'+item.mime+';base64,'+Buffer.from(i.bytes).toString('base64');
        else throw Error('Unable to decode selected image.');
      }catch(e){throw e;}}
    }}catch(e){for(const item of made)try{composerInbox.remove(key,item.id);}catch{/* preserve if storage unavailable */}throw e;}
    return made;
  });
  registerDataIpc('vectrail:composer-stage-attachment',(event,kind:ComposerScopeKind,key:string,input:ComposerStageInput)=>{
    trustDataSender(event);if(typeof input?.name!=='string'||!/\.(?:png|jpe?g|webp|mp4|mov|webm|wav|mp3)$/i.test(input.name))throw Error('仅支持本机项目图片、视频、音频；聊天文档直传暂未验证。');const current=requireAttachmentScope(kind,key),item=composerInbox.stage(current,input);
    if(item.kind==='image'&&item.mime!=='image/webp'){
      try{if(nativeImage.createFromBuffer(Buffer.from(input.bytes)).isEmpty())throw Error('Unable to decode selected image.');}
      catch(e){try{composerInbox.remove(current,item.id);}catch{}throw e;}
    }
    return item;
  });
  registerDataIpc('vectrail:composer-import-attachment',async(event,key:string,id:string)=>{
    trustDataSender(event);assertNoWorkbench();requireAttachmentScope('project',key);
    if(store.isDirty||agentManager.hasWorkspaceLock()||!store.filePath)throw Error('Save the current managed project before importing an attachment.');
    const ref=projectWorkspaces.resolveProject(store.filePath);if(!ref.managed)throw Error('Use a managed project.');
    const [selected]=composerInbox.inspectForTurn(key,[id]);if(selected.attachment.kind==='text')throw Error('Text documents are not editable media.');
    const current=()=>store.filePath===ref.canonicalProjectPath&&!store.isDirty&&!agentManager.hasWorkspaceLock()&&projectWorkspaces.resolveProject(ref.workspaceId).revision===ref.revision;
    const ext=path.extname(selected.attachment.name).toLowerCase(),dest=projectWorkspaces.resolveProjectPath(ref.workspaceId,'Assets/Attachment-'+id+ext);if(!current())throw Error('Project changed');
    attachmentPending=true;let created=false,added=false;
    try{const fd=fs.openSync(dest,'wx',0o600);created=true;try{fs.writeFileSync(fd,selected.bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      const probed=await probeMediaAsset(dest);if(!current()||!Number.isFinite(probed.duration)||probed.duration<=0||selected.attachment.kind==='image'&&probed.kind!=='image'||selected.attachment.kind==='media'&&probed.kind==='image')throw Error('Attachment could not be verified as editable media.');
      const assets=await store.importFiles([dest]);const asset=assets.find(a=>path.resolve(a.path)===path.resolve(dest));if(!asset)throw Error('Attachment import not confirmed');added=true;
      // The source project itself is not auto-saved or applied to timeline.
      try{composerInbox.remove(key,id);}catch{/* actual asset remains; staged bytes retained */}
      return {assetId:asset.id,name:asset.name,status:'imported-unsaved' as const};
    }finally{if(created&&!added&&!store.project.assets.some(a=>path.resolve(a.path)===path.resolve(dest)))try{fs.unlinkSync(dest);}catch{}attachmentPending=false;}
  });
  registerDataIpc('vectrail:composer-remove-attachment',(event,kind:ComposerScopeKind,key:string,id:string)=>{
    trustDataSender(event);return composerInbox.remove(requireAttachmentScope(kind,key),id);
  });
  registerDataIpc('vectrail:agent-send-turn', async (event,input: AgentSendTurnInput) => {
    trustDataSender(event);assertNoWorkbench();await externalOnboardingHost.requireBinding(input.provider,input.model);
    if(input.composerAttachments?.ids.length)throw Error('外置 Agent 聊天附件直传尚未验证。请先导入当前项目素材库，再选择已有素材。');
    if(input.attachments?.length||input.selectedClipIds?.length){
      const win=trustedDataWindow(),file=store.filePath,project=JSON.stringify(store.project);
      if(input.attachments?.some(a=>a.kind==='asset'&&!store.project.assets.some(x=>x.id===a.id)||a.kind==='clip'&&!store.project.clips.some(x=>x.id===a.id))||input.selectedClipIds?.some(id=>!store.project.clips.some(x=>x.id===id)))throw Error('所选素材或片段已变化，请重新选择。');
      const reply=await dialog.showMessageBox(win,{type:'question',title:'确认引用当前工程素材',message:'向 '+input.provider+' · '+(input.model??'')+' 提供所选工程范围的素材引用？',detail:'本次仅引用当前项目的所选素材/片段与作用域内 MCP 工具读取的名称、路径及编辑元数据。不会自动上传原始图片、音视频或历史文档；实际媒体理解或生成需要另行验证/授权。模型可能使用该 Agent 自身额度。',buttons:['取消','确认本次引用'],defaultId:0,cancelId:0});
      if(reply.response!==1)throw Error('已取消本次素材引用；文件、工程与消息输入均保留。');
      trustDataSender(event);assertNoWorkbench();await externalOnboardingHost.requireBinding(input.provider,input.model);
      if(store.filePath!==file||JSON.stringify(store.project)!==project)throw Error('素材范围已变化，请重新选择。');
    }
    return agentManager.sendTurn(input,false,undefined,false,input.prompt,'direct-user-turn');
  });
  // Safe entry point for a future homepage UI. Only the visible editor may
  // call; a single confirmation authorizes at most the selected two turns
  // and the explicitly selected workspace create/brief scope, no fallback.
  const registerWorkbench=(name:string,handler:(...args:any[])=>unknown)=>registerDataIpc('vectrail:workbench-'+name,(event,...args)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw Error('Only editor may control Workbench');
    return handler(...args);
  });
  // Trusted editor-only working-memory mutations. No ledger write/receipt
  // method is exposed as a runtime tool; starts reuse native scope checks.
  registerWorkbench('memory-get',(scope:WorkMemoryScope)=>workMemory.get(scope));
  registerWorkbench('memory-remember',(scope:WorkMemoryScope,expectedVersion:number,goal:string)=>{
    assertNoWorkbench();if(agentManager.hasWorkspaceLock())throw Error('Finish or stop the current edit before changing the goal.');
    return workMemory.remember(scope,expectedVersion,goal);
  });
  registerWorkbench('memory-pause',(scope:WorkMemoryScope,id:string,expectedVersion:number)=>{
    const sid=workMemory.pause(scope,id,expectedVersion),active=workbench?.getActive();
    if(active)return workbench!.stop(active.homeSessionId);
    return agentManager.cancelActiveRun(sid);
  });
  registerWorkbench('memory-continue',async(scope:WorkMemoryScope,id:string,expectedVersion:number)=>{
    assertNoWorkbench();if(agentManager.hasWorkspaceLock()||store.isDirty)throw Error('Save the current project and finish other work first.');
    const task=workMemory.getTask(scope,id,expectedVersion);
    if(scope.kind!=='project'||!task.handoff?.sessionId||!['paused','interrupted','failed'].includes(task.status)||task.attempt>=3)throw Error('Task cannot resume.');
    const session=agentManager.getSession(task.handoff.sessionId);
    if(!session)throw Error('The original director is unavailable.');
    const external=await agentManager.verifyBoundExternalResume(session.id);
    const target=projectWorkspaces.resolveProject(scope.workspaceId);
    if(target.revision!==task.baseRevision||target.canonicalProjectPath!==store.filePath||session.projectKey!==target.canonicalProjectPath)throw Error('Project revision changed. Refresh and create a new task.');
    const result=await dialog.showMessageBox(mainWindow!,{type:'question',title:'确认继续项目任务 / Continue project task',message:'Resume the same project task?',detail:[
      'Project: '+target.displayName,'Model: '+external.providerModel,'Attempt: '+(task.attempt+1)+' / 3',
      'One separately approved external CLI round; actual model requests/charges are provider-owned. No fallback or background retry.',
      'Task: '+task.brief.slice(0,500)
    ].join('\n'),buttons:['取消 / Cancel','确认继续 / Continue'],defaultId:0,cancelId:0});
    if(result.response!==1)return undefined;
    assertNoWorkbench();
    const checked=await agentManager.verifyBoundExternalResume(session.id);if(checked.bindingId!==external.bindingId||checked.recipientFingerprint!==external.recipientFingerprint)throw Error('Original external recipient changed.');
    const prompt=workMemory.prepareResume(scope,id,expectedVersion,session,Boolean(external));
    try{return await agentManager.sendTurn({sessionId:session.id,provider:external.runtimeId,model:external.providerModel,prompt,selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false},false,undefined,false,undefined,'approved-memory-resume');}
    finally{workMemory.cancelReservation();}
  });
  registerWorkbench('create-session',(model:string)=>getWorkbench().createHomeSession(model));
  registerWorkbench('rebind-session',(id:string,modelSelection:string,expectedVersion:number,expectedTargetRevision:number)=>{
    // Includes an in-flight approval gate, specialist turn, draft and backup.
    assertNoWorkbench();return getWorkbench().rebindHomeSession(id,modelSelection,expectedVersion,expectedTargetRevision);
  });
  registerWorkbench('list-sessions',()=>getWorkbench().listHomeSessions());
  registerWorkbench('get-session',(id:string)=>getWorkbench().getHomeSession(id));
  registerWorkbench('get-active',()=>getWorkbench().getActive());
  registerWorkbench('open-saved-view',(input:DetachedProjectViewRequest)=>detachedViews.open(input));
  registerWorkbench('close-saved-view',(homeId:string,viewId:string)=>detachedViews.close(homeId,viewId));
  // Read only; no task authority or new conversation. Existing trusted main-frame gate applies.
  registerWorkbench('task-activity-snapshot',(homeId:string,includeArchived=false)=>{const wb=workbench;if(!wb||typeof homeId!=='string'||homeId.length>200||typeof includeArchived!=='boolean'||!wb.listHomeSessions().some(h=>h.id===homeId))throw Error('Unknown activity conversation');if(!taskActivity)return {operations:[],warning:true};return {operations:taskActivity.journal.snapshot(homeId,{includeArchived}),warning:taskActivity.warning(homeId)};});
  registerWorkbench('get-draft-preview',(taskId:string)=>{const draft=getWorkbench().getDraftPreview(taskId);if(draft)authorizedDraftMedia=draft;return draft;});
  registerWorkbench('get-task',(id:string)=>getWorkbench().getTask(id));
  // Independent read-only UI status peek. Never invokes a model or alters a
  // pending turn/controller. Main-frame admission and home ownership apply.
  registerWorkbench('query-task-status',(homeId:string)=>{if(typeof homeId!=='string'||homeId.length>200)throw Error('Invalid conversation');return getWorkbench().answerTaskStatus(homeId,'开始了吗');});
  registerWorkbench('get-linked-project-session',(homeId:string,workspaceId:string)=>getWorkbench().getLinkedProjectSession(homeId,workspaceId));
  const getWorkbenchPermissions=()=>workbenchPermissions??=new WorkbenchPermissionGate({
    getHome:id=>getWorkbench().getHomeSession(id),
    assertBinding:(_binding,home)=>{if(!home)throw Error('Current external Home conversation is required.');getWorkbench().assertExecutableHome(home.id);},
    resolveWorkspace:id=>projectWorkspaces.resolveProject(id),
    reportAuthorization:(id,pending)=>getWorkbench().reportAuthorization(id,pending),
    isIdle:()=>workbenchHostIdle()&&!getWorkbench().isBusy()&&!specialistWorkbench?.isBusy(),
    approve:async card=>{
      if(!mainWindow||mainWindow.isDestroyed()||!mainWindow.isVisible())return false;
      const labels={create:'仅新建一个项目（不写稿、不剪辑）',rename:'仅修改该项目显示名称（不移动文件、不剪辑）',brief:'仅在指定项目新建一份简稿（不启动剪辑）',handoff:'仅交给指定项目导演执行一个剪辑回合（草稿需审阅）','reference-import':'仅导入本轮明确提供的链接（解析与下载另行确认）'};
      const detail=['操作：'+labels[card.scope],...(card.scope==='rename'?['原名：'+card.projectName,'新名：'+card.renameTo,'目标版本：'+card.revision]:['供应商：'+card.providerId,'模型：'+card.model]),'范围：'+(card.projectName??'默认项目目录中的一个新项目'),
        card.scope==='rename'?'只改显示名称，不调用模型、不移动目录或素材。':card.scope==='handoff'?'确认后直接派发一次导演任务，不额外调用总Agent；导演回合可能包含多次模型请求，实际计费以供应商为准。':'最多 '+card.maxTurns+' 个模型回合；每回合可能包含多次工具请求，实际计费以供应商为准。','不切换供应商，不自动重试。',...(card.scope==='handoff'?['目标版本：'+card.revision,'外部 Agent 的模型请求次数无法由 Vectrail 精确控制；作用域、工具权限和任务时间受到限制，不自动重试。']:[]),...(card.creativeIntake?['项目已准备：'+card.creativeIntake.assetIds.length+' 个已保存素材；原文件未改。','模型可使用项目素材的元数据，不自动发送图片/音视频原始字节或本地文档内容。']:[]),...(card.proposal?['自动模式仅完成了只读理解，尚未执行。','拟执行：'+card.proposal,'目标版本：'+(card.revision??'新工程')]:[]),'请求：'+card.prompt].join('\n');
      const result=await dialog.showMessageBox(mainWindow,{type:'question',title:'确认工作台操作',message:labels[card.scope],detail,buttons:['取消','确认本次范围'],defaultId:0,cancelId:0});
      return result.response===1;
    },
    createDirect:(home,prompt,name)=>getWorkbench().createDirectProject(home,prompt,name),
    resolveRenameTarget:name=>resolveWorkspaceRenameTarget(projectWorkspaces,name),
    renameDirect:(home,prompt,grant)=>getWorkbench().renameDirectProject(home,prompt,grant,()=>{
      // The trusted send IPC already owns a normal writer admission. Retain
      // the editor/Director/backup exclusions; this one Home gate is active.
      if(!workbenchHostIdle()||specialistWorkbench?.isBusy()||dataWriteLease.busy||dataWriteLease.writesSealed)throw Error('Project or data writer busy');
    },ref=>{if(store.filePath){const live=path.resolve(store.filePath),saved=path.resolve(ref.canonicalProjectPath);
      if(process.platform==='win32'?live.toLowerCase()===saved.toLowerCase():live===saved)store.adoptWorkspaceMetadata({id:ref.workspaceId,name:ref.displayName,...(ref.managed?{layoutVersion:1 as const}:{})});}}),
    prepareCreativeIntake:(home,prompt,operationId,selection,current)=>{
      if(getWorkbench().listHomeSessions()[0]?.id!==home.id)throw Error('仅当前小 V 会话可准备附件。');
      if(selection)requireAttachmentScope('home',selection.scopeKey);
      const entries=selection?composerInbox.inspectForTurn(selection.scopeKey,selection.ids):[];
      if(entries.some(e=>e.attachment.kind==='text'))throw Error('外置 Agent 仅支持本机媒体素材准备；文本附件不会发送。');
      return getWorkbench().prepareCreativeIntake(home,prompt,operationId,entries,current,()=>{if(selection){requireAttachmentScope('home',selection.scopeKey);const fresh=composerInbox.inspectForTurn(selection.scopeKey,selection.ids);if(fresh.length!==entries.length||fresh.some((e,i)=>!e.bytes.equals(entries[i]!.bytes)||JSON.stringify(e.attachment)!==JSON.stringify(entries[i]!.attachment)))throw Error('附件内容已变化；已保存项目保留。');composerInbox.claimForTurn(selection.scopeKey,selection.ids);}});
    },
    intakeWaiting:(id,receipt)=>getWorkbench().intakeWaiting(id,receipt),
    abandonCreativeIntake:(id,receipt)=>getWorkbench().abandonCreativeIntake(id,receipt),
    prepareTextAttachments:async(home,_input,_current)=>{getWorkbench().assertExecutableHome(home.id);throw Error('External model text attachment authorization is not yet connected. Local media intake is available; no file text was sent.');},
    statusReply:(id,prompt)=>getWorkbench().answerTaskStatus(id,prompt)??answerSavedWorkspaceQuery(projectWorkspaces,id,prompt),
    notify:(id,requestId,kind,anchor)=>getWorkbench().publishNotice(id,requestId,kind,anchor),
    run:input=>getWorkbench().run(input)
  });
  // Local environment requests work even before a model is configured. This
  // trusted UI route owns exclusive profile admission, not a normal nested
  // registerDataIpc writer, and never invokes the model or accepts tool grants.
  const homeEnvironment=new HomeEnvironmentAction({
    currentHomeId:()=>getWorkbench().listHomeSessions().find(h=>h.runtime==='external'&&!h.readOnly)?.id,
    current:()=>!!mainWindow&&!mainWindow.isDestroyed()&&mainWindow.isVisible()&&!closeWaiting,
    acquire:()=>dataWriteLease.acquireExclusive(proveDataWritesIdle),
    doctor:()=>dependencyManager.runDoctor(),
    systemPresent:()=>!!findOnPath('ffmpeg')&&!!findOnPath('ffprobe'),
    sources:()=>listSourceCandidates(),
    approve:async card=>{
      if(!mainWindow||mainWindow.isDestroyed()||!mainWindow.isVisible())return false;
      const system=card.kind==='system';
      const result=await dialog.showMessageBox(mainWindow,{type:'question',title:'确认剪辑环境配置',message:system?'切换至本机 PATH 中已安装的 FFmpeg？':'安装 Gyan FFmpeg '+card.version+'？',detail:system?'应用将更改 Vectrail 的 FFmpeg 指向，不安装或覆盖系统软件。执行后复测 FFmpeg、FFprobe 和 drawtext；不会调用模型。':'平台：'+card.platform+'。来源：官方 Gyan（固定版本、SHA-256 校验），下载约 '+Math.ceil(card.bytes/(1024*1024))+' MB，到 Vectrail 应用内管理目录。仅安装 FFmpeg/FFprobe，不安装其他依赖，不调用模型；不会自动重试或改用其他来源。',buttons:['取消','确认本次配置'],cancelId:0,defaultId:0});
      return result.response===1;
    },
    install:source=>dependencyManager.installFromSource(source,ev=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:deps-progress',ev);if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:workbench-environment-progress',{stage:ev.stage,percent:ev.percent});}),
    record:(id,prompt,summary)=>getWorkbench().recordLocalEnvironmentMessage(id,prompt,summary)
  });
  ipcMain.handle('vectrail:workbench-environment-message',(event,input:HomeEnvironmentMessage)=>{
    assertEditor(event);if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw Error('Only editor may control Workbench');
    return homeEnvironment.send(input);
  });
  registerWorkbench('send',(input:WorkbenchRequest)=>{
    if(input?.mode==='reference-import'&&(typeof input.prompt!=='string'||!extractUserSourceUrls(input.prompt).length))throw Error('请输入本轮明确授权的 HTTPS 链接');
    return getWorkbenchPermissions().submit(input);
  });
  registerWorkbench('review',(taskId:string,decision:'commit'|'commit-save'|'discard')=>{if(decision!=='commit'&&decision!=='commit-save'&&decision!=='discard')throw Error('Invalid review decision');return getWorkbench().review(taskId,decision);});
  registerWorkbench('stop',(sessionId:string)=>workbenchPermissions?.revoke(sessionId)||getWorkbench().stop(sessionId));
  // Separate manual group and director's bounded consultations; no automatic paid launch.
  // Shares the same main process resource lease.
  const getSpecialists=()=>{
    if(specialistWorkbench)return specialistWorkbench;
    const idle=()=>workbenchHostIdle()&&!workbench?.isBusy()&&!workbenchPermissions?.isPending();
    specialistWorkbench=new SpecialistWorkbench(store,projectWorkspaces,agentManager,{
      isIdle:idle,
      acquire:()=>{if(!idle())throw Error('Another edit is active');workbenchLease=true;return()=>{workbenchLease=false;};},
      approve:async(input,binding,consultation)=>{
        const visible=()=>!!mainWindow&&!mainWindow.isDestroyed()&&mainWindow.isVisible();
        if(!visible())return false;
        const target=projectWorkspaces.resolveProject(input.workspaceId);
        if(consultation&&input.directorSessionId){
          const labels={subtitle:'字幕',audio:'音频',motion:'动效',material:'素材'};
          const detail=['专项：'+input.roles.map(r=>labels[r]).join('、'),'模型：'+binding.model+' · '+binding.providerId,'范围：'+target.displayName+' · '+input.clipIds.length+' 个片段 / '+input.assetIds.length+' 个素材','最多 '+input.roles.length+' 个专项。'+(agentManager.getExternalRuntime()?'每项只授予两种限次工具与90秒时限；外部CLI实际模型请求/额度由供应商计算。':'每个最多 12 次模型请求（可能产生供应商费用）。'),'仅提交提案；无自动重试、无切换供应商。'].join('\n');
          const clipDetails=input.clipIds.map(id=>{const c=store.project.clips.find(x=>x.id===id)!;return c.kind+' · '+c.id+' · '+c.start.toFixed(2)+'–'+(c.start+c.duration).toFixed(2)+' s';});
          const assetDetails=input.assetIds.map(id=>{const a=store.project.assets.find(x=>x.id===id)!;return (a.name||a.id).replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,100)+' · '+a.kind;});
          return agentManager.requestSpecialistApproval(input.directorSessionId,detail,consultation.signal,visible,[...clipDetails,...assetDetails].join('\n'));
        }
        const choice=await dialog.showMessageBox(mainWindow!,{type:'warning',title:'确认专项协作',message:'是否启动本次专项协作？',defaultId:0,cancelId:0,buttons:['取消','开始协作'],
          detail:['项目：'+target.displayName,'模型：'+binding.model+' · '+binding.providerId,'专项：'+input.roles.join('、')+' · '+input.clipIds.length+' 个片段 / '+input.assetIds.length+' 个素材',
            '最多 '+input.maxParallel+' 个并行、'+input.maxTasks+' 个专项。'+(agentManager.getExternalRuntime()?'每项只授予两种限次工具与90秒时限；外部CLI实际模型请求/额度由供应商计算。':'每个最多 12 次模型请求（供应商可能收费）。'),
            '不自动重试、不切换供应商；草稿仍需审阅。'].join('\n')});
        return choice.response===1;
      }
    },getCacheDir('SpecialistWorkbench'),agentManager.getExternalRuntime());
    specialistWorkbench.onEvent(event=>{try{if(event.type==='group')workMemory.specialist(event.record);else if(event.type==='timeline')workMemory.specialistTimeline(event.groupId,event.event);}catch{console.warn('Specialist result preserved; work memory could not record it.');}if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('vectrail:specialist-event',event);});
    return specialistWorkbench;
  };
  agentManager.setSpecialistConsultation(async(session,args,signal,isCurrent,inherited)=>{
    const target=projectWorkspaces.resolveProject(store.filePath!);const ext=agentManager.getExternalBinding(session.id);
    const binding=ext?{providerId:ext.runtimeId,model:ext.providerModel,revision:ext.configGeneration}:undefined;
    if(!binding||!target.managed||!isCurrent()||signal.aborted||Object.keys(args).some(k=>!['roles','clip_ids','asset_ids','brief'].includes(k))||!Array.isArray(args.roles)||!Array.isArray(args.clip_ids)||!Array.isArray(args.asset_ids)||typeof args.brief!=='string'||args.brief.length>1000)throw Error('Invalid specialist consultation');
    const result=await getSpecialists().consult({workspaceId:target.workspaceId,revision:target.revision,model:binding.model,directorSessionId:session.id,roles:args.roles,clipIds:args.clip_ids,assetIds:args.asset_ids,visualBrief:args.brief,userBrief:args.brief.replace(/[\p{Cc}\p{Cf}]/gu,' '),maxParallel:Math.min(2,args.roles.length),maxTasks:args.roles.length},binding,signal,isCurrent,inherited);
    return [{type:'text',text:JSON.stringify(result)}];
  });
  const registerSpecialist=(name:string,handler:(...args:any[])=>unknown)=>registerDataIpc('vectrail:specialist-'+name,(event,...args)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw Error('Only editor may control specialist group');
    if(name==='start'&&!externalOnboardingHost.activeBinding())throw Error('请先连接并实际验证外部 Agent。');
    return handler(...args);
  });
  registerSpecialist('start',(input:SpecialistRequest)=>getSpecialists().start(input));
  registerSpecialist('list',(workspaceId:string)=>getSpecialists().list(workspaceId));
  registerSpecialist('get-active',()=>getSpecialists().getActive());
  registerSpecialist('get-preview',(groupId:string)=>{const draft=getSpecialists().getPreview(groupId);if(draft)authorizedDraftMedia=draft;return draft;});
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

  registerDataIpc('vectrail:agent-cancel-run', (_e, sessionId?: string) =>
    agentManager.cancelActiveRun(sessionId)
  );
  registerDataIpc(
    'vectrail:agent-resolve-approval',
    (event, sessionId: string, requestId: string, decision: AgentApprovalDecision) => {
      trustDataSender(event);return agentManager.resolveApproval(sessionId, requestId, decision);
    }
  );
  registerDataIpc('vectrail:agent-restore-partial',async(event,sessionId:string)=>{if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)throw Error('Only editor may restore a local checkpoint');assertNoWorkbench();return agentManager.restorePartialDraft(sessionId);});
  registerDataIpc('vectrail:agent-commit-save-draft', (_e, sessionId:string) => {assertNoWorkbench();return {...agentManager.commitAndSaveDraft(sessionId),snapshot:store.snapshot()};});
  registerDataIpc('vectrail:agent-commit-draft', (_e, sessionId: string) => {assertNoWorkbench();return {...agentManager.commitDraft(sessionId),snapshot:store.snapshot()};});
  registerDataIpc('vectrail:agent-discard-draft', (_e, sessionId: string) => {assertNoWorkbench();return {...agentManager.discardDraft(sessionId),snapshot:store.snapshot()};});
  registerDataIpc('vectrail:auto-edit', async () => {
    assertNoWorkbench();
    await callMCPTool('auto_edit', {}, store, 'Vectrail');
  });
  registerDataIpc('vectrail:transcribe-asset', async (_e, assetID: string, language?: string) => {
    return store.transcribeAsset(assetID, language);
  });
  registerDataIpc('vectrail:whisper-status', async (): Promise<WhisperStatus> => {
    return getWhisperStatus();
  });
  registerDataIpc('vectrail:download-whisper', async (_e, size: 'tiny' | 'base' = 'tiny') => {
    return downloadWhisperModel(size);
  });
  registerDataIpc('vectrail:ffmpeg-status', async (): Promise<FfmpegStatus> => {
    return getFfmpegStatus();
  });
  registerDataIpc('vectrail:install-ffmpeg', async () => {
    return installFfmpegWithWinget();
  });
  registerDataIpc('vectrail:deps-doctor', () => dependencyManager.runDoctor());
  registerDataIpc('vectrail:deps-probe-speed', () => dependencyManager.probeSourcesSpeed());
  registerDataIpc('vectrail:deps-install', (_e, sourceId: DependencySourceId) =>
    dependencyManager.installFromSource(sourceId, (ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('vectrail:deps-progress', ev);
      }
    })
  );
  registerDataIpc('vectrail:deps-cancel', () => dependencyManager.cancelInstall());
  registerDataIpc('vectrail:deps-use-system', () => dependencyManager.useSystemFfmpeg());
  registerDataIpc('vectrail:deps-import-offline', async (_e, localPath?: string) => {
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
  registerDataIpc('vectrail:deps-import-offline-dir', async () => {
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
  // Main renderer only, fixed harmless preference keys. Sync read once at
  // renderer boot and sync flush on unload; ordinary batched writes are async.
  const trustedPreferences=(event:Electron.IpcMainEvent|Electron.IpcMainInvokeEvent)=>!!mainWindow&&!mainWindow.isDestroyed()&&event.sender===mainWindow.webContents&&event.senderFrame===mainWindow.webContents.mainFrame;
  registerDataEvent('vectrail:ui-preferences-read',event=>{
    event.returnValue=trustedPreferences(event)?readUiPreferences():{ok:false,message:'Preference access denied.'};
  });
  registerDataIpc('vectrail:ui-preferences-patch',(event,patch:unknown)=>trustedPreferences(event)?patchUiPreferences(patch):{ok:false,message:'Preference access denied.'});
  registerDataEvent('vectrail:ui-preferences-flush',(event,patch:unknown)=>{
    event.returnValue=trustedPreferences(event)?patchUiPreferences(patch):{ok:false,message:'Preference access denied.'};
  });
  registerDataIpc('vectrail:get-shortcuts', () => loadSavedShortcuts());
  registerDataIpc('vectrail:save-shortcuts', (_e, map: Record<string, string>) => {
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
  registerDataIpc('vectrail:get-cloud-ai', () => redactCloud(getCloudAiConfig()));
  registerDataIpc('vectrail:provider-list', () => listProviders());
  registerDataIpc('vectrail:provider-unlock', (event,id:string) => {trustDataSender(event);assertNoWorkbench();return unlockNativeProvider(id);});
  registerDataIpc('vectrail:provider-models', (e,draft:ProviderDraft,requestId:string) => {
    if(!mainWindow||e.sender!==mainWindow.webContents||e.senderFrame!==mainWindow.webContents.mainFrame) throw Error('Only the editor can request model catalogs.');
    return listProviderModels(draft,requestId);
  });
  registerDataIpc('vectrail:provider-models-cancel', (e,requestId:string) => {
    if(!mainWindow||e.sender!==mainWindow.webContents||e.senderFrame!==mainWindow.webContents.mainFrame) throw Error('Only the editor can cancel model catalogs.');
    return cancelProviderModels(requestId);
  });
  registerDataIpc('vectrail:provider-save', (_e, draft: ProviderDraft) => saveProvider(draft));
  registerDataIpc('vectrail:provider-delete', (_e, id: string) => deleteProvider(id));
  registerDataIpc('vectrail:provider-select', (_e, id: string, model: string) => selectProvider(id, model));
  registerDataIpc('vectrail:provider-test',(event)=>{trustDataSender(event);return {ok:false,message:'旧内置 Agent 模型测试已停用。请在外置 Agent 设置中明确授权实际连接测试。'};});
  registerDataIpc('vectrail:save-cloud-ai', (_e, cfg: Partial<CloudAiConfig>) => redactCloud(saveCloudAiConfig({ asrProvider: cfg.asrProvider, asrModel: cfg.asrModel, asrBaseUrl: cfg.asrBaseUrl, asrApiKey: cfg.asrApiKey })));
  registerDataIpc('vectrail:test-cloud-ai', () => { throw new Error('Use the explicit Native Agent provider connection test.'); });
  registerDataIpc('vectrail:get-auto-save', () => getAutoSaveEnabled());
  registerDataIpc('vectrail:set-auto-save', (_e, enabled: boolean) => setAutoSaveEnabled(enabled));
  registerDataIpc('vectrail:check-updates', () => checkForAppUpdates(app.getVersion()));
  registerDataIpc('vectrail:open-external', (_e, url: string) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
  });
  registerDataIpc('vectrail:list-plugins', () => pluginManager.list());
  registerDataIpc('vectrail:set-plugin-enabled', (_e, pluginId: string, enabled: boolean) =>
    pluginManager.setEnabled(pluginId, enabled)
  );
  // Device reads / LAN listening require the visible editor's explicit UI invocation.
  const registerIos = (name:string,handler:(...args:any[])=>unknown)=>registerDataIpc('vectrail:ios-'+name,(event,...args)=>{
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
  registerDataIpc('vectrail:dji-get-state', () => djiPlugin.snapshot());
  registerDataIpc('vectrail:dji-refresh-env', () => djiPlugin.refreshEnvironment());
  registerDataIpc('vectrail:dji-install-bleak', () => djiPlugin.installBleakDependency());
  registerDataIpc('vectrail:dji-scan', (_e, includeSimulated = false) => djiPlugin.scanCameras(includeSimulated));
  registerDataIpc('vectrail:dji-connect', (_e, cameraId: string) => djiPlugin.connectCamera(cameraId));
  registerDataIpc('vectrail:dji-connect-wifi', (_e, port = 9004, cameraIp = '192.168.2.1') =>
    djiPlugin.connectDirectWifi(port, cameraIp)
  );
  registerDataIpc('vectrail:dji-refresh-media', () => djiPlugin.refreshMedia());
  registerDataIpc('vectrail:dji-disconnect', () => djiPlugin.disconnectCamera());
  registerDataIpc('vectrail:dji-enqueue-downloads', (_e, mediaIds: string[]) => djiPlugin.enqueueDownloads(mediaIds));
  registerDataIpc('vectrail:dji-cancel-download', (_e, taskId: string) => djiPlugin.cancelDownload(taskId));
  registerDataIpc('vectrail:dji-retry-download', (_e, taskId: string) => djiPlugin.retryDownload(taskId));
  registerDataIpc('vectrail:dji-clear-downloads', () => djiPlugin.clearFinishedDownloads());
  registerDataIpc('vectrail:dji-update-settings', (_e, patch: Partial<DjiPluginSettings>) =>
    djiPlugin.updateSettings(patch)
  );
  registerDataIpc('vectrail:dji-pick-download-dir', async () => {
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
  registerDataIpc('vectrail:dji-list-usb', () => djiPlugin.listUsbVolumes());
  registerDataIpc('vectrail:dji-import-usb', (_e, fileIds: string[]) => djiPlugin.importUsbFiles(fileIds));
  registerDataIpc('vectrail:dji-cancel-usb', (_e, taskId: string) => djiPlugin.cancelUsbImport(taskId));
  registerDataIpc('vectrail:dji-clear-usb', () => djiPlugin.clearFinishedUsbImports());
  registerDataIpc('vectrail:media-import-health', () => mediaImportPlugin.healthCheck());
  registerDataIpc('vectrail:media-import-resolve', async (_e, input: string) => {const id=remotePreview.begin();const result=await mediaImportPlugin.resolveLink(input);remotePreview.complete(id,result.formats.map(f=>f.url));return result;});
  registerDataIpc('vectrail:media-import-resolved', (_e, media: VideoImportMedia, formatId: string) =>
    mediaImportPlugin.importResolved(media, formatId)
  );
  registerDataIpc('vectrail:media-import-links', (_e, input: string, formatId?: string) =>
    mediaImportPlugin.importLinks(input, formatId)
  );
  registerDataIpc('vectrail:media-import-tasks', () => mediaImportPlugin.listTasks());
  registerDataIpc('vectrail:media-import-cancel', (_e, taskId: string) => {
    mediaImportPlugin.cancelTask(taskId);
    return mediaImportPlugin.listTasks();
  });
  registerDataIpc('vectrail:media-import-retry', (_e, taskId: string) => mediaImportPlugin.retryTask(taskId));
  registerDataIpc('vectrail:media-import-clear', () => {
    mediaImportPlugin.clearFinishedTasks();
    return mediaImportPlugin.listTasks();
  });
  registerDataIpc('vectrail:media-import-settings-get', () => mediaImportPlugin.getSettings());
  registerDataIpc('vectrail:media-import-settings-save', (_e, patch: Partial<MediaImportPluginSettings>) =>
    mediaImportPlugin.saveSettings(patch)
  );
  registerDataIpc('vectrail:media-import-logs', () => mediaImportPlugin.getLogs());
  registerDataIpc('vectrail:media-import-logs-clear', () => mediaImportPlugin.clearLogs());
  registerDataIpc('vectrail:media-import-install-dtk', () => mediaImportPlugin.installDtkDependencies());
  registerDataIpc('vectrail:media-import-update-ytdlp', () => mediaImportPlugin.updateYtDlp());
  registerDataIpc('vectrail:media-import-pick-cookies', async () => {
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
  registerDataIpc('vectrail:media-import-pick-dir', async () => {
    if (!mainWindow) return mediaImportPlugin.getSettings();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Media Import Download Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return mediaImportPlugin.getSettings();
    return mediaImportPlugin.saveSettings({ downloadDir: res.filePaths[0] });
  });
  registerDataIpc('vectrail:list-user-templates', () => listUserTemplates());
  registerDataIpc('vectrail:save-user-template', (_e, raw: unknown) => saveUserTemplate(raw));
  registerDataIpc('vectrail:delete-user-template', (_e, id: string) => deleteUserTemplate(id));
  registerDataIpc('vectrail:export-user-templates-dialog', async () => {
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
  registerDataIpc('vectrail:import-user-templates-dialog', async () => {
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
  registerDataIpc('vectrail:apply-reference-tutorial-full', (_e, options: ReferenceTutorialFullInput) => applyReferenceTutorialFull(store, options));
  registerDataIpc('vectrail:apply-reference-tool', (_e, options: ReferenceToolInput) => applyReferenceTool(store, options));
  registerDataIpc('vectrail:preview-reference-sound', (_e, sound: ReferenceSound) => previewReferenceSound(sound));
  registerDataIpc('vectrail:apply-zhou-reference', (_e, options: ZhouReferenceOptions) => applyZhouReference(store, options));
  registerDataIpc('vectrail:preview-zhou-backdrop', (_e, options: ZhouReferenceOptions) => {
    const { width, height } = store.project;
    const k = Math.min(1, 480 / Math.max(width, height));
    return previewZhouBackdrop(Math.max(2, Math.round(width * k)), Math.max(2, Math.round(height * k)), options).toString('base64');
  });
  registerDataIpc('vectrail:apply-reference-pointer', (_e, options: ReferencePointerOptions) => applyReferencePointer(store, options));
  registerDataIpc('vectrail:apply-reference-title', (_e, options: ReferenceTitleOptions) => applyReferenceTitle(store, options));
  registerDataIpc('vectrail:preview-reference-grid', (_e, grid: ReferenceGrid, time?: number) => {
    const { width, height } = store.project;
    const k = Math.min(1, 480 / Math.max(width, height));
    return referenceGridPng(Math.max(2, Math.round(width * k)), Math.max(2, Math.round(height * k)), grid, Number.isFinite(time) ? time : 0).toString('base64');
  });
  registerDataIpc('vectrail:place-reference-grid', (_e, grid: ReferenceGrid, duration: number, name: string, updateClipId?: string) =>
    placeReferenceGrid(store, grid, duration, typeof name === 'string' ? name : 'Grid',
      typeof updateClipId === 'string' ? updateClipId : undefined));
  registerDataIpc('vectrail:preview-open-design-motion', (_e, settings: OpenDesignClipSettings) => previewOpenDesignMotion(store, settings));
  registerDataIpc('vectrail:open-design-preview-document', (_e, settings: OpenDesignClipSettings) => openDesignPreviewDocument(store, settings));
  registerDataIpc('vectrail:apply-editing-resource', async (_e, args: Record<string, unknown>, zh?:boolean) => {
    const result=await applyEditingResource(store,args,zh===true);
    return {snapshot:store.snapshot(),clipId:result.clip_id};
  });
  registerDataIpc('vectrail:render-open-design-motion', (_e, settings: OpenDesignClipSettings, options?: { start?: number; replaceClipId?: string }) => placeOpenDesignMotion(store, settings, options));
  registerDataIpc('vectrail:preview-code-motion', async (_e, spec: CodeMotionSpec) => {
    const p = store.project;
    return previewCodeMotionFrames({
      ...spec,
      width: spec.width ?? p.width,
      height: spec.height ?? p.height,
      fps: spec.fps ?? p.fps,
    });
  });
  registerDataIpc(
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
  registerDataEvent('vectrail:win-minimize', () => mainWindow?.minimize());
  registerDataEvent('vectrail:win-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  registerDataEvent('vectrail:win-close', () => mainWindow?.close());
}
