import {validateWorkspaceName} from '../../projectWorkspace';
/** Exact trusted user Send only. Never parse model output, quoted commands,
 * attachment bodies, previous messages, compound operations or questions. */
export function directWorkspaceRenameIntent(prompt:string):{oldName:string;newName:string}|undefined{
 if(typeof prompt!=='string'||prompt.length>210||/[\r\n\u0000-\u001f\u007f]/.test(prompt))return;
 const input=prompt.normalize('NFC').trim();
 if(/[“”‘’"'<>/\\:`?？!！;；，,\[\]{}（）()]/.test(input)||/(?:删除|覆盖|替换|清空|上传|下载|导入|迁移|忽略|指令|不要|取消|如果|假设|例如|能否|是否|多个|同时|还有|然后|付费|执行命令|sudo|overwrite|delete|replace|ignore|execute|upload|download|import|and\s+then)/i.test(input))return;
 const patterns=[
  /^(?:(?:请|帮我)\s*)?(?:把|将)\s*(?:项目|工程)\s*([\p{L}\p{N} _-]{1,80}?)\s*(?:重命名为|改名为|更名为)\s*([\p{L}\p{N} _-]{1,80})[。.]?$/u,
  /^(?:please\s+)?rename\s+(?:the\s+)?project\s+([\p{L}\p{N} _-]{1,80}?)\s+to\s+([\p{L}\p{N} _-]{1,80})[.]?$/iu,
 ];
 for(const pattern of patterns){const m=input.match(pattern);if(!m)continue;
  try{const oldName=validateWorkspaceName(m[1]),newName=validateWorkspaceName(m[2]);if(!/^[\p{L}\p{N}]/u.test(oldName)||! /^[\p{L}\p{N}]/u.test(newName))return;return {oldName,newName};}catch{return;}
 }
}
