export type ComposerScopeKind='home'|'project';
export type ComposerAttachmentKind='image'|'text'|'media';
export type ComposerAttachmentMime='image/png'|'image/jpeg'|'image/webp'|'text/plain'|'text/markdown'|'application/json'|'video/mp4'|'video/webm'|'audio/mpeg'|'audio/wav';
export interface ComposerAttachment {
 id:string;kind:ComposerAttachmentKind;name:string;mime:ComposerAttachmentMime;size:number;
 /** Local preview only; never persist this in model history. */
 previewDataUrl?:string;
}
export interface ComposerAttachmentContext {
 scopeKey:string|null;
 imageSendReady:boolean;
 creativeIntakeReady?:boolean;
 textSendReady?:boolean;localReferenceReady:boolean;
 explanation:string;
}
export interface ComposerStageInput {name:string;mime:string;bytes:Uint8Array}
export interface ComposerTurnAttachments {scopeKey:string;ids:string[]}
export const COMPOSER_MAX_ATTACHMENTS=4;
export const COMPOSER_MAX_BYTES=20*1024*1024;
export const COMPOSER_IMAGE_MAX=8*1024*1024;
export const COMPOSER_TEXT_MAX=512*1024;
export const COMPOSER_MEDIA_MAX=16*1024*1024;
