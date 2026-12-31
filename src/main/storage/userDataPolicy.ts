/** Read-only directory retention classification. Unknown data is always
 * protected; no script here deletes user files or scans/reads their contents. */
import fs from 'node:fs';
import path from 'node:path';
import {resolveAppDataRoot} from '../engine/ffmpeg';

type Retention='preserve'|'regenerable-reference-check'|'expensive-recompute';
export interface UserDataDirectoryInfo {
  id:string; relativePath:string; labelZh:string; retention:Retention;
  state:'present'|'missing'|'unavailable'|'linked'; automaticCleanup:false;
}
const entries:ReadonlyArray<readonly [string,string,Retention]>=[
  ['Config','配置与提供商','preserve'],['Templates','自定义模板','preserve'],['Skills','用户Skills','preserve'],['Notes','素材笔记','preserve'],
  ['WorkMemory','长线目标与工作任务','preserve'],['FullPiSessions','完整 Pi SDK 会话与中断恢复','preserve'],['AgentSessions','项目对话','preserve'],['SupervisorWorkbench','总Agent历史与任务','preserve'],['SpecialistWorkbench','专项协作历史','preserve'],
  ['Recovery','未保存工程恢复','preserve'],['Plugins','插件依赖与记录','preserve'],['Toolchain','工具链','preserve'],['Models','本地模型','preserve'],
  ['Voiceovers','项目生成配音','preserve'],['Cutouts','项目抠像素材','preserve'],['CodeMotion','项目生成动效','preserve'],['Boards','项目生成图板','preserve'],['SFX','项目音效素材','preserve'],
  ['Analysis','转写与分析','expensive-recompute'],['Thumbs','缩略图','regenerable-reference-check'],['Scrub','拖动预览','regenerable-reference-check'],
  ['Waveforms','波形','regenerable-reference-check'],['Playable','播放代理','regenerable-reference-check'],['Runtime','运行时连接文件','preserve']
];
export function userDataRetention(relativePath:string):Retention{
  const top=relativePath.split(/[\\/]/)[0];
  return entries.find(e=>e[0].toLowerCase()===top.toLowerCase())?.[2]??'preserve';
}
export function getUserDataDirectoryPolicy():{root:string;directories:UserDataDirectoryInfo[];defaultUninstallPolicy:'preserve-app-data';actualUninstallVerified:false;cleanupRequiresIndexedReferenceCheck:true}{
  const root=resolveAppDataRoot();
  // Fixed top-level directories only; no idle recursive scan and no file
  // contents or provider/session information.
  const directories=entries.map(([relativePath,labelZh,retention]):UserDataDirectoryInfo=>{
    let state:UserDataDirectoryInfo['state'];
    try{const stat=fs.lstatSync(path.join(root,relativePath));state=stat.isSymbolicLink()?'linked':stat.isDirectory()?'present':'unavailable';}
    catch(e){state=(e as NodeJS.ErrnoException).code==='ENOENT'?'missing':'unavailable';}
    return {id:relativePath,relativePath,labelZh,retention,state,automaticCleanup:false};
  });
  return {root,directories,defaultUninstallPolicy:'preserve-app-data',actualUninstallVerified:false,cleanupRequiresIndexedReferenceCheck:true};
}
