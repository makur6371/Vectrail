import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DjiWirelessImportService } from '../src/main/plugins/dji-wireless-import/service';
import { ProjectStore } from '../src/main/state';
import * as wifi from '../src/main/plugins/dji-wireless-import/wifiManager';
import * as datalink from '../src/main/plugins/dji-wireless-import/datalinkWifi';
describe('idle performance boundaries', () => {
  afterEach(() => vi.restoreAllMocks());
  it('does not probe or broadcast when disconnected, still monitors connected simulation, stops again after disconnect', async () => {
    const previous = process.env.VECTRAIL_CACHE_DIR;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-idle-qa-'));
    process.env.VECTRAIL_CACHE_DIR = root;
    const store = new ProjectStore();
    const dji = new DjiWirelessImportService(store);
    const wifiSpy = vi.spyOn(wifi, 'getWindowsWifiProfile').mockResolvedValue(null);
    const reachSpy = vi.spyOn(datalink, 'isCameraHttpReachable').mockResolvedValue(false);
    const event = vi.fn();
    const off = dji.onStateChange(event);
    const tick = () => (dji as unknown as { refreshLiveConnection(): Promise<void> }).refreshLiveConnection();
    try {
      await dji.init(); event.mockClear(); wifiSpy.mockClear(); reachSpy.mockClear();
      await tick(); await tick();
      expect(wifiSpy).not.toHaveBeenCalled(); expect(reachSpy).not.toHaveBeenCalled(); expect(event).not.toHaveBeenCalled();
      const scanned = await dji.scanCameras(true);
      const camera = scanned.discovered.find(c => c.isSimulated);
      expect(camera).toBeDefined();
      const connected = await dji.connectCamera(camera!.id);
      expect(connected.status.connected).toBe(true);
      event.mockClear(); await tick();
      expect(wifiSpy).toHaveBeenCalledTimes(1);
      expect(event).toHaveBeenCalledTimes(1);
      expect(dji.snapshot().status.live?.state).toBe('connected');
      await dji.disconnectCamera(); event.mockClear(); wifiSpy.mockClear(); reachSpy.mockClear();
      await tick(); expect(event).not.toHaveBeenCalled(); expect(wifiSpy).not.toHaveBeenCalled(); expect(reachSpy).not.toHaveBeenCalled();
    } finally {
      off(); await dji.dispose(); store.dispose(); fs.rmSync(root, {recursive:true,force:true});
      if (previous === undefined) delete process.env.VECTRAIL_CACHE_DIR; else process.env.VECTRAIL_CACHE_DIR = previous;
    }
  }, 20000);
});
