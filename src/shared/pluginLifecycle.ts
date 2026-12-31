import type { PluginSummary } from './djiTypes';
export function pluginStateLabel(plugin: PluginSummary): [string, string] {
  switch (plugin.state ?? (!plugin.enabled ? 'disabled' : plugin.healthy ? 'unverified' : 'error')) {
    case 'disabled': return ['已停用', 'Disabled'];
    case 'unverified': return ['待检查', 'Not verified'];
    case 'needs_dependency': return ['依赖缺失', 'Dependency missing'];
    case 'needs_configuration': return ['需配置', 'Needs configuration'];
    case 'ready': return ['已就绪', 'Ready'];
    case 'busy': return ['使用中', 'In use'];
    case 'unsupported': return ['平台不支持', 'Unsupported'];
    case 'error': return ['异常', 'Error'];
  }
}
