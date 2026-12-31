/** Internal authorization metadata, never a list of already wired model tools. */
export type Role = 'supervisor' | 'project';
export type Risk = 'read' | 'draft' | 'workspace-write' | 'model-use' | 'network' | 'install' | 'delete' | 'credential' | 'publish' | 'paid-plugin';
export type Capability = { id: string; role: Role; risk: Risk; bridge: 'existing-draft' | 'existing-service' | 'planned' };
const entries = (role: Role, risk: Risk, bridge: Capability['bridge'], ids: readonly string[]) =>
  ids.map(id=>({id,role,risk,bridge}));
// Only the actual currently exposed native whitelist is executable in project drafts.
// It remains the agent/runtime's final allowlist and plugin gate: this catalog never
// grants more permissions than the existing tool dispatcher.
const projectRead = ['discover_import_capability','list_plugins','inspect_ffmpeg','get_workspace_preferences','get_project','list_media','list_looks','get_transcript','search_media','list_skills','get_skill','analyze_media','list_editing_resources','get_editing_resource','list_templates','get_template','audit_cuts'];
const projectDraft = ['detect_silence','apply_speech_rhythm','plan_talking_head_packaging','multicam_switch','add_clip','add_title','add_solid','set_solid_color','move_clip','trim_clip','split_clip','delete_clips','duplicate_clip','set_speed','set_speed_ramp','reverse_clip','freeze_frame','detach_audio','set_grade','set_audio','set_transition','set_transform','set_mask','place_broll','place_pip','j_cut','set_chroma_key','set_luma_key','set_stabilize','set_zoom','set_title_style','set_sequence','add_track','set_track','set_marker','delete_markers','set_in_out','set_captions','set_clip_effects','apply_editing_resource','add_explainer_board','add_sfx'];
export const CAPABILITIES: readonly Capability[] = Object.freeze([
  ...entries('project','read','existing-draft',projectRead),
  ...entries('project','draft','existing-draft',projectDraft),
  ...entries('supervisor','read','planned',['workspace.list','workspace.get','material.list','task.list','task.get']),
  ...entries('supervisor','read','existing-service',['plugin.list','dependency.doctor','provider.list']),
  ...entries('supervisor','workspace-write','planned',['workspace.create','workspace.rename','workspace.open','material.reference','task.cancel']),
  ...entries('supervisor','model-use','planned',['task.delegate']),
  ...entries('supervisor','network','existing-service',['dependency.probe']),
  ...entries('supervisor','install','existing-service',['dependency.install','dependency.import-offline','dependency.use-system','plugin.enable','plugin.disable']),
  ...entries('supervisor','delete','planned',['workspace.delete','material.delete']),
  ...entries('supervisor','credential','existing-service',['provider.save','provider.delete','provider.select']),
  ...entries('supervisor','network','planned',['material.download','material.import-link']),
  ...entries('project','workspace-write','existing-service',['project.save','project.export','project.export-captions','project.export-nle']),
  ...entries('project','paid-plugin','existing-service',['plugin.voiceover','plugin.translate','plugin.rembg']),
  ...entries('supervisor','publish','planned',['workspace.publish']),
].map(c=>Object.freeze(c)));
export function capabilityFor(role:Role,id:string):Capability|undefined {return CAPABILITIES.find(c=>c.role===role&&c.id===id);}
export function requiresApproval(cap:Capability):boolean {return cap.risk!=='read'&&cap.risk!=='draft'&&cap.risk!=='workspace-write';}
