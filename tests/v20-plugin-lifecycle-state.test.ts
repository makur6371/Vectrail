import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PluginManager } from '../src/main/plugins/manager';
import type { VectrailPlugin } from '../src/main/plugins/types';
import { pluginStateLabel } from '../src/shared/pluginLifecycle';
import { PLUGIN_MARKETPLACE_CATALOG } from '../src/shared/pluginMarketplace';
import { ProjectStore } from '../src/main/state';
import { VoiceDubbingService } from '../src/main/plugins/voice-dubbing/service';
import { RembgMattingService } from '../src/main/plugins/rembg-matting/service';
import { saveCloudAiConfig } from '../src/main/settings';
import { setPluginEnabledResolver } from '../src/main/mcp/pluginToolGate';

describe('Bundled plugin lifecycle vs dependency readiness', () => {
  let root: string;
  let original: string | undefined;
  beforeEach(() => {
    original = process.env.VECTRAIL_CACHE_DIR;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-plugin-lifecycle-'));
    process.env.VECTRAIL_CACHE_DIR = root;
  });
  afterEach(() => {
    if (original) process.env.VECTRAIL_CACHE_DIR = original;
    else delete process.env.VECTRAIL_CACHE_DIR;
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
    setPluginEnabledResolver(() => true);
  });
  function fixture(init = () => {}, dispose = () => {}): VectrailPlugin {
    return { id:'fixture',name:'fixture',nameZh:'fixture',version:'1',description:'fixture',descriptionZh:'fixture',init,dispose,getHealth:()=>({healthy:true}) };
  }
  it('cannot overwrite init errors with optimistic health; retry recovers, disabled stays disabled', async () => {
    let fail = true;
    const pm = new PluginManager();
    pm.register(fixture(() => { if(fail) throw new Error('Init failed') }));
    expect(pm.list()[0].state).toBe('unverified');
    await pm.initAll();
    expect(pm.list()[0]).toMatchObject({state:'error',healthy:false,error:'Init failed'});
    expect(pm.isEnabled('fixture')).toBe(false);
    fail = false;
    await pm.setEnabled('fixture', true);
    expect(pm.list()[0].state).toBe('ready');
    await pm.setEnabled('fixture', false);
    expect(pm.list()[0].state).toBe('disabled');
    expect(pluginStateLabel(pm.list()[0])[0]).toBe('已停用');
  });
  it('surfaces dispose failure and prevents execution', async () => {
    const pm = new PluginManager(); pm.register(fixture(()=>{},()=>{throw new Error('Dispose failed')}));
    await pm.initAll();
    await pm.setEnabled('fixture', false);
    expect(pm.list()[0]).toMatchObject({state:'error',enabled:false,error:'Dispose failed'});
    expect(pm.isEnabled('fixture')).toBe(false);
  });
  it('voice missing configuration is not ready; saving a mock key does not imply live provider verification', async () => {
    const svc = new VoiceDubbingService(new ProjectStore()); const pm = new PluginManager();
    pm.register(svc); await pm.initAll();
    expect(pm.list()[0]).toMatchObject({state:'needs_configuration',healthy:false});
    saveCloudAiConfig({apiKey:'dummy-local-only'});
    expect(pm.list()[0]).toMatchObject({state:'unverified',healthy:true});
  });
  it('rembg starts with no runtime verification, explicitly checked missing runtime is not ready', async () => {
    const svc = new RembgMattingService(new ProjectStore()); const pm = new PluginManager();
    pm.register(svc); await pm.initAll();
    expect(pm.list()[0].state).toBe('unverified');
    vi.spyOn(svc, 'resolvePythonPath').mockResolvedValue(undefined);
    await svc.getStatus();
    expect(pm.list()[0]).toMatchObject({state:'needs_dependency',healthy:false});
    await pm.setEnabled('rembg-matting',false);
    expect(pm.list()[0].state).toBe('disabled');
  });
  it('agent connector is an actionable bundled plugin, not an unimplemented roadmap', () => {
    expect(PLUGIN_MARKETPLACE_CATALOG.find(p=>p.id==='agent-connector')).toMatchObject({runtimePluginId:'agent-connector',actionType:'open_agent_connector',status:'built_in'});
    expect(PLUGIN_MARKETPLACE_CATALOG.filter(p=>p.runtimePluginId)).toHaveLength(7);
    expect(PLUGIN_MARKETPLACE_CATALOG.filter(p=>p.actionType==='roadmap')).toHaveLength(2);
  });
});
