import type {AgentCursorState,Project} from './types';
export const editorToolLabels:Record<string,[string,string]> = {
 get_transcript:['查看字幕','Read transcript'],set_speed_ramp:['变速曲线','Speed ramp'],reverse_clip:['倒放片段','Reverse clip'],freeze_frame:['定格画面','Freeze frame'],detach_audio:['分离音频','Detach audio'],set_transition:['添加转场','Set transition'],apply_speech_rhythm:['调整口播节奏','Adjust speech rhythm'],plan_talking_head_packaging:['规划口播包装','Plan talking-head edit'],place_broll:['放置补充画面','Place B-roll'],j_cut:['处理音画衔接','Edit J-cut'],set_zoom:['调整运镜','Adjust zoom'],set_title_style:['调整标题样式','Style title'],render_code_motion:['渲染动效','Render motion'],compose_tech_split:['组合分屏','Compose split screen'],compose_opinion_cutout:['组合观点画面','Compose cutout'],set_sequence:['调整画幅','Set sequence'],set_viewer_guides:['调整辅助线','Set guides'],apply_template:['应用模板','Apply template'],auto_edit:['自动编辑','Auto edit'],clean_speech_cuts:['清理口播切点','Clean speech cuts'],find_highlights:['提取高光','Find highlights'],generate_voiceover:['生成旁白','Generate voiceover'],translate_captions:['翻译字幕','Translate captions'],batch_undo:['撤回编辑','Undo edit'],add_explainer_board:['添加讲解板','Add explainer board'],add_sfx:['添加音效','Add sound effect'],set_clip_effects:['调整特效','Adjust effects'],rembg_cutout:['抠像','Remove background'],
 get_project:['读取项目','Read project'],list_media:['浏览素材','Browse media'],list_tracks:['浏览轨道','Browse tracks'],
 add_track:['添加轨道','Add track'],set_track:['调整轨道','Adjust track'],add_clip:['放置素材','Place media'],add_title:['添加标题','Add title'],add_solid:['添加色块','Add solid'],
 set_solid_color:['调整色块','Adjust solid'],place_pip:['放置画中画','Place picture-in-picture'],set_transform:['调整画面','Adjust framing'],set_title:['调整标题','Style title'],move_clip:['移动片段','Move clip'],trim_clip:['修剪片段','Trim clip'],split_clip:['分割片段','Split clip'],duplicate_clip:['复制片段','Duplicate clip'],delete_clips:['删除片段','Remove clips'],set_speed:['调整速度','Adjust speed'],set_audio:['调整音频','Mix audio'],set_grade:['调色','Color grade'],add_transition:['添加转场','Add transition'],get_frame:['检查预览帧','Inspect frame'],look_at_media:['检查素材','Inspect media'],analyze_media:['分析素材','Analyze media'],transcribe_media:['识别语音','Transcribe media'],inspect_timeline_strip:['检查时间线','Inspect timeline'],apply_editing_resource:['应用剪辑资源','Apply editing resource'],list_editing_resources:['浏览资源','Browse resources'],audit_cuts:['检查剪辑','Inspect cuts'],consult_specialists:['咨询专项 Agent','Consult specialists'],media_generate:['生成素材','Generate media'],media_import:['导入草稿素材','Import draft media'],public_web_search:['搜索公开资料','Search public sources'],public_web_fetch:['读取公开资料','Read public sources']
};
export function editorToolLabel(name:string,english=false){return editorToolLabels[name]?.[english?1:0]??(english?'Run tool':'执行工具');}
const allowed=new Set(Object.keys(editorToolLabels).filter(k=>!['get_project','list_media','list_tracks','list_editing_resources','audit_cuts','consult_specialists','media_generate','media_import','public_web_search','public_web_fetch','plan_talking_head_packaging'].includes(k)));
export function observedEditorCursor(project:Project,tool:string,raw:AgentCursorState|undefined,phase:'running'|'done',identity:{sessionId:string;operationId:string;toolCallId?:string}):AgentCursorState|undefined{
 if(!project.workspace?.id||!allowed.has(tool)||!raw||raw.toolName!==tool)return;
 const c=raw.clipID&&project.clips.find(c=>c.id===raw.clipID);
 const asset=raw.assetID&&project.assets.find(a=>a.id===raw.assetID);
 const track=raw.trackID&&[...project.videoTracks,...project.audioTracks].find(t=>t.id===raw.trackID);
 const kind=raw.targetKind;
 if(!kind||kind==='clip'&&!c||kind==='asset'&&!asset||kind==='track'&&!track||kind==='timeline'&&(!Number.isFinite(raw.time)||Number(raw.time)<0)||kind==='inspector'&&!c)return;
 return {name:'导演',activity:editorToolLabel(tool),toolName:tool,targetKind:kind,clipID:c?c.id:undefined,clipDuration:c?c.duration:undefined,assetID:asset?asset.id:undefined,trackID:track?track.id:c?c.trackID:undefined,time:c?c.start:typeof raw.time==='number'&&Number.isFinite(raw.time)?raw.time:undefined,updatedAt:Date.now(),scope:'draft',workspaceId:project.workspace.id,phase,...identity};
}
export function startedEditorCursor(project:Project,tool:string,args:Record<string,unknown>,identity:{sessionId:string;operationId:string;toolCallId?:string}){
 const raw:AgentCursorState={name:'导演',toolName:tool,updatedAt:Date.now()};
 // The actual host tool has started. Only existing, explicit targets; no guesses about a future mutation.
 if(['look_at_media','analyze_media','transcribe_media','get_transcript'].includes(tool)&&typeof args.asset_id==='string'){raw.targetKind='asset';raw.assetID=args.asset_id;}
 else if(tool==='get_frame'){raw.targetKind='viewer';}
 else if(typeof args.clip_id==='string'&&allowed.has(tool)){raw.targetKind='clip';raw.clipID=args.clip_id;}
 else return;
 return observedEditorCursor(project,tool,raw,'running',identity);
}
export function cursorMatchesProject(cursor:AgentCursorState,project:Project){
 if(cursor.workspaceId&&cursor.workspaceId!==project.workspace?.id)return false;
 if(cursor.clipID&&!project.clips.some(c=>c.id===cursor.clipID&&(!cursor.trackID||c.trackID===cursor.trackID)&&(!Number.isFinite(cursor.time)||Math.abs(c.start-cursor.time!)<.025)&&(!Number.isFinite(cursor.clipDuration)||Math.abs(c.duration-cursor.clipDuration!)<.025)))return false;
 if(cursor.targetKind==='track'&&!([ ...project.videoTracks,...project.audioTracks].some(t=>t.id===cursor.trackID)))return false;
 if(cursor.targetKind==='asset'&&!project.assets.some(a=>a.id===cursor.assetID))return false;
 return !!cursor.targetKind;
}
