import type { PluginSummary } from '../../shared/djiTypes';
import { getPluginEnabledState, setPluginEnabledState } from '../settings';
import type { RegisteredPluginRecord, VectrailPlugin } from './types';
import { setPluginEnabledResolver } from '../mcp/pluginToolGate';

export class PluginManager {
  private readonly plugins = new Map<string, RegisteredPluginRecord>();

  register(plugin: VectrailPlugin): void {
    const enabled = getPluginEnabledState(plugin.id, plugin.defaultEnabled ?? true);
    this.plugins.set(plugin.id, {
      plugin,
      summary: {
        id: plugin.id,
        name: plugin.name,
        nameZh: plugin.nameZh,
        version: plugin.version,
        description: plugin.description,
        descriptionZh: plugin.descriptionZh,
        enabled,
        healthy: true,
        state: enabled ? 'unverified' : 'disabled',
        recommended: plugin.recommended ?? false,
        permissions: plugin.permissions ?? [],
      },
    });
    // Keep the MCP tool gate in sync with the real plugin state, so a
    // disabled plugin really loses its tools.
    setPluginEnabledResolver((pluginId) => this.isEnabled(pluginId));
  }

  async initAll(): Promise<void> {
    for (const rec of this.plugins.values()) {
      if (!rec.summary.enabled) continue;
      try {
        await rec.plugin.init();
        rec.summary.healthy = true;
        rec.summary.state = 'ready';
        rec.summary.error = undefined;
      } catch (err) {
        rec.summary.healthy = false;
        rec.summary.state = 'error';
        rec.summary.error = err instanceof Error ? err.message : String(err);
      }
    }
  }

  async disposeAll(): Promise<void> {
    for (const rec of this.plugins.values()) {
      try {
        await rec.plugin.dispose();
      } catch {
        // Fault isolation during shutdown.
      }
    }
  }

  isEnabled(pluginId: string): boolean {
    const summary = this.plugins.get(pluginId)?.summary;
    return Boolean(summary?.enabled && summary.state !== 'error');
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<PluginSummary[]> {
    const rec = this.plugins.get(pluginId);
    if (!rec) return this.list();
    setPluginEnabledState(pluginId, enabled);
    rec.summary.enabled = enabled;
    try {
      if (enabled) {
        await rec.plugin.init();
      } else {
        await rec.plugin.dispose();
      }
      await rec.plugin.onEnabledChange?.(enabled);
      rec.summary.healthy = true;
      rec.summary.state = enabled ? 'ready' : 'disabled';
      rec.summary.error = undefined;
    } catch (err) {
      rec.summary.healthy = false;
      rec.summary.state = 'error';
      rec.summary.error = err instanceof Error ? err.message : String(err);
    }
    return this.list();
  }

  list(): PluginSummary[] {
    return [...this.plugins.values()].map((rec) => {
      // Manager lifecycle failures must never be overwritten by an optimistic service.
      if (rec.summary.state === 'error' || !rec.summary.enabled || rec.summary.state !== 'ready') {
        return { ...rec.summary, state: rec.summary.state === 'error' ? 'error' : !rec.summary.enabled ? 'disabled' : rec.summary.state };
      }
      try {
        const health = rec.plugin.getHealth?.();
        return {
          ...rec.summary,
          healthy: health ? health.healthy : rec.summary.healthy,
          state: health?.state ?? (health?.healthy === false ? 'error' : 'ready'),
          error: health?.error ?? rec.summary.error,
        };
      } catch (err) {
        return { ...rec.summary, healthy: false, state: 'error', error: err instanceof Error ? err.message : String(err) };
      }
    });
  }
}
