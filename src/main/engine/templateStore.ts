import fs from 'node:fs';
import path from 'node:path';
import {
  EditingTemplateRecipe,
  sanitizeUserTemplate,
  sanitizeUserTemplateList,
} from '../../shared/editingTemplates';
import { getCacheDir } from './ffmpeg';

function userTemplatesFile(): string {
  return path.join(getCacheDir('Templates'), 'user-templates.json');
}

/**
 * Loads custom user editing templates persisted under the Vectrail Templates cache folder.
 */
export function listUserTemplates(): EditingTemplateRecipe[] {
  try {
    const file = userTemplatesFile();
    if (!fs.existsSync(file)) return [];
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return sanitizeUserTemplateList(raw).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  } catch {
    return [];
  }
}

function writeUserTemplates(items: EditingTemplateRecipe[]): EditingTemplateRecipe[] {
  const file = userTemplatesFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(items, null, 2), 'utf8');
  return items;
}

/**
 * Inserts or updates a custom editing template and returns the updated sorted list.
 */
export function saveUserTemplate(raw: unknown): EditingTemplateRecipe[] {
  const sanitized = sanitizeUserTemplate(raw);
  if (!sanitized) {
    throw new Error('Template requires both a name and prompt.');
  }
  const existing = listUserTemplates().filter((item) => item.id !== sanitized.id);
  return writeUserTemplates([sanitized, ...existing]);
}

/**
 * Deletes a custom editing template by ID and returns the remaining list.
 */
export function deleteUserTemplate(id: string): EditingTemplateRecipe[] {
  const targetId = id.trim();
  if (!targetId) return listUserTemplates();
  const remaining = listUserTemplates().filter((item) => item.id !== targetId);
  return writeUserTemplates(remaining);
}

/**
 * Merges an imported JSON array or `{ templates: [...] }` bundle into custom user templates.
 */
export function importUserTemplates(raw: unknown): { importedCount: number; templates: EditingTemplateRecipe[] } {
  const incoming = sanitizeUserTemplateList(raw);
  if (!incoming.length) {
    throw new Error('No valid templates found in imported file.');
  }
  const byId = new Map<string, EditingTemplateRecipe>();
  for (const item of listUserTemplates()) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    byId.set(item.id, item);
  }
  const merged = [...byId.values()].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  return {
    importedCount: incoming.length,
    templates: writeUserTemplates(merged),
  };
}
