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
  if (!isDraftToolAvailable(name) || (name === 'apply_template' && Boolean(args.use_rembg))) {
    throw new Error(`Tool "${name}" is unavailable inside an uncommitted editing draft. Commit or discard the draft, then perform this operation separately.`);
  }
}
