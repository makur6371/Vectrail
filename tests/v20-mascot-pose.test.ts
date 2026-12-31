import {describe,it,expect} from 'vitest';
import type {WorkbenchResult} from '../src/main/magic/supervisor/workbench';
import type {AgentSessionItem} from '../src/shared/agentTypes';
import type {GroupRecord,GroupEvent} from '../src/main/magic/specialists/workbench';
import {supervisorMascot,directorToolMascot,specialistMascot,publicToolMascot} from '../src/renderer/components/mascotPose';
const base={archive:false,pending:false};
const result=(state:WorkbenchResult['state'],ok=true,receipt?:WorkbenchResult['receipt']):WorkbenchResult=>({ok,homeSessionId:'home',summary:'Model says DONE',state,receipt});
const event=(phase:string,taskId?:string)=>({homeSessionId:'home',phase,taskId});
describe('mascot pose uses verified host state, not model prose',()=>{
 it('supervisor pending, plans, list/inspect, approval, task handoff then real dispatch',()=>{
  expect(supervisorMascot({...base,pending:true}).pose).toBe('waiting');
  expect(supervisorMascot({...base,active:event('planning')}).pose).toBe('plan');
  expect(supervisorMascot({...base,active:event('tool:workspace_list')}).pose).toBe('inspect');
  expect(supervisorMascot({...base,active:event('tool:workspace_propose_action')}).pose).toBe('plan');
  expect(supervisorMascot({...base,active:event('waiting_approval')}).pose).toBe('waiting');
  expect(supervisorMascot({...base,active:event('tool-completed:workspace_handoff')}).motionKey).toBeUndefined();
  expect(supervisorMascot({...base,active:event('handoff','task')}).motionKey).toBeUndefined();
  expect(supervisorMascot({...base,active:event('running','task')}).motionKey).toBe('task');
 });
 it('success requires exact receipt; failures, stop, review and history never misreport',()=>{
  expect(supervisorMascot({...base,result:result('complete')}).pose).toBe('idle');
  expect(supervisorMascot({...base,result:result('complete',true,{id:'actual',kind:'project-created'})}).pose).toBe('success');
  expect(supervisorMascot({...base,result:result('complete',true,{id:'actual',kind:'timeline-committed'})}).pose).toBe('inspect');
  expect(supervisorMascot({...base,result:{...result('complete'),statusOnly:true}}).pose).toBe('inspect');
  expect(supervisorMascot({...base,result:result('cancelled',false)}).pose).toBe('cancel');
  expect(supervisorMascot({...base,result:result('failed',false,{id:'partial',kind:'project-created'})}).pose).toBe('error');
  expect(supervisorMascot({...base,active:event('review','task')}).pose).toBe('review');
  expect(supervisorMascot({...base,archive:true,active:event('running','task')}).pose).toBe('idle');
  expect(supervisorMascot({...base,result:result('complete',true,{id:'unknown',kind:'made-up' as any})}).pose).toBe('idle');
 });
 it('director public tools use specific poses, and only active cursor can request once',()=>{
  const item:AgentSessionItem={id:'id',kind:'tool',timestamp:1,toolName:'move_clip',status:'running'};
  expect(directorToolMascot(item,'s','r')).toMatchObject({pose:'cursor',motionKey:'s:r:id'});
  expect(directorToolMascot(item,'s').motionKey).toBeUndefined();
  expect(directorToolMascot({...item,status:'done'},'s','r').motionKey).toBeUndefined();
  expect(publicToolMascot('trim_clip','running').pose).toBe('cut');
  expect(publicToolMascot('get_frame','running').pose).toBe('play');
  expect(publicToolMascot('add_title','running').pose).toBe('subtitle');
  expect(publicToolMascot('set_audio','running').pose).toBe('audio');
  expect(publicToolMascot('list_media','running').pose).toBe('material');
  expect(publicToolMascot('unknown','running').pose).toBe('waiting');
  expect(publicToolMascot('move_clip','error').pose).toBe('error');
 });
 it('specialist proposals and draft receipts are not a saved result',()=>{
  const group={groupId:'g',workspaceId:'w',status:'running'} as GroupRecord;
  const receipt={type:'timeline',groupId:'g',event:{workspaceId:'w',stage:'draft-applied',scope:'draft',receipt:{toolName:'set_audio',changes:[{clipId:'c'}]}}} as unknown as GroupEvent;
  expect(specialistMascot(group,receipt).pose).toBe('audio');
  expect(specialistMascot(group,{...receipt,groupId:'other'} as GroupEvent).pose).toBe('waiting');
  expect(specialistMascot({...group,status:'proposed-only'}).pose).toBe('review');
  expect(specialistMascot({...group,status:'save-required'}).pose).toBe('inspect');
  expect(specialistMascot({...group,status:'committed'}).pose).toBe('waiting');
  expect(specialistMascot({...group,status:'committed',savedRevision:'actual'},undefined,false)).toMatchObject({pose:'success'});
  expect(specialistMascot({...group,status:'committed',savedRevision:'actual'},undefined,false).motionKey).toBeUndefined();
  expect(specialistMascot({...group,status:'committed',savedRevision:'actual'},undefined,true).motionKey).toBe('g:actual');
 });
});
