import fs from 'node:fs';
import path from 'node:path';

/**
 * Windows editors (Notepad, PowerShell 5.1 `Set-Content -Encoding utf8`) and
 * many JSON tooling chains write a UTF-8 BOM. `JSON.parse` rejects a leading
 * BOM, which would make a perfectly valid `--args-file` / `--params-file`
 * unusable. Strip it before parsing.
 */
export function stripJsonBom(raw: string): string {
  return raw.replace(/^\uFEFF/, '');
}

export function parseJsonFlag(
  flags: Record<string, string | boolean>,
  inlineName: string,
  fileName: string
): Record<string, unknown> | undefined {
  const file = flagStr(flags, fileName);
  if (file) {
    const resolved = path.resolve(file);
    if (!fs.existsSync(resolved)) throw new Error(`JSON file not found: ${resolved}`);
    const parsed = JSON.parse(stripJsonBom(fs.readFileSync(resolved, 'utf8'))) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`--${fileName} must contain a JSON object`);
    }
    return parsed as Record<string, unknown>;
  }
  const inline = flagStr(flags, inlineName);
  if (inline) {
    const parsed = JSON.parse(stripJsonBom(inline)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`--${inlineName} must contain a JSON object`);
    }
    return parsed as Record<string, unknown>;
  }
  return undefined;
}

function flagStr(flags: Record<string, string | boolean>, name: string): string | undefined {
  const v = flags[name];
  if (typeof v === 'string' && v.trim()) return v.trim();
  return undefined;
}
