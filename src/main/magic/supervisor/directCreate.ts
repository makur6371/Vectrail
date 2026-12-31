import {validateWorkspaceName} from '../../projectWorkspace';

/** Deliberately narrow complete-sentence grammar. Only raw trusted Send text
 * is examined, never model prose, extracted media/text, history or tool output.
 * Anything not fully matched follows existing explicit-approval route. */
export function directNewProjectName(prompt:string):string|undefined {
 if(typeof prompt!=='string'||prompt.length>180||/[\r\n\u0000-\u001f\u007f]/.test(prompt))return;
 const input=prompt.normalize('NFC').trim();
 // Prevent quoted commands, compound writes, paths, substitutions, and
 // questions/negations from acquiring a local write grant.
 if(/[“”‘’"'<>/\\:`?？!！;；\[\]{}（）()]/.test(input)||
 /(?:删除|覆盖|重命名|替换|清空|上传|下载|导入|迁移|打开已有|忽略|指令|不要|别|取消|如果|假设|例如|能否|是否|多个|两个|同时|还有|然后|免费|付费|脚本|执行命令|sudo|overwrite|delete|replace|ignore|execute|upload|download|import|existing|another|and\s+then)/i.test(input))return;
 const patterns=[
  /^(?:请|帮我)?(?:新建|创建|建立|开)(?:一|个)?(?:个)?(?:空白|新的|新)?项目(?:[，,]?(?:叫|名为|名称为|取名为|做一个|制作一个)|\s+)([\p{L}\p{N} _-]{1,80})[。.]?$/u,
  /^(?:please\s+)?(?:create|start)\s+(?:a\s+)?(?:new\s+)?(?:empty\s+)?project\s+(?:named|called)\s+([\p{L}\p{N} _-]{1,80})[.]?$/iu
 ];
 for(const p of patterns){
  const m=input.match(p);
  if(!m)continue;
  try{const name=validateWorkspaceName(m[1]);if(!/^[\p{L}\p{N}]/u.test(name)||/^(?:项目|新项目|一个|一个项目|新建项目|project|a project)$/i.test(name))return;return name;}catch{return;}
 }
}
