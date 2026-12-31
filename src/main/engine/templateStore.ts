import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import {
  EditingTemplateRecipe,
  sanitizeUserTemplate,
  sanitizeUserTemplateList,
} from '../../shared/editingTemplates';
import { getDurableDataDir } from './ffmpeg';

function userTemplatesFile(): string {
  return path.join(getDurableDataDir('Templates'), 'user-templates.json');
}

/**
 * Loads custom user editing templates persisted under the Vectrail Templates cache folder.
 */
export function listUserTemplates(): EditingTemplateRecipe[] {
  try {
    const file = userTemplatesFile();
    let text: string;
    try { text = fs.readFileSync(file,'utf8'); }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []; throw err; }
    const raw: unknown = JSON.parse(text);
    const items = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as {templates?:unknown[]}).templates) ? (raw as {templates:unknown[]}).templates : undefined;
    if (!items) throw new Error('Invalid user template list');
    const sanitized = sanitizeUserTemplateList(items);
    if (sanitized.length !== items.length) throw new Error('Invalid or duplicate existing template record');
    return sanitized.sort((a,b)=>(b.createdAt??0)-(a.createdAt??0));
  } catch {
    throw new Error('Vectrail user templates are unreadable. Check permissions or restore a known-good backup. Existing templates were not overwritten.');
  }
}

function writeUserTemplates(items: EditingTemplateRecipe[]): EditingTemplateRecipe[] {
  const file = userTemplatesFile(), tmp = file + '.tmp-' + process.pid + '-' + randomBytes(8).toString('hex');
  let fd: number|undefined;
  try {
    fd=fs.openSync(tmp,'wx',0o600);
    fs.writeFileSync(fd,JSON.stringify(items,null,2),'utf8');
    fs.fsyncSync(fd); fs.closeSync(fd); fd=undefined;
    fs.renameSync(tmp,file);
  } finally {
    if(fd!==undefined)fs.closeSync(fd);
    try{fs.unlinkSync(tmp);}catch{/* never delete existing records */}
  }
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
