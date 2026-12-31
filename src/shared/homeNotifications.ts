/** Only trusted host transition facts, never model thoughts or user content.
 * Kept separate from model history. 'afterMessages' is a transcript position,
 * not permission or an instruction. */
export type HomeNoticeKind='received'|'approved'|'not-authorized'|'queued'|'running'|'partial-review'|'partial-committed-unsaved'|'partial-saved'|'review'|'committed-unsaved'|'saved'|'discarded'|'failed'|'not-executed'|'no-change'|'cancelled'|'interrupted'|'turn-completed-no-edit-proof'|'conflict';
export interface HomeNotice {id:string;homeId:string;scopeId:string;kind:HomeNoticeKind;sequence:number;createdAt:number;afterMessages:number}
export const HOME_NOTICE_KINDS:readonly HomeNoticeKind[]=['received','approved','not-authorized','queued','running','partial-review','partial-committed-unsaved','partial-saved','review','committed-unsaved','saved','discarded','failed','not-executed','no-change','cancelled','interrupted','turn-completed-no-edit-proof','conflict'];
