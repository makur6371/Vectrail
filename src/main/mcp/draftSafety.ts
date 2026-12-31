import fs from 'node:fs';
import path from 'node:path';
import type { ProjectStore } from '../state';

// An editing draft may create private derived-media caches for preview, but it
// cannot publish files, persist project metadata, start network tasks or use a
// renderer plugin bound to the live store. These tools require a separate,
// explicitly authorized operation outside the editing transaction.
const UNSAFE_IN_DRAFT = new Set([
  'save_project',
  'export',
  'export_nle_project',
  'export_captions',
  'download_media',
  'resolve_media_link',
  'import_media_link',
  'list_media_import_tasks',
  'note_media',
  'generate_voiceover',
  'translate_captions',
  'rembg_cutout',
  'replay_actions',
]);

/** Use this to omit unconditional side-effect tools from a draft's palette.
 * Argument-specific restrictions are still checked at execution time. */
export function isDraftToolAvailable(name: string): boolean {
  return !UNSAFE_IN_DRAFT.has(name);
}

/** Called at the shared tool execution boundary, including every nested batch step. */
export function assertDraftToolSafe(store: ProjectStore, name: string, args: Record<string, unknown>): void {
  if (!store.isDraft) return;
  if(name==='preview_code_motion'||name==='render_code_motion'){
    if(args.image_path!==undefined){
      if(typeof args.image_path!=='string'||!path.isAbsolute(args.image_path)||!store.project.assets.some(a=>a.kind==='image'&&[a.path,a.playablePath].some(p=>p&&path.resolve(p)===path.resolve(args.image_path as string))))throw Error('Use a real image asset in this project; arbitrary image paths are not authorized in an Agent draft.');
    }
    if(args.html_path!==undefined){
      if(typeof args.html_path!=='string'||!path.isAbsolute(args.html_path)||!store.project.workspace?.id||!store.filePath)throw Error('Local scene files require a saved managed project.');
      const root=fs.realpathSync(path.dirname(store.filePath)),file=fs.realpathSync(args.html_path),rel=path.relative(root,file);
      if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||!['.html','.htm'].includes(path.extname(file).toLowerCase())||fs.lstatSync(args.html_path).isSymbolicLink())throw Error('Local HTML scene must be inside the authorized project. Import or create it there explicitly.');
    }
  }

  if (!isDraftToolAvailable(name) || (name === 'apply_template' && Boolean(args.use_rembg))) {
    throw new Error(`Tool "${name}" is unavailable inside an uncommitted editing draft. Commit or discard the draft, then perform this operation separately.`);
  }
}
