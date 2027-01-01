/** Pure saved project inventory. Does not touch current ProjectStore, SDK
 * sessions, approval tokens or task state. Never read media bytes. */
import fs from 'node:fs';
import {savedWorkspaceQuery} from '../../../shared/workbenchReadQuery';
import {getWorkspaceProjectPaths} from '../../settings';
import type {ProjectWorkspaceService} from '../../projectWorkspace';
import type {WorkbenchResult} from './workbench';
const safe=(value:unknown)=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f]/g,'').split(/[\\/]/).at(-1)!.replace(/[<>{}\[\]()*_#`!|]/g,' ').slice(0,100):'未命名';
const count=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0?x:0;
const LIMIT=40;
export function answerSavedWorkspaceQuery(workspace:ProjectWorkspaceService,homeId:string,prompt:string):WorkbenchResult|undefined{
 const q=savedWorkspaceQuery(prompt);if(!q)return;
 const out=(summary:string):WorkbenchResult=>({statusOnly:true,ok:true,homeSessionId:homeId,summary,state:'complete'});
 try{
  const known=getWorkspaceProjectPaths(),selected:string[]=[];let bytes=0;
  // This synchronous quick read must stay small while rendering/editing is
  // active. Reject large or nonregular indexed files before reading JSON.
  for(const file of known.slice(0,LIMIT)){
   try{const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>4*1024*1024||bytes+st.size>16*1024*1024)continue;
    bytes+=st.size;selected.push(file);}catch{/* unavailable, no fallback scan */}
  }
  const cards=workspace.list(selected),valid=cards.filter(c=>c.exists&&c.workspaceId&&c.revision),shown=valid.slice(0,20),prefix='已保存工程快照（不含编辑器中的未保存草稿，也未打开项目；本次没有调用模型）。';
  if(q.kind==='list')return out(prefix+'\n已登记 '+known.length+' 个项目，本次读取 '+cards.length+' 个，其中 '+valid.length+' 个可读。'+(known.length>cards.length?' 其余因数量、体积或可访问性限制未读取。':'')+'\n'+shown.map(c=>'- '+safe(c.title)+'：'+count(c.clipCount)+' 个片段，'+count(c.assetCount)+' 个素材').join('\n')+(valid.length>shown.length?'\n只展示前20个。':''));
  if(known.length!==cards.length||cards.length!==valid.length)return out(prefix+'\n部分已登记项目未读取或不可用，无法在本次有限快照中确认项目名称唯一。请等待小V正常回合或从项目列表直接选择。');
  const matching=valid.filter(c=>c.title===q.name);
  if(matching.length!==1)return out(prefix+'\n未找到唯一的同名已保存工程。请使用完整项目名称。');
  const card=matching[0],ref=workspace.resolveProject(card.workspaceId!);
  if(ref.revision!==card.revision||ref.displayName!==q.name)return out(prefix+'\n工程版本已变化，请再次查询。');
  if(q.kind==='summary')return out(prefix+'\n「'+safe(card.title)+'」：'+count(card.clipCount)+' 个片段，'+count(card.assetCount)+' 个素材。');
  const page=workspace.listProjectMedia({workspace_id:ref.workspaceId,revision:ref.revision,limit:20,offset:0});
  return out(prefix+'\n「'+safe(card.title)+'」已登记 '+page.total+' 个素材（未检查文件是否在线或读取媒体内容）：\n'+page.media.map(m=>'- '+safe(m.name)+' · '+m.kind).join('\n')+(page.next_offset!==null?'\n仅展示前20项。':''));
 }catch{return out('已保存工程快照暂时不可用，未读取正在编辑的草稿、未切换工程或调用模型。请稍后重新查询。');}
}
