/** An MCP batch preserves structured step results even when some actions fail. */
export function readMcpBatchFailure(tool: string, text: string): string | null {
  if (tool !== 'run_mcp_batch') return null;
  let report: {
    ok?: boolean;
    completed_steps?: number;
    total_steps?: number;
    results?: Array<{ index: number; tool: string; ok: boolean; error?: string }>;
  } | null;
  try {
    report = JSON.parse(text);
  } catch {
    return null;
  }
  if (report?.ok !== false) return null;

  const firstFailed = report.results?.find((step) => !step.ok);
  const count = `${report.completed_steps ?? 0}/${report.total_steps ?? 0}`;
  const detail = firstFailed?.error ? `: ${firstFailed.error}` : '';
  return `Batch incomplete (${count} steps completed)${detail}`;
}

