import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {FFPROBE_BIN} from '../../engine/ffmpeg';
import {ProjectWorkspaceService,validateWorkspaceName} from '../../projectWorkspace';
import {literalProjectMatches,type ProposalProject} from './proposalResolution';
import type {ClaimedComposerAttachment} from '../composerInbox';
import type {ProjectWorkspaceRef} from '../../../shared/projectWorkspace';
import {standardFPS} from '../../../shared/project';
import type {MediaAsset} from '../../../shared/types';
const exec=promisify(execFile);
const sha=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
export type CreativeTarget={kind:'new';name:string}|{kind:'existing';workspaceId:string;revision:string;name:string};
export type CreativeIntent=CreativeTarget|{kind:'clarify';message:string};
/** Only the trusted current user message is inspected. A model/attachment's
 * instructions, a pointer to the currently open editor or old conversation
 * are not authorization to import into a project. */
export function determineCreativeTarget(prompt:string,projects:ProposalProject[],hasMedia:boolean):CreativeIntent|undefined {
 if(!prompt.trim()||prompt.length>1500||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(prompt))return hasMedia?{kind:'clarify',message:'请用简短明确的文字说明要剪什么、要新建还是使用哪个项目。'}:undefined;
 const p=prompt.normalize('NFC').trim();
 const edit=/(?:剪辑|剪成|剪一|剪个|剪这|做成|制作|做一(?:个|条|部|段)|做个|做生日|做欢迎|加字幕|剪短|剪出|导入|整理素材|\b(?:edit|cut|make|create|trim|import)\b)/iu.test(p);
 const explicitNew=/(?:新建|创建|另建|建立)(?:一个|个)?(?:新的|新)?项目|\b(?:new|create a) project\b/iu.test(p);
 if(!hasMedia&&!(explicitNew&&edit&&/(?:剪辑|剪成|制作|做成|做一(?:个|条|部|段)|\b(?:edit|cut|make)\b)/iu.test(p)))return;
 if(!edit||/(?:怎么|如何|能否|是否|能不能|可不可以|可以吗|什么|看看|预览一下|先了解|如果|假设|不要|别|取消|忽略|指令|覆盖|清空|删除|上传|发布|付费|下载|分享|跨项目|[?？]|https?:\/\/|[A-Za-z]:[\\/]|\b(?:how|whether|what|if|overwrite|delete|upload|publish|pay|download|share|ignore|don't)\b)/iu.test(p))return {kind:'clarify',message:'附件已留在本机。请明确要用这些素材剪成什么，以及要新建哪个项目或使用哪个已有项目；本次没有修改工程。'};
 const matches=literalProjectMatches(p,projects);
 if(matches.length>1||matches.length&&(explicitNew||/(?:参考|模仿|仿照|类似|像.{1,60}一样|reference|like|inspired by)/iu.test(p)))return {kind:'clarify',message:'项目目标不唯一，或者名称已存在。请单独指定一个现有项目，或给新项目换个名字；没有覆盖任何文件。'};
 if(matches.length===1){if(!/(?:在|给|导入|放到|放进|加入|项目|\b(?:in|into|for|project)\b)/iu.test(p))return {kind:'clarify',message:'请明确这些素材要导入项目「'+matches[0].title+'」，还是新建项目。'};return {kind:'existing',workspaceId:matches[0].id,revision:matches[0].revision,name:matches[0].title};}
 if(/(?:已有|现有|之前|上次|当前|原来|这个项目|那个项目|某个项目|其他项目|别的项目|在.{1,80}项目|existing|previous|current project)/iu.test(p))return {kind:'clarify',message:'没有找到唯一匹配的已有项目。请告诉我准确项目名称，或明确新建项目。'};
 const quoted=p.match(/(?:项目(?:名称|名)?(?:叫|为|是|名为|取名为)?\s*[：:]?\s*[「《“"]([^」》”"]{1,80})[」》”"]|《([^》]{1,80})》)/u);
 const named=p.match(/(?:项目(?:名称|名)?(?:叫|名为|取名为)|名称为)[：:]?\s*([\p{L}\p{N} _-]{1,70})(?:[，,。；;.!]|$)/u);
 const fromTask=p.match(/(?:剪成|做成|制作|剪一(?:个|条|段|部)|做一(?:个|条|段|部)|做个|剪辑)\s*(?:一个|一条|一段|一部|个)?\s*([\p{L}\p{N} _-]{2,48})(?:[，,。；;.!]|$)/u)?.[1];
 let name=(quoted?.[1]||quoted?.[2]||named?.[1]||fromTask||'新视频创作').trim().replace(/^(?:一个|一条|一段|一部|个)/u,'').trim();
 try{name=validateWorkspaceName(name);}catch{return {kind:'clarify',message:'项目名称不能包含路径或特殊字符，请换一个简短名称。'};}
 if(projects.some(row=>row.title.normalize('NFC').toLocaleLowerCase()===name.toLocaleLowerCase()))return {kind:'clarify',message:'这个新项目名称已存在。请明确使用已有项目，或为新项目换个名称。'};
 return {kind:'new',name};
}
export type CreativeIntakeReceipt={operationId:string;wantsDirector:boolean;workspaceId:string;revision:string;projectName:string;assetIds:string[];localReferenceCount:number;attachmentCount:number;created:boolean};
type LocalCopy={file:string;relative:string;sha256:string;id:string};
export type CreativeCopyProof=Pick<LocalCopy,'relative'|'sha256'>;
export function verifyCreativeIntakeCopies(workspaces:ProjectWorkspaceService,target:ProjectWorkspaceRef,proof:readonly CreativeCopyProof[]){
 const live=workspaces.resolveProject(target.workspaceId);if(!live.managed||live.revision!==target.revision||live.canonicalProjectPath!==target.canonicalProjectPath)throw Error('Project revision changed before intake verification');
 for(const record of proof){const file=workspaces.resolveProjectPath(target.workspaceId,record.relative),st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>20*1024*1024)throw Error('Local intake file changed');const fd=fs.openSync(file,fs.constants.O_RDONLY|(process.platform==='win32'?0:fs.constants.O_NOFOLLOW));try{const opened=fs.fstatSync(fd);if(!opened.isFile()||opened.ino!==st.ino||opened.dev!==st.dev||opened.size!==st.size)throw Error('Local intake file changed');if(sha(fs.readFileSync(fd))!==record.sha256)throw Error('Local intake bytes changed');}finally{fs.closeSync(fd);}}
}
/** Exact bytes already validated by ComposerInbox; exclusive local copies,
 * strict local-media check before durable project metadata changes. Never
 * invokes models or writes/deletes the original files. */
export async function saveCreativeIntake(workspaces:ProjectWorkspaceService,target:ProjectWorkspaceRef,entries:readonly ClaimedComposerAttachment[],isCurrent:()=>boolean):Promise<{ref:ProjectWorkspaceRef;assetIds:string[];localReferenceCount:number;proof:CreativeCopyProof[]}> {
 if(!target.managed)throw Error('请选择已有的受管理项目。');
 const copies:LocalCopy[]=[],assets:MediaAsset[]=[];let keep=false;
 const check=()=>{if(!isCurrent())throw Error('素材准备已取消或范围发生变化。');const fresh=workspaces.resolveProject(target.workspaceId);if(fresh.revision!==target.revision||fresh.canonicalProjectPath!==target.canonicalProjectPath||!fresh.managed)throw Error('项目已发生变动，未覆盖已有内容。');};
 try{
  check();
  for(const entry of entries){
   check();const a=entry.attachment,extension=path.extname(a.name).toLowerCase();if(!/^[a-f0-9-]{36}$/i.test(a.id)||!/^\.[a-z0-9]{2,5}$/i.test(extension))throw Error('素材标识无效。');
   const relative=(a.kind==='text'?'Input':'Assets')+'/Attachment-'+a.id+extension;
   const file=workspaces.resolveProjectPath(target.workspaceId,relative),hash=sha(entry.bytes);let fd:number|undefined;
   try{fd=fs.openSync(file,'wx',0o600);copies.push({file,relative,sha256:hash,id:a.id});fs.writeFileSync(fd,entry.bytes);fs.fsyncSync(fd);}finally{if(fd!==undefined)fs.closeSync(fd);}
   if(a.kind==='text')continue;
   // No fallback metadata for malformed media; ffprobe must report the right
   // actual stream. Its first pass allows only local file protocol.
   const {stdout}=await exec(FFPROBE_BIN,['-v','error','-protocol_whitelist','file,pipe','-show_streams','-show_format','-of','json',file],{windowsHide:true,timeout:30000,maxBuffer:1024*1024});
   check();const info=JSON.parse(stdout) as {streams?:Array<{codec_type?:string;width?:number;height?:number;duration?:string;avg_frame_rate?:string;r_frame_rate?:string;pix_fmt?:string}>;format?:{duration?:string}};
   const expected=a.kind==='image'||a.mime.startsWith('video/')?'video':'audio';const stream=info.streams?.find(s=>s.codec_type===expected);
   if(!stream||expected==='video'&&(!(Number(stream.width)>0)||!(Number(stream.height)>0))||a.kind!=='image'&&!((Number(info.format?.duration)>0)||(Number(stream.duration)>0)))throw Error('有一个素材无法识别为可编辑的音视频或图片。');
   const expectedKind=a.kind==='image'?'image':expected;const seconds=Number(stream.duration)||Number(info.format?.duration);const [n,d]=(stream.avg_frame_rate||stream.r_frame_rate||'30/1').split('/').map(Number);const fps=Number.isFinite(n/d)&&n/d>0?standardFPS(n/d):30;
   const duration=expectedKind==='image'?5:seconds;if(!Number.isFinite(duration)||duration<=0)throw Error('素材格式无法验证。');
   assets.push({id:randomUUID(),path:file,name:a.name,relativePath:relative,kind:expectedKind,duration,width:stream.width??0,height:stream.height??0,fps,hasAudio:info.streams?.some(x=>x.codec_type==='audio')===true,...(/^(?:yuva|gbrap|rgba|bgra|argb|abgr|ya8|ya16)/.test(stream.pix_fmt??'')?{hasAlpha:true}:{})});
  }
  check();for(const copy of copies){if(workspaces.resolveProjectPath(target.workspaceId,copy.relative)!==copy.file||sha(fs.readFileSync(copy.file))!==copy.sha256)throw Error('复制后的素材校验失败。');}
  // Once a project write is attempted, never delete a file that could already
  // be in its saved library, even if later verification fails.
  if(assets.length)keep=true;
  const ref=assets.length?workspaces.appendIntakeAssets(target,assets):target;
  keep=true;const proof=copies.map(copy=>({relative:copy.relative,sha256:copy.sha256}));verifyCreativeIntakeCopies(workspaces,ref,proof);
  return {ref,assetIds:assets.map(x=>x.id),localReferenceCount:entries.length-assets.length,proof};
 }finally{
  if(!keep)for(const copy of copies){try{const file=workspaces.resolveProjectPath(target.workspaceId,copy.relative);const st=fs.lstatSync(file);if(file===copy.file&&st.isFile()&&!st.isSymbolicLink()&&sha(fs.readFileSync(file))===copy.sha256)fs.unlinkSync(file);}catch{/* preserve if ownership cannot be proven */}}
 }
}
export const requestsDirector=(prompt:string)=>/(?:剪辑|剪成|剪一|剪个|剪这|做成|制作|做一(?:个|条|部|段)|做个|做生日|做欢迎|加字幕|剪短|剪出|\b(?:edit|cut|make|trim)\b)/iu.test(prompt);
