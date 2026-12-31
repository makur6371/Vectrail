import type { PluginSummary, PluginLifecycleState } from '../../shared/djiTypes';

export interface VectrailPlugin {
  readonly id: string;
  readonly name: string;
  readonly nameZh: string;
  readonly version: string;
  readonly description: string;
  readonly descriptionZh: string;
  readonly defaultEnabled?: boolean;
  /** Recommended preinstall (still user-enabled on first run, never forced). */
  readonly recommended?: boolean;
  /** Declared capability scopes, e.g. 'spawn-local-cli', 'read-model-catalog'. */
  readonly permissions?: string[];
  init(): Promise<void> | void;
  dispose(): Promise<void> | void;
  onEnabledChange?(enabled: boolean): Promise<void> | void;
  getHealth?(): { healthy: boolean; error?: string; state?: PluginLifecycleState };
}

export type RegisteredPluginRecord = {
  plugin: VectrailPlugin;
  summary: PluginSummary;
};
