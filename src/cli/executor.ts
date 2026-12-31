import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { ProjectStore } from '../main/state';
import { callMCPTool, MCPContentBlock, MCP_TOOL_DEFINITIONS } from '../main/mcp/tools';
import { isToolAvailable } from '../main/mcp/pluginToolGate';
import { discoverEditingResources, getEditingResource } from '../main/mcp/resourceTools';
import { readMcpBatchFailure } from '../main/mcp/batchOutcome';
import { FFMPEG_BIN, FFPROBE_BIN, getFfmpegStatus } from '../main/engine/ffmpeg';
import { resolveThreeBundlePath } from '../main/engine/threeRuntime';
import { DependencyManager, listSourceCandidates } from '../main/engine/dependencyManager';
import type { DependencySourceId } from '../shared/dependencyTypes';
import { buildFcpxml, exportJianyingDraft } from '../main/engine/nleExport';
import { buildAssCaptionsDocument, buildCaptionBlocks, buildSrtCaptionsDocument } from '../shared/captions';
import { clipEnd, clipName, computeExportRenderSize, projectDuration, trackLabel } from '../shared/project';
import type { ExportSettings } from '../shared/types';

const execFileAsync = promisify(execFile);

export interface CliExecutionContext {
  store: ProjectStore;
  getRevision: () => number;
  getReviewUrl?: () => string | undefined;
  onBeforeBindProject?: (targetPath: string) => void;
  onProjectBound?: (targetPath: string) => void;
}

export interface CliExecutionResult {
  data: Record<string, unknown>;
  activity?: {
    command: string;
    summary: string;
    clipId?: string;
  };
}

function findElectronBinaryForCodeMotion(): string | undefined {
  const exe = process.platform === 'win32' ? 'electron.exe' : 'electron';
  const candidates = [
    path.resolve(process.cwd(), 'node_modules', 'electron', 'dist', exe),
    path.resolve(__dirname, '../../node_modules/electron/dist', exe),
    path.resolve(__dirname, '../../../node_modules/electron/dist', exe),
  ];
  return candidates.find((c) => fs.existsSync(c));
}

export function resolveDistDir(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../../dist'),
    path.resolve(process.cwd(), 'dist'),
  ];
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));
}

export async function inspectRuntimeEnvironment(): Promise<Record<string, unknown>> {
  const ffmpeg = await getFfmpegStatus();
  const electronBinary = findElectronBinaryForCodeMotion();
  const threeBundle = resolveThreeBundlePath();
  const distDir = resolveDistDir();
  const doctor = await new DependencyManager().runDoctor();
  return {
    nodeVersion: process.version,
    platform: process.platform,
    ffmpeg,
    ffprobePath: FFPROBE_BIN,
    codeMotion: {
      ready: Boolean(ffmpeg.available && electronBinary && threeBundle),
      electronBinary: electronBinary ?? null,
      threeRuntimeBundle: threeBundle ?? null,
      requiresDesktopWindow: false,
    },
    reviewWebUi: {
      ready: Boolean(distDir),
      distDir: distDir ?? null,
    },
    doctor,
  };
}

function parseMcpBlocks(blocks: MCPContentBlock[], toolName: string): {
  parsed: unknown;
  text: string;
  images: Array<{ mimeType: string; data: string }>;
} {
  const textParts = blocks
    .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
    .map((b) => b.text);
  const text = textParts.join('\n').trim();
  const images = blocks
    .filter((b): b is { type: 'image'; data: string; mimeType: string } => b.type === 'image')
    .map((b) => ({ mimeType: b.mimeType, data: b.data }));
  const batchFailure = readMcpBatchFailure(toolName, text);
  if (batchFailure) {
    throw new Error(batchFailure);
  }
  let parsed: unknown = text;
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return { parsed, text, images };
}

async function probeExportedFile(filePath: string): Promise<Record<string, unknown> | undefined> {
  if (!fs.existsSync(filePath)) return undefined;
  const stat = fs.statSync(filePath);
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath],
      { windowsHide: true, timeout: 15000 }
    );
    const raw = JSON.parse(stdout) as {
      format?: { format_name?: string; duration?: string; size?: string; bit_rate?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        r_frame_rate?: string;
        sample_rate?: string;
        channels?: number;
      }>;
    };
    return {
      sizeBytes: stat.size,
      formatName: raw.format?.format_name,
      durationSec: raw.format?.duration ? Number(raw.format.duration) : undefined,
      streams: (raw.streams ?? []).map((s) => ({
        type: s.codec_type,
        codec: s.codec_name,
        ...(s.width ? { width: s.width, height: s.height } : {}),
        ...(s.r_frame_rate ? { frameRate: s.r_frame_rate } : {}),
        ...(s.sample_rate ? { sampleRate: Number(s.sample_rate), channels: s.channels } : {}),
      })),
    };
  } catch {
    return { sizeBytes: stat.size };
  }
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function buildCliHelpData(): Record<string, unknown> {
  return {
    name: 'vectrail',
    version: '1.4.0-cli',
    description: 'Vectrail headless CLI + loopback live-review daemon for AI agents',
    reviewWorkflow: [
      '1. vectrail serve --create demo.vectrail   (starts local daemon + prints localhost reviewUrl)',
      '2. Open reviewUrl in Codex built-in browser panel (live SSE updates, zero refresh needed)',
      '3. vectrail import <media...>              (imports media via existing ProjectStore + FFmpeg)',
      '4. vectrail apply tool split_clip ...      (or vectrail cut / apply resource <id>)',
      '5. vectrail export --out out.mp4           (exports via FFmpeg ExportManager and probes output)',
      '6. vectrail undo                           (reverts last edit; browser updates live via SSE)',
      '7. vectrail stop                           (shuts down daemon cleanly with zero orphan processes)',
    ],
    commands: {
      help: 'Show structured JSON CLI help',
      serve: 'Start local loopback review & single-writer daemon (--project, --create, --port, --runtime-dir, --foreground)',
      status: 'Show daemon status, revision, reviewUrl, and FFmpeg/CodeMotion readiness',
      stop: 'Gracefully stop the running daemon and release project lock',
      new: 'Create/reset a project (--path, --width, --height, --fps)',
      open: 'Open an existing .vectrail project (--path)',
      list: 'List tools | resources | resource | templates | looks | skills | media | clips | tracks | history | exports',
      inspect: 'Inspect project | snapshot | clip | frame | strip | history | exports | missing | env',
      import: 'Import media file(s) or folder into active project (reuses import_media)',
      cut: 'Split a clip at timeline time (--clip <id> --time <sec>)',
      apply: 'Execute any MCP tool (apply tool <name> --args <json>) or editing resource (apply resource <id> --params <json>)',
      undo: 'Undo last N edits (--steps <n> | --to <index>)',
      redo: 'Redo last N undone edits (--steps <n>)',
      save: 'Save project to .vectrail file (--path)',
      relink: 'Relink missing media (--asset <id> --path <file> | --search-dir <dir>)',
      pack: 'Export portable project bundle with copied media (--out <dir>)',
      recover: 'Inspect/restore/discard unsaved recovery snapshot (status | restore | discard)',
      doctor: 'Run unified cross-platform dependency doctor (--probe)',
      deps: 'Manage dependencies (list | probe | install --source <id> | import --path <zip-or-dir> | use-system)',
      export: 'Export video/audio/fcpxml/jianying/srt/ass (--out, --format, --shape, --height, --codec, --quality, --wait)',
    },
    mcpToolsCount: MCP_TOOL_DEFINITIONS.length,
  };
}

export async function executeCliCommand(
  ctx: CliExecutionContext,
  command: string,
  params: Record<string, unknown> = {}
): Promise<CliExecutionResult> {
  const { store } = ctx;
  const cmd = command.trim().toLowerCase();

  if (cmd === 'help') {
    return { data: buildCliHelpData() };
  }

  if (cmd === 'env') {
    return { data: await inspectRuntimeEnvironment() };
  }

  if (cmd === 'doctor') {
    const dm = new DependencyManager();
    const report = await dm.runDoctor();
    const speed = params.probe === true ? await dm.probeSourcesSpeed() : undefined;
    return { data: { target: 'doctor', report, ...(speed ? { sourceSpeeds: speed } : {}) } };
  }

  if (cmd === 'deps') {
    const dm = new DependencyManager();
    const action = String(params.action ?? 'list').toLowerCase();
    if (action === 'list') {
      return { data: { target: 'deps', action, sources: listSourceCandidates() } };
    }
    if (action === 'probe') {
      const speeds = await dm.probeSourcesSpeed();
      return { data: { target: 'deps', action, speeds } };
    }
    if (action === 'use-system') {
      const report = await dm.useSystemFfmpeg();
      return { data: { target: 'deps', action, report } };
    }
    if (action === 'import') {
      const localPath = String(params.path ?? '').trim();
      if (!localPath) throw new Error('deps import requires --path <zip-or-dir>');
      const res = await dm.importOfflineFfmpeg(localPath);
      if (!res.ok) throw new Error(res.message);
      return { data: { target: 'deps', action, result: res } };
    }
    if (action === 'install') {
      const sourceId = String(params.source ?? '').trim() as DependencySourceId;
      if (!sourceId) throw new Error('deps install requires --source <sourceId>');
      const res = await dm.installFromSource(sourceId);
      if (!res.ok) throw new Error(res.message);
      return { data: { target: 'deps', action, result: res } };
    }
    throw new Error(`Unknown deps action: ${action}`);
  }

  if (cmd === 'new') {
    const rawPath = typeof params.path === 'string' && params.path.trim() ? path.resolve(params.path.trim()) : undefined;
    const normalizedPath = rawPath ? (rawPath.toLowerCase().endsWith('.vectrail') ? rawPath : `${rawPath}.vectrail`) : undefined;
    ctx.onBeforeBindProject?.(normalizedPath ?? '');
    store.newProject();
    const width = typeof params.width === 'number' ? params.width : undefined;
    const height = typeof params.height === 'number' ? params.height : undefined;
    const fps = typeof params.fps === 'number' ? params.fps : undefined;
    if (width || height || fps) {
      await callMCPTool('set_sequence', { width, height, fps }, store, 'CLI');
    }
    if (normalizedPath) {
      const saved = store.saveToFile(normalizedPath);
      ctx.onProjectBound?.(saved);
    }
    return {
      data: {
        title: store.title,
        filePath: store.filePath ?? null,
        width: store.project.width,
        height: store.project.height,
        fps: store.project.fps,
        revision: ctx.getRevision(),
        reviewUrl: ctx.getReviewUrl?.() ?? null,
      },
      activity: {
        command: 'new',
        summary: normalizedPath ? `Created ${path.basename(normalizedPath)}` : 'Created new project',
      },
    };
  }

  if (cmd === 'open') {
    const rawPath = typeof params.path === 'string' ? params.path.trim() : '';
    if (!rawPath) throw new Error('open requires --path <file.vectrail>');
    const resolved = path.resolve(rawPath);
    if (!fs.existsSync(resolved)) throw new Error(`Project file not found: ${resolved}`);
    ctx.onBeforeBindProject?.(resolved);
    store.openFromFile(resolved);
    await store.waitForIdle();
    ctx.onProjectBound?.(resolved);
    return {
      data: {
        title: store.title,
        filePath: store.filePath ?? resolved,
        assets: store.project.assets.length,
        clips: store.project.clips.length,
        duration: Number(projectDuration(store.project).toFixed(3)),
        revision: ctx.getRevision(),
        reviewUrl: ctx.getReviewUrl?.() ?? null,
      },
      activity: {
        command: 'open',
        summary: `Opened ${path.basename(resolved)}`,
      },
    };
  }

  if (cmd === 'list') {
    const target = String(params.target ?? 'tools').toLowerCase();
    if (target === 'tools') {
      const q = typeof params.query === 'string' ? params.query.trim().toLowerCase() : '';
      const readOnlyOnly = params.readOnly === true;
      const tools = MCP_TOOL_DEFINITIONS.filter((t) => {
        if (!isToolAvailable(t.name)) return false;
        if (readOnlyOnly && !t.annotations.readOnlyHint) return false;
        if (!q) return true;
        return (
          t.name.toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
        );
      }).map((t) => ({
        name: t.name,
        title: t.title,
        description: t.description,
        readOnly: t.annotations.readOnlyHint,
        inputSchema: t.inputSchema,
      }));
      return { data: { target: 'tools', count: tools.length, tools } };
    }
    if (target === 'resources') {
      const res = discoverEditingResources({
        ...(params.category ? { category: String(params.category) } : {}),
        ...(params.query ? { query: String(params.query) } : {}),
        ...(typeof params.mcpReady === 'boolean' ? { mcp_ready: params.mcpReady } : {}),
      });
      return { data: { target: 'resources', ...res } };
    }
    if (target === 'resource') {
      const resourceId = String(params.resourceId ?? params.id ?? '').trim();
      if (!resourceId) throw new Error('resource_id is required');
      return { data: { target: 'resource', ...getEditingResource({ resource_id: resourceId }) } };
    }
    if (target === 'templates') {
      const blocks = await callMCPTool('list_templates', {}, store, 'CLI');
      return { data: { target: 'templates', result: parseMcpBlocks(blocks, 'list_templates').parsed } };
    }
    if (target === 'looks') {
      const blocks = await callMCPTool('list_looks', {}, store, 'CLI');
      return { data: { target: 'looks', looks: parseMcpBlocks(blocks, 'list_looks').parsed } };
    }
    if (target === 'skills') {
      const blocks = await callMCPTool('list_skills', {}, store, 'CLI');
      return { data: { target: 'skills', result: parseMcpBlocks(blocks, 'list_skills').parsed } };
    }
    if (target === 'media') {
      const blocks = await callMCPTool('list_media', {}, store, 'CLI');
      const media = parseMcpBlocks(blocks, 'list_media').parsed;
      return { data: { target: 'media', count: Array.isArray(media) ? media.length : 0, media } };
    }
    if (target === 'clips') {
      const clips = store.project.clips.map((c) => ({
        id: c.id,
        name: clipName(store.project, c),
        kind: c.kind,
        track: trackLabel(store.project, c.trackID),
        trackId: c.trackID,
        assetId: c.assetID ?? null,
        start: Number(c.start.toFixed(3)),
        duration: Number(c.duration.toFixed(3)),
        end: Number(clipEnd(c).toFixed(3)),
        sourceStart: c.sourceStart ?? 0,
        speed: c.speed ?? 1,
        hasOpenDesignMotion: Boolean(c.openDesignMotion),
        openDesignPreset: c.openDesignMotion?.presetId ?? null,
      }));
      return { data: { target: 'clips', count: clips.length, clips } };
    }
    if (target === 'tracks') {
      const tracks = [
        ...store.project.videoTracks.map((t, i) => ({ id: t.id, label: `V${i + 1}`, kind: t.kind, locked: Boolean(t.locked), hidden: Boolean(t.hidden) })),
        ...store.project.audioTracks.map((t, i) => ({ id: t.id, label: `A${i + 1}`, kind: t.kind, locked: Boolean(t.locked), muted: Boolean(t.muted), solo: Boolean(t.solo) })),
      ];
      return { data: { target: 'tracks', count: tracks.length, tracks } };
    }
    if (target === 'history') {
      const blocks = await callMCPTool('get_action_history', {}, store, 'CLI');
      return { data: { target: 'history', ...(parseMcpBlocks(blocks, 'get_action_history').parsed as Record<string, unknown>) } };
    }
    if (target === 'exports') {
      return { data: { target: 'exports', exports: store.exports.list() } };
    }
    throw new Error(`Unknown list target: ${target}`);
  }

  if (cmd === 'inspect') {
    const target = String(params.target ?? 'project').toLowerCase();
    if (target === 'env') {
      return { data: await inspectRuntimeEnvironment() };
    }
    if (target === 'project') {
      const blocks = await callMCPTool('get_project', {}, store, 'CLI');
      const project = parseMcpBlocks(blocks, 'get_project').parsed as Record<string, unknown>;
      return {
        data: {
          target: 'project',
          revision: ctx.getRevision(),
          title: store.title,
          filePath: store.filePath ?? null,
          isDirty: store.isDirty,
          canUndo: store.undoStack.length > 0,
          canRedo: store.redoStack.length > 0,
          reviewUrl: ctx.getReviewUrl?.() ?? null,
          project,
        },
      };
    }
    if (target === 'snapshot') {
      const snap = store.snapshot();
      return {
        data: {
          target: 'snapshot',
          revision: ctx.getRevision(),
          title: snap.title,
          filePath: snap.filePath ?? null,
          isDirty: snap.isDirty,
          playhead: snap.playhead,
          canUndo: snap.canUndo,
          canRedo: snap.canRedo,
          duration: Number(projectDuration(snap.project).toFixed(3)),
          project: snap.project,
          actionHistory: snap.actionHistory,
          exports: snap.exports,
        },
      };
    }
    if (target === 'clip') {
      const clipId = String(params.clipId ?? params.id ?? '').trim();
      if (!clipId) throw new Error('inspect clip requires --id <clipId>');
      const clip = store.project.clips.find((c) => c.id === clipId);
      if (!clip) throw new Error(`Clip not found: ${clipId}`);
      return {
        data: {
          target: 'clip',
          track: trackLabel(store.project, clip.trackID),
          name: clipName(store.project, clip),
          clip,
          asset: clip.assetID ? store.project.assets.find((a) => a.id === clip.assetID) ?? null : null,
        },
      };
    }
    if (target === 'frame') {
      const time = typeof params.time === 'number' ? params.time : store.playhead;
      const width = typeof params.width === 'number' ? params.width : 640;
      const blocks = await callMCPTool('get_frame', { time, width }, store, 'CLI');
      const { parsed, images } = parseMcpBlocks(blocks, 'get_frame');
      const outPath = typeof params.out === 'string' && params.out.trim() ? path.resolve(params.out.trim()) : undefined;
      if (outPath && images[0]) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, Buffer.from(images[0].data, 'base64'));
      }
      return {
        data: {
          target: 'frame',
          time,
          width,
          info: parsed,
          ...(outPath ? { outPath } : {}),
          ...(images[0] ? { mimeType: images[0].mimeType, bytes: Buffer.from(images[0].data, 'base64').length } : {}),
          ...(params.includeBase64 && images[0] ? { base64: images[0].data } : {}),
        },
      };
    }
    if (target === 'strip') {
      const start = typeof params.start === 'number' ? params.start : undefined;
      const end = typeof params.end === 'number' ? params.end : undefined;
      const steps = typeof params.steps === 'number' ? params.steps : undefined;
      const blocks = await callMCPTool('inspect_timeline_strip', { start, end, steps }, store, 'CLI');
      const { parsed, images } = parseMcpBlocks(blocks, 'inspect_timeline_strip');
      const outPath = typeof params.out === 'string' && params.out.trim() ? path.resolve(params.out.trim()) : undefined;
      if (outPath && images[0]) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, Buffer.from(images[0].data, 'base64'));
      }
      return {
        data: {
          target: 'strip',
          info: parsed,
          ...(outPath ? { outPath } : {}),
          ...(images[0] ? { mimeType: images[0].mimeType, bytes: Buffer.from(images[0].data, 'base64').length } : {}),
          ...(params.includeBase64 && images[0] ? { base64: images[0].data } : {}),
        },
      };
    }
    if (target === 'history') {
      return {
        data: {
          target: 'history',
          revision: ctx.getRevision(),
          canUndo: store.undoStack.length > 0,
          canRedo: store.redoStack.length > 0,
          undoDepth: store.undoStack.length,
          redoDepth: store.redoStack.length,
          actionHistory: store.snapshot().actionHistory,
        },
      };
    }
    if (target === 'exports') {
      return { data: { target: 'exports', exports: store.exports.list() } };
    }
    if (target === 'missing') {
      const missingIds = new Set(store.getMissingAssetIds());
      const missing = store.project.assets
        .filter((a) => missingIds.has(a.id))
        .map((a) => ({ id: a.id, name: a.name, kind: a.kind, path: a.path, relativePath: a.relativePath ?? null }));
      return {
        data: {
          target: 'missing',
          count: missing.length,
          missingAssetIds: [...missingIds],
          missing,
          lastSaveError: store.lastSaveError ?? null,
          lastRecoveryError: store.lastRecoveryError ?? null,
        },
      };
    }
    throw new Error(`Unknown inspect target: ${target}`);
  }

  if (cmd === 'import') {
    const paths = Array.isArray(params.paths) ? params.paths.map((p) => path.resolve(String(p))) : [];
    if (!paths.length) throw new Error('import requires at least one media path');
    const blocks = await callMCPTool('import_media', { paths }, store, 'CLI');
    if (params.waitWarmup !== false) {
      await store.waitForIdle();
    }
    const { parsed } = parseMcpBlocks(blocks, 'import_media');
    return {
      data: {
        revision: ctx.getRevision(),
        result: parsed,
      },
      activity: {
        command: 'import',
        summary: `Imported ${paths.map((p) => path.basename(p)).join(', ')}`,
      },
    };
  }

  if (cmd === 'cut') {
    const clipId = String(params.clipId ?? params.clip_id ?? '').trim();
    const time = typeof params.time === 'number' ? params.time : Number(params.time);
    if (!clipId || !Number.isFinite(time)) {
      throw new Error('cut requires --clip <clipId> and --time <seconds>');
    }
    const blocks = await callMCPTool('split_clip', { clip_id: clipId, at: time }, store, 'CLI');
    const { parsed } = parseMcpBlocks(blocks, 'split_clip');
    return {
      data: {
        revision: ctx.getRevision(),
        result: parsed,
      },
      activity: {
        command: 'cut',
        summary: `Split clip ${clipId.slice(0, 8)} at ${time.toFixed(2)}s`,
        clipId,
      },
    };
  }

  if (cmd === 'apply') {
    const mode = String(params.mode ?? (params.resourceId ? 'resource' : 'tool')).toLowerCase();
    if (mode === 'resource') {
      const resourceId = String(params.resourceId ?? params.resource_id ?? '').trim();
      if (!resourceId) throw new Error('apply resource requires <resourceId>');
      const toolArgs: Record<string, unknown> = {
        resource_id: resourceId,
        ...(params.parameters && typeof params.parameters === 'object' ? { parameters: params.parameters } : {}),
        ...(typeof params.start === 'number' ? { start: params.start } : {}),
        ...(typeof params.targetClipId === 'string' && params.targetClipId ? { target_clip_id: params.targetClipId } : {}),
        ...(typeof params.track === 'string' && params.track ? { track: params.track } : {}),
      };
      const blocks = await callMCPTool('apply_editing_resource', toolArgs, store, 'CLI');
      if (params.waitWarmup !== false) {
        await store.waitForIdle();
      }
      const { parsed } = parseMcpBlocks(blocks, 'apply_editing_resource');
      const parsedObj = parsed as { clip_id?: string } | null;
      return {
        data: {
          revision: ctx.getRevision(),
          result: parsed,
        },
        activity: {
          command: `apply resource ${resourceId}`,
          summary: `Applied resource "${resourceId}"`,
          clipId: parsedObj?.clip_id,
        },
      };
    }

    const toolName = String(params.tool ?? '').trim();
    if (!toolName) throw new Error('apply tool requires <toolName>');
    const toolArgs = (params.args && typeof params.args === 'object' ? params.args : {}) as Record<string, unknown>;
    const blocks = await callMCPTool(toolName, toolArgs, store, 'CLI');
    if (params.waitWarmup !== false) {
      await store.waitForIdle();
    }
    const { parsed, images } = parseMcpBlocks(blocks, toolName);
    const outPath = typeof params.out === 'string' && params.out.trim() ? path.resolve(params.out.trim()) : undefined;
    if (outPath && images[0]) {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, Buffer.from(images[0].data, 'base64'));
    }
    const parsedObj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
    const clipId =
      typeof parsedObj?.clip_id === 'string'
        ? parsedObj.clip_id
        : typeof (parsedObj?.clip as { id?: unknown } | undefined)?.id === 'string'
        ? String((parsedObj?.clip as { id: string }).id)
        : undefined;
    return {
      data: {
        revision: ctx.getRevision(),
        tool: toolName,
        result: parsed,
        ...(outPath && images[0] ? { imageOutPath: outPath } : {}),
        ...(images.length ? { imageCount: images.length } : {}),
      },
      activity: {
        command: `apply tool ${toolName}`,
        summary: `Executed ${toolName}`,
        clipId,
      },
    };
  }

  if (cmd === 'undo' || cmd === 'redo') {
    if (cmd === 'undo' && typeof params.toIndex === 'number') {
      const ok = store.undoTo(params.toIndex);
      if (!ok) throw new Error(`Cannot undo to index ${params.toIndex}`);
      return {
        data: {
          action: 'undo_to',
          toIndex: params.toIndex,
          revision: ctx.getRevision(),
          canUndo: store.undoStack.length > 0,
          canRedo: store.redoStack.length > 0,
          clipCount: store.project.clips.length,
          assetCount: store.project.assets.length,
          duration: Number(projectDuration(store.project).toFixed(3)),
          actionHistory: store.snapshot().actionHistory,
        },
        activity: {
          command: 'undo',
          summary: `Undid to step ${params.toIndex}`,
        },
      };
    }
    const steps = Math.max(1, Math.min(100, Math.round(Number(params.steps ?? 1))));
    let done = 0;
    for (let i = 0; i < steps; i++) {
      const ok = cmd === 'redo' ? store.redo() : store.undo();
      if (!ok) break;
      done++;
    }
    if (done === 0) throw new Error(`Nothing to ${cmd}.`);
    return {
      data: {
        action: cmd,
        stepsApplied: done,
        revision: ctx.getRevision(),
        canUndo: store.undoStack.length > 0,
        canRedo: store.redoStack.length > 0,
        clipCount: store.project.clips.length,
        assetCount: store.project.assets.length,
        duration: Number(projectDuration(store.project).toFixed(3)),
        actionHistory: store.snapshot().actionHistory,
      },
      activity: {
        command: cmd,
        summary: `${cmd === 'redo' ? 'Redid' : 'Undid'} ${done} step(s)`,
      },
    };
  }

  if (cmd === 'save') {
    const rawPath = typeof params.path === 'string' && params.path.trim() ? path.resolve(params.path.trim()) : undefined;
    const blocks = await callMCPTool('save_project', rawPath ? { path: rawPath } : {}, store, 'CLI');
    const { text } = parseMcpBlocks(blocks, 'save_project');
    if (store.filePath) ctx.onProjectBound?.(store.filePath);
    return {
      data: {
        filePath: store.filePath ?? null,
        isDirty: store.isDirty,
        revision: ctx.getRevision(),
        message: text,
      },
      activity: {
        command: 'save',
        summary: `Saved ${store.filePath ? path.basename(store.filePath) : 'project'}`,
      },
    };
  }

  if (cmd === 'recover') {
    const action = String(params.action ?? 'status').toLowerCase();
    if (action === 'status') {
      return {
        data: {
          action,
          recovery: store.getRecoveryInfo(),
          lastRecoveryError: store.lastRecoveryError ?? null,
        },
      };
    }
    if (action === 'restore') {
      const ok = store.restoreRecoverySnapshot();
      if (!ok) throw new Error(store.lastRecoveryError || 'No valid recovery snapshot available.');
      return {
        data: {
          action,
          restored: true,
          title: store.title,
          filePath: store.filePath ?? null,
          clipCount: store.project.clips.length,
          assetCount: store.project.assets.length,
          revision: ctx.getRevision(),
        },
        activity: {
          command: 'recover restore',
          summary: `Restored unsaved draft (${store.project.clips.length} clips)`,
        },
      };
    }
    if (action === 'discard') {
      store.clearRecoverySnapshot();
      return {
        data: {
          action,
          discarded: true,
          revision: ctx.getRevision(),
        },
      };
    }
    throw new Error(`Unknown recover action: ${action}`);
  }

  if (cmd === 'relink') {
    const assetId = typeof params.assetId === 'string' ? params.assetId.trim() : '';
    const filePath = typeof params.path === 'string' ? params.path.trim() : '';
    if (assetId && filePath) {
      const updated = await store.relinkAsset(assetId, filePath);
      await store.waitForIdle();
      return {
        data: {
          mode: 'single',
          updated,
          missingAssetIds: store.getMissingAssetIds(),
          revision: ctx.getRevision(),
        },
        activity: {
          command: 'relink',
          summary: `Relinked ${updated?.name ?? assetId}`,
        },
      };
    }
    const searchDirs = Array.isArray(params.searchDirs)
      ? params.searchDirs.map((d) => path.resolve(String(d)))
      : [];
    if (!searchDirs.length) {
      throw new Error('relink requires (--asset <id> --path <file>) or (--search-dir <dir>)');
    }
    const report = await store.relinkMissingAssets(searchDirs);
    await store.waitForIdle();
    return {
      data: {
        mode: 'batch',
        ...report,
        missingAssetIds: store.getMissingAssetIds(),
        revision: ctx.getRevision(),
      },
      activity: {
        command: 'relink',
        summary: `Relinked ${report.relinked.length} asset(s), ${report.unresolved.length} unresolved`,
      },
    };
  }

  if (cmd === 'pack') {
    const outDir = typeof params.out === 'string' && params.out.trim() ? path.resolve(params.out.trim()) : '';
    if (!outDir) throw new Error('pack requires --out <dir>');
    const report = store.exportPortableProject(outDir, {
      projectFileName: typeof params.name === 'string' ? params.name : undefined,
    });
    return {
      data: {
        ...report,
        revision: ctx.getRevision(),
      },
      activity: {
        command: 'pack',
        summary: `Packed portable project (${report.copiedAssets.length} assets)`,
      },
    };
  }

  if (cmd === 'export') {
    const format = String(params.format ?? 'video').toLowerCase();
    if (format === 'fcpxml' || format === 'jianying') {
      if (!store.project.clips.length) throw new Error('Timeline is empty.');
      const outPath = typeof params.out === 'string' && params.out.trim()
        ? path.resolve(params.out.trim())
        : path.resolve(store.filePath ? path.dirname(store.filePath) : process.cwd(), `${store.title}.${format === 'fcpxml' ? 'fcpxml' : 'jianying'}`);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      if (format === 'fcpxml') {
        fs.writeFileSync(outPath, buildFcpxml(store.project, store.title), 'utf8');
      } else {
        exportJianyingDraft(store.project, store.title, outPath, store.transcripts);
      }
      return {
        data: {
          format,
          file: outPath,
          revision: ctx.getRevision(),
        },
        activity: {
          command: 'export',
          summary: `Exported ${format.toUpperCase()} (${path.basename(outPath)})`,
        },
      };
    }

    if (format === 'srt' || format === 'ass') {
      const blocks = buildCaptionBlocks(store.project, store.transcripts);
      if (!blocks.length) throw new Error('No captions available to export.');
      const outPath = typeof params.out === 'string' && params.out.trim()
        ? path.resolve(params.out.trim())
        : path.resolve(store.filePath ? path.dirname(store.filePath) : process.cwd(), `${store.title}.${format}`);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const doc =
        format === 'ass'
          ? buildAssCaptionsDocument(store.project, store.transcripts, {
              width: store.project.width,
              height: store.project.height,
            })
          : buildSrtCaptionsDocument(store.project, store.transcripts);
      fs.writeFileSync(outPath, doc, 'utf8');
      return {
        data: {
          format,
          file: outPath,
          blocks: blocks.length,
          revision: ctx.getRevision(),
        },
        activity: {
          command: 'export',
          summary: `Exported ${format.toUpperCase()} (${path.basename(outPath)})`,
        },
      };
    }

    if (!store.project.clips.length) throw new Error('Timeline is empty.');
    const wait = params.wait !== false;
    const explicitOut = typeof params.out === 'string' && params.out.trim() ? path.resolve(params.out.trim()) : undefined;
    if (explicitOut) {
      const p = store.project;
      const settings: ExportSettings = {
        format: format === 'audio' ? 'audio' : 'video',
        shape: (['original', 'vertical', 'square', 'portrait'].includes(String(params.shape))
          ? String(params.shape)
          : 'original') as ExportSettings['shape'],
        height: typeof params.height === 'number' ? clampNum(Math.round(params.height), 144, 4320) : undefined,
        codec: params.codec === 'hevc' ? 'hevc' : 'h264',
        quality: params.quality === 'web' ? 'web' : 'high',
        includeAudio: params.includeAudio !== false,
        loudness: typeof params.loudness === 'number' ? clampNum(params.loudness, -40, -5) : undefined,
        rangeOnly: Boolean(params.rangeOnly),
        enhanceDetail: Boolean(params.enhanceDetail),
        reframeX: clampNum(typeof params.reframeX === 'number' ? params.reframeX : 0.5, 0, 1),
        reframeY: clampNum(typeof params.reframeY === 'number' ? params.reframeY : 0.5, 0, 1),
      };
      fs.mkdirSync(path.dirname(explicitOut), { recursive: true });
      const size = computeExportRenderSize(p, settings.shape, settings.height);
      const jobPromise = store.exports.startExport(p, settings, explicitOut, store.transcripts, store.waveforms);
      if (!wait) {
        return {
          data: {
            file: explicitOut,
            size: settings.format === 'audio' ? 'audio' : `${size.width}x${size.height}`,
            status: 'running',
            revision: ctx.getRevision(),
          },
          activity: {
            command: 'export',
            summary: `Started export ${path.basename(explicitOut)}`,
          },
        };
      }
      const job = await jobPromise;
      if (job.status !== 'done') {
        throw new Error(job.error || `Export ended with status ${job.status}`);
      }
      const probe = await probeExportedFile(job.file);
      return {
        data: {
          job,
          ffmpegBin: FFMPEG_BIN,
          probe,
          revision: ctx.getRevision(),
        },
        activity: {
          command: 'export',
          summary: `Exported ${path.basename(job.file)} (${job.sizeLabel})`,
        },
      };
    }

    const blocks = await callMCPTool(
      'export',
      {
        format: format === 'audio' ? 'audio' : 'video',
        ...(params.name ? { name: String(params.name) } : {}),
        ...(params.shape ? { shape: String(params.shape) } : {}),
        ...(typeof params.height === 'number' ? { height: params.height } : {}),
        ...(params.codec ? { codec: String(params.codec) } : {}),
        ...(params.quality ? { quality: String(params.quality) } : {}),
        ...(params.includeAudio !== undefined ? { include_audio: Boolean(params.includeAudio) } : {}),
        ...(typeof params.loudness === 'number' ? { loudness: params.loudness } : {}),
        ...(params.rangeOnly !== undefined ? { range_only: Boolean(params.rangeOnly) } : {}),
        ...(params.enhanceDetail !== undefined ? { enhance_detail: Boolean(params.enhanceDetail) } : {}),
        wait,
      },
      store,
      'CLI'
    );
    const { parsed } = parseMcpBlocks(blocks, 'export');
    const parsedObj = parsed as { file?: string; status?: string; error?: string; sizeLabel?: string } | null;
    if (wait && parsedObj?.status && parsedObj.status !== 'done') {
      throw new Error(parsedObj.error || `Export failed with status ${parsedObj.status}`);
    }
    const probe = wait && parsedObj?.file ? await probeExportedFile(parsedObj.file) : undefined;
    return {
      data: {
        job: parsed,
        ffmpegBin: FFMPEG_BIN,
        ...(probe ? { probe } : {}),
        revision: ctx.getRevision(),
      },
      activity: {
        command: 'export',
        summary: parsedObj?.file ? `Exported ${path.basename(parsedObj.file)}` : 'Export triggered',
      },
    };
  }

  throw new Error(`Unknown CLI command: ${command}`);
}
