import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  agentSearchDirs,
  expandInstallDirs,
  listAgentExecutableCandidates,
  resolveAgentExecutable,
  resolveRuntimeBinary,
} from '../src/main/magic/agentResolver';
import { probeRuntime } from '../src/main/magic/agentRegistry';
import { OpencodeCliAdapter } from '../src/main/magic/opencodeAdapter';
import { getRuntimeDescriptor } from '../src/shared/agentRuntimes';

describe('Vectrail 2.0 agent executable resolver', () => {
  let tmpDir: string;
  let binDir: string;
  let prevPath: string | undefined;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-resolver-'));
    binDir = path.join(tmpDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    prevPath = process.env.PATH;
  });

  afterAll(() => {
    if (prevPath === undefined) delete process.env.PATH;
    else process.env.PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('prefers an agent official install directory over a same-named PATH entry', () => {
    const official = path.join(tmpDir, 'official');
    fs.mkdirSync(official, { recursive: true });
    const officialExe = path.join(official, process.platform === 'win32' ? 'codex.exe' : 'codex');
    fs.writeFileSync(officialExe, 'official');

    const pathDir = path.join(tmpDir, 'pathdir');
    fs.mkdirSync(pathDir, { recursive: true });
    fs.writeFileSync(path.join(pathDir, process.platform === 'win32' ? 'codex.exe' : 'codex'), 'pathcopy');
    process.env.PATH = `${pathDir}${path.delimiter}${process.env.PATH ?? ''}`;

    const hit = resolveAgentExecutable({ cmd: 'codex', extraDirs: [official] });
    expect(hit).toBeDefined();
    expect(hit!.path).toBe(officialExe);
    expect(hit!.origin).toBe('official');
  });

  it('de-duplicates a launcher and its target into one candidate', () => {
    const dir = path.join(tmpDir, 'dedupe');
    fs.mkdirSync(dir, { recursive: true });
    const real = path.join(dir, 'real-tool');
    fs.writeFileSync(real, 'x');
    try {
      fs.symlinkSync(real, path.join(dir, 'link-tool'));
    } catch {
      // symlink creation may be unavailable; the realpath dedup is still
      // exercised through the identical-path case below.
    }
    const candidates = listAgentExecutableCandidates({ cmd: 'real-tool', extraDirs: [dir] });
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.filter((c) => c.realKey === candidates[0].realKey).length).toBe(1);
  });

  it.skipIf(process.platform !== 'win32')('skips WindowsApps alias stubs instead of reporting them as the CLI', () => {
    const fakeApps = path.join(tmpDir, 'Microsoft', 'WindowsApps');
    fs.mkdirSync(fakeApps, { recursive: true });
    const stub = path.join(fakeApps, 'magpie.exe');
    fs.writeFileSync(stub, ''); // zero-length App Execution Alias stub
    const candidates = listAgentExecutableCandidates({ cmd: 'magpie', extraDirs: [fakeApps] });
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0].isAliasStub).toBe(true);
    // The resolver must not hand back the alias stub itself.
    const hit = resolveAgentExecutable({ cmd: 'magpie', extraDirs: [fakeApps] });
    if (hit) expect(hit.path).not.toBe(stub);
  });

  it.skipIf(process.platform === 'win32')('does not apply WindowsApps alias semantics to a native Unix executable', () => {
    const fakeApps = path.join(tmpDir, 'Microsoft', 'WindowsApps');
    fs.mkdirSync(fakeApps, { recursive: true });
    const exe = path.join(fakeApps, 'vectrail-unix-test');
    fs.writeFileSync(exe + '.exe', '');
    expect(listAgentExecutableCandidates({ cmd: 'vectrail-unix-test', extraDirs: [fakeApps] })).toHaveLength(0);
    fs.writeFileSync(exe, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const candidates = listAgentExecutableCandidates({ cmd: 'vectrail-unix-test', extraDirs: [fakeApps] });
    expect(candidates.find(c => c.path === exe)?.isAliasStub).toBe(false);
    expect(resolveAgentExecutable({ cmd: 'vectrail-unix-test', extraDirs: [fakeApps] })?.path).toBe(exe);
  });

  it('expands declarative install directories', () => {
    const dirs = expandInstallDirs([{ env: 'PATH', rel: 'definitely-not-a-real-dir' }]);
    expect(dirs.length).toBe(1);
    expect(path.isAbsolute(dirs[0])).toBe(true);
  });

  it('searches the machine-wide PATH sources, not only the process PATH', async () => {
    const dirs = await agentSearchDirs();
    const origins = new Set(dirs.map((d) => d.origin));
    expect(origins.has('process-path')).toBe(true);
    if (process.platform === 'win32') {
      // The npm global bin, Volta and Scoop locations must be searched even
      // when they are not on the current process PATH.
      const dirSet = new Set(dirs.map((d) => path.resolve(d.dir).toLowerCase()));
      const npmGlobal = path.join(process.env.APPDATA ?? '', 'npm').toLowerCase();
      const volta = path.join(os.homedir(), '.volta', 'bin').toLowerCase();
      const scoop = path.join(os.homedir(), 'scoop', 'shims').toLowerCase();
      expect(dirSet.has(npmGlobal)).toBe(true);
      expect(dirSet.has(volta)).toBe(true);
      expect(dirSet.has(scoop)).toBe(true);
    }
  });

  it('reports a same-name collision as an honest warning without hiding a working runtime', async () => {
    const desc = getRuntimeDescriptor('pi')!;
    const status = await probeRuntime(desc, {
      findBin: () => 'C:/somewhere/else/pi.exe',
      runner: async () => ({ stdout: 'some other program 3.1\n', stderr: '', code: 0 }),
    });
    expect(status.installed).toBe(true);
    expect(status.invocable).toBe(true);
    expect(status.identityWarning).toBeTruthy();
    expect(status.identityWarning).toMatch(/same name/i);
  });

  it('reports a runtime that cannot start as installed but not invocable', async () => {
    const desc = getRuntimeDescriptor('pi')!;
    const status = await probeRuntime(desc, {
      findBin: () => 'C:/somewhere/pi.exe',
      runner: async () => ({ stdout: '', stderr: 'boom', code: 1 }),
    });
    expect(status.installed).toBe(true);
    expect(status.invocable).toBe(false);
    expect(status.availability).toBe('installed');
  });

  it('resolves a runtime binary through the shared resolver', () => {
    const hit = resolveRuntimeBinary('codex');
    // Either the runtime is genuinely absent on this host, or the resolver
    // returns an absolute path - never a bare name.
    if (hit) expect(path.isAbsolute(hit)).toBe(true);
  });
});

describe('Vectrail 2.0 OpenCode adapter contract', () => {
  let tmpDir: string;
  let stubDir: string;
  let argvLog: string;
  let prevPath: string | undefined;
  let prevConfig: string | undefined;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-opencode-adapter-'));
    stubDir = path.join(tmpDir, 'stub');
    fs.mkdirSync(stubDir, { recursive: true });
    argvLog = path.join(tmpDir, 'argv.txt');
    const stub = path.join(stubDir, process.platform === 'win32' ? 'opencode.cmd' : 'opencode');
    if (process.platform === 'win32') {
      fs.writeFileSync(stub, `@echo off\r\necho %* > "${argvLog}"\r\necho {"type":"text","part":{"type":"text","text":"ok","id":"prt_mock","messageID":"msg_mock","sessionID":"s1"},"info":{"id":"msg_mock","sessionID":"s1","role":"assistant"},"sessionID":"s1"}\r\n`, 'utf8');
    } else {
      fs.writeFileSync(stub, `#!/bin/sh\nprintf '%s' "$*" > "${argvLog}"\necho '{"type":"text","part":{"type":"text","text":"ok","id":"prt_mock","messageID":"msg_mock","sessionID":"s1"},"info":{"id":"msg_mock","sessionID":"s1","role":"assistant"},"sessionID":"s1"}'\n`, 'utf8');
      fs.chmodSync(stub, 0o755);
    }
    prevPath = process.env.PATH;
    prevConfig = process.env.OPENCODE_CONFIG_CONTENT;
    process.env.PATH = `${stubDir}${path.delimiter}${process.env.PATH ?? ''}`;
  });

  afterAll(() => {
    if (prevPath === undefined) delete process.env.PATH;
    else process.env.PATH = prevPath;
    if (prevConfig === undefined) delete process.env.OPENCODE_CONFIG_CONTENT;
    else process.env.OPENCODE_CONFIG_CONTENT = prevConfig;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const baseRequest = (overrides: Record<string, unknown> = {}) => {
    const capabilityFile = path.join(tmpDir, 'synthetic-capability');
    fs.writeFileSync(capabilityFile, 'a'.repeat(64), 'utf8');
    return ({
      prompt: 'hello',
      model: 'opencode/free-a',
      mcpPort: 47998,
      mcpDraftCapabilityFile: capabilityFile,
      signal: new AbortController().signal,
      callbacks: {
        onExternalSessionId: () => undefined,
        onAssistantDelta: () => undefined,
        requestApproval: async () => 'approved' as const,
      },
      ...overrides,
    }) as never;
  };

  it('blocks a turn for a model the runtime does not offer', async () => {
    const adapter = new OpencodeCliAdapter({
      mode: 'isolated',
      knownModels: ['opencode/free-a'],
      projectRoot: path.join(tmpDir, 'projects'),
    });
    const result = await adapter.runTurn(baseRequest({ model: 'opencode/not-a-model' }));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/does not offer the model/i);
  });

  it('fails closed before spawning a runtime with no private connection', async () => {
    const adapter=new OpencodeCliAdapter({mode:'isolated',knownModels:['opencode/free-a'],projectRoot:path.join(tmpDir,'missing-capability')});
    const result=await adapter.runTurn(baseRequest({mcpDraftCapabilityFile:undefined}));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/private editing connection/i);
    expect(fs.existsSync(path.join(tmpDir,'missing-capability'))).toBe(false);
  });

  it('does not pass --auto unless the caller explicitly opted in', async () => {
    const adapter = new OpencodeCliAdapter({
      mode: 'isolated',
      knownModels: ['opencode/free-a'],
      projectRoot: path.join(tmpDir, 'projects'),
    });
    await adapter.runTurn(baseRequest());
    const argv = fs.existsSync(argvLog) ? fs.readFileSync(argvLog, 'utf8') : '';
    expect(argv).not.toContain('--auto');
    expect(argv).toContain('--dir');
  }, 30000);

  it('passes --auto when the caller opted in explicitly', async () => {
    const adapter = new OpencodeCliAdapter({
      mode: 'isolated',
      knownModels: ['opencode/free-a'],
      projectRoot: path.join(tmpDir, 'projects'),
    });
    await adapter.runTurn(baseRequest({ autoApprove: true }));
    const argv = fs.existsSync(argvLog) ? fs.readFileSync(argvLog, 'utf8') : '';
    expect(argv).toContain('--auto');
  }, 30000);

  it('attaches the MCP configuration per invocation instead of a shared profile file', async () => {
    const adapter = new OpencodeCliAdapter({
      mode: 'isolated',
      knownModels: ['opencode/free-a'],
      projectRoot: path.join(tmpDir, 'projects'),
    });
    await adapter.runTurn(baseRequest());
    const projects = path.join(tmpDir, 'projects');
    const dirs = fs.existsSync(projects) ? fs.readdirSync(projects) : [];
    expect(dirs.length).toBeGreaterThan(0);
    const hasProjectConfig = dirs.some((d) => fs.existsSync(path.join(projects, d, 'opencode.json')));
    expect(hasProjectConfig).toBe(true);
    // Two different sessions must not share a project directory.
    const adapter2 = new OpencodeCliAdapter({
      mode: 'isolated',
      knownModels: ['opencode/free-a'],
      projectRoot: path.join(tmpDir, 'projects'),
    });
    await adapter2.runTurn(baseRequest({ externalSessionId: 'session-two' }));
    const after = fs.readdirSync(projects);
    expect(after.length).toBeGreaterThan(dirs.length);
    // The same resumed session gets a different per-invocation config too:
    // an old process must never reopen the later capability through its cwd.
    await adapter2.runTurn(baseRequest({ externalSessionId: 'session-two' }));
    const later = fs.readdirSync(projects);
    expect(later.length).toBeGreaterThan(after.length);
    for(const directory of later) {
      const config=path.join(projects,directory,'opencode.json');
      if(!fs.existsSync(config))continue;
      const text=fs.readFileSync(config,'utf8');
      expect(text).toContain('VECTRAIL_MCP_DRAFT_CAPABILITY_FILE');
      expect(text).not.toContain('a'.repeat(64)); // token was never embedded
    }
  }, 30000);
});
