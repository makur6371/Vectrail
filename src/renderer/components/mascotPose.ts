import type {WorkbenchEvent,WorkbenchResult} from '../../main/magic/supervisor/workbench';
import type {AgentSessionItem} from '../../shared/agentTypes';
import type {GroupEvent,GroupRecord} from '../../main/magic/specialists/workbench';
export type MascotPose='idle'|'plan'|'project'|'handoff'|'inspect'|'waiting'|'review'|'success'|'cursor'|'cut'|'play'|'subtitle'|'audio'|'material'|'error'|'cancel';
export interface MascotVisual {pose:MascotPose;label:[string,string];motionKey?:string}
const visual=(pose:MascotPose,zh:string,en:string,motionKey?:string):MascotVisual=>({pose,label:[zh,en],...(motionKey?{motionKey}:{})});
export const idleMascot=visual('idle','待命','Ready');
const groups:Record<string,MascotPose>=Object.fromEntries(Object.entries({
 cursor:['move_clip','duplicate_clip','set_transform','set_sequence','add_track','set_track','set_marker','set_in_out','ui_action','set_zoom','set_mask','set_grade','set_transition'],
 cut:['trim_clip','split_clip','delete_clips','set_speed','set_speed_ramp','reverse_clip','freeze_frame','apply_speech_rhythm','j_cut'],
 play:['playback','get_frame','look_at_media','preview_code_motion','render_code_motion','preview_editing_resource','export'],
 subtitle:['add_title','set_title_style','set_captions','get_transcript','transcribe_media'],
 audio:['set_audio','detach_audio'],
 material:['list_media','import_media','download_media','search_media','add_clip','place_broll','place_pip','analyze_media','note_media','add_solid','apply_editing_resource'],
 inspect:['workspace_list','workspace_list_media','inspect_model_inventory','web_fetch_public','web_search_public','workspace_task_status','get_project','get_ui_state','inspect_ffmpeg','list_plugins','list_editing_resources','get_editing_resource','get_workspace_preferences','discover_import_capability'],
 project:['workspace_create','workspace_import_reference','workspace_import_phone_staged'],
 plan:['workspace_write_brief','workspace_propose_action'],handoff:['workspace_handoff'],
}).flatMap(([pose,names])=>names.map(n=>[n,pose as MascotPose])));
export function publicToolMascot(name:string,status:'running'|'done'|'error'|'unknown',key?:string):MascotVisual {
 if(status==='error')return visual('error','工具未完成','Tool failed');
 if(status==='unknown')return visual('waiting','状态未知','Status unknown');
 const pose=Object.prototype.hasOwnProperty.call(groups,name)?groups[name]:'waiting';
 if(status==='done')return visual(pose,'工具回执已返回 · 不代表交付','Tool returned · not a delivery');
 return visual(pose,'正在执行公开工具','Running public tool',pose==='cursor'&&key?key:undefined);
}
export function supervisorMascot(input:{active?:WorkbenchEvent;pending:boolean;result?:WorkbenchResult;archive:boolean;error?:boolean}):MascotVisual{
 if(input.archive)return idleMascot;
 const p=input.active?.phase;
 if(p==='planning')return visual('plan','正在处理请求','Processing request');
 if(p==='waiting_approval')return visual('waiting','等待用户授权','Waiting for authorization');
 if(p==='review')return visual('review','草稿待审阅 · 未提交','Draft awaits review · not applied');
 if(p==='stopping')return visual('waiting','正在停止','Stopping');
 if(p==='blocked')return visual('error','任务受阻','Task blocked');
 if(p==='handoff')return visual('handoff','项目交接请求已记录 · 未执行','Handoff requested · not yet executed');
 if(p==='preparing')return visual('handoff','项目 Agent 准备接手','Project Agent preparing');
 if(p==='running'&&input.active?.taskId)return visual('handoff','项目 Agent 已接手','Project Agent working',input.active.taskId);
 if(p?.startsWith('tool-error:'))return visual('error','工具调用未完成','Tool failed');
 if(p?.startsWith('tool-completed:')){
  if(p.endsWith(':workspace_handoff'))return visual('handoff','交接请求记录 · 不代表完成','Handoff requested · not complete');
  return visual('inspect','工具已返回，等待本轮结果','Tool returned; awaiting turn result');
 }
 if(p?.startsWith('tool:'))return publicToolMascot(p.slice(5),'running',input.active?.callKey);
 if(p?.startsWith('plugin-import:'))return visual('material','参考素材任务状态','Reference media operation');
 const r=input.result;
 if(r?.statusOnly)return visual('inspect','已读取真实任务状态','Read actual task status');
 if(r?.state==='cancelled')return visual('cancel','已取消／停止','Cancelled or stopped');
 if(r&&(!r.ok||r.state==='failed'))return visual('error','本轮未完成','Not completed');
 if(r?.state==='review')return visual('review','草稿待审阅 · 未提交','Draft awaits review · not applied');
 if(r?.ok&&r.state==='complete'&&r.receipt?.kind==='timeline-committed')return visual('inspect','时间线已应用 · 保存待核验','Timeline applied · save not verified');
 if(r?.ok&&r.state==='complete'&&r.receipt?.id){
   const labels:Record<string,[string,string]>={'project-created':['新项目已建立','Project created'],'project-renamed':['项目已更名','Project renamed'],'brief-saved':['简稿已保存','Brief saved'],'reference-saved':['参考素材已保存','Reference media saved'],'timeline-saved':['本次剪辑已验证保存','Editing verified saved']};
   const label=labels[r.receipt.kind];if(label)return visual('success',label[0],label[1],r.receipt.id);
 }
 if(input.pending||p)return visual('waiting','等待本轮结果','Waiting for result');
 if(input.error)return visual('error','请求未完成','Request did not finish');
 return idleMascot;
}
export function directorToolMascot(item:AgentSessionItem,sessionId:string,runId?:string):MascotVisual{
 return item.kind==='tool'?publicToolMascot(item.toolName,item.status,runId?sessionId+':'+runId+':'+item.id:undefined):idleMascot;
}
export function specialistMascot(group:GroupRecord,event?:GroupEvent,allowMotion=false):MascotVisual{
 if(group.status==='cancelled'||group.status==='interrupted')return visual('cancel','专项已停止','Team stopped');
 if(['failed','blocked'].includes(group.status))return visual('error','专项未完成','Team not completed');
 if(group.status==='committed'&&group.savedRevision)return visual('success','实际项目已保存','Project saved',allowMotion?group.groupId+':'+group.savedRevision:undefined);
 if(group.status==='save-required')return visual('inspect','已合并 · 尚未保存','Applied · not saved');
 if(group.status==='review'||group.status==='proposed-only')return visual('review','提案／草稿待审 · 未提交','Proposal/draft awaits review · not applied');
 if(event?.type==='timeline'&&event.groupId===group.groupId&&event.event.workspaceId===group.workspaceId){
   const t=event.event;
   if(t.stage==='failed')return visual('error','执行失败','Execution failed');
   if(t.stage==='discarded')return visual('cancel','草稿已取消','Draft discarded');
   if(t.stage==='draft-applied'&&t.scope==='draft'&&t.receipt?.changes.length)return {...publicToolMascot(t.receipt.toolName,'done'),label:['实际写入草稿 · 未提交','Draft operation · not applied']};
 }
 return visual('waiting','正在协调专项','Coordinating specialists');
}
