import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it,vi} from 'vitest';
import {HomeWorkbench,type HomeWorkbenchController,HomeProcessNotices,partitionHomeNotices,homeErrorLabel,homePublicToolState} from '../src/renderer/components/HomeWorkbench';
import {HOME_NOTICE_KINDS,type HomeNotice,type HomeNoticeKind} from '../src/shared/homeNotifications';
import {supervisorMascot} from '../src/renderer/components/mascotPose';
const notice=(kind:HomeNoticeKind,i:number):HomeNotice=>({id:'receipt-'+i,homeId:'home',scopeId:'scope-'+i,kind,sequence:i,createdAt:1700000000000+i,afterMessages:i});
describe('Little V conversation presentation keeps host facts apart from replies',()=>{
 it('partitions every trusted notice exactly once, without deleting or changing bytes or scope',()=>{
  const notices=HOME_NOTICE_KINDS.map(notice);
  const snapshots=JSON.stringify(notices);
  const p=partitionHomeNotices(notices);
  expect(p.activity.map(x=>x.kind)).toEqual(['received','approved','queued','running']);
  expect(p.conversation.map(x=>x.kind)).toEqual(HOME_NOTICE_KINDS.filter(x=>!['received','approved','queued','running'].includes(x)));
  expect([...p.conversation,...p.activity].sort((a,b)=>a.sequence-b.sequence)).toEqual(notices);
  expect(JSON.stringify(notices)).toBe(snapshots);
 });
 it('renders real activity receipts once in collapsed details, not assistant bubbles or permanent in-progress text',()=>{
  const {activity}=partitionHomeNotices(['received','approved','queued','running','saved'].map((x,i)=>notice(x as HomeNoticeKind,i)));
  const html=renderToStaticMarkup(createElement(HomeProcessNotices,{notices:activity}));
  expect(html).toContain('<details data-testid="home-process-notices"');
  expect(html).not.toMatch(/^<details[^>]+\bopen(?:=|\s|>)/);
  expect(html.match(/data-testid="home-host-notice"/g)).toHaveLength(4);
  expect(html).toContain('Request received.');
  expect(html).toContain('Director task submitted.');
  expect(html).not.toMatch(/I am understanding your request|awaiting execution|home-chat-assistant|receipt-4/);
 });
 it('only true host activity can indicate ongoing work, and an incomplete receipt is never called complete',()=>{
  expect(homePublicToolState('tool:workspace_list',true)).toBe('running');
  expect(homePublicToolState('tool:workspace_list',false)).toBe('unconfirmed');
  expect(homePublicToolState('tool-completed:workspace_list',false)).toBe('complete');
  expect(homePublicToolState('tool-error:workspace_list',true)).toBe('failed');
  expect(supervisorMascot({archive:false,pending:false,result:{homeSessionId:'home',ok:true,state:'complete',summary:'Real reply'}}).pose).toBe('idle');
  expect(supervisorMascot({archive:false,pending:true,active:{homeSessionId:'home',phase:'tool-completed:workspace_list'}}).label[0]).toBe('工具已返回，等待本轮结果');
  expect(supervisorMascot({archive:false,pending:false,result:{homeSessionId:'home',ok:false,state:'cancelled',summary:'Stopped'}}).pose).toBe('cancel');
 });
 it('renders a real Home view with Little V, no stale spinner or placeholder bubble, and keeps Stop in live chat',()=>{
  // React source-rendered UI fixture. Effects/IPC are not executed here;
  // installed GUI scripts below also assert the actual live/reloaded UI.
  vi.stubGlobal('window',{innerWidth:900,matchMedia:()=>({matches:false})});
  try{
   const session={
    id:'home',binding:{providerId:'fixture',model:'fixture-model',revision:1},bindingVersion:0,
    messages:[{role:'user',content:'How many models?'},{role:'assistant',content:'3 configured models.'}],
    notices:['received','approved','queued','running','review','committed-unsaved','saved'].map((x,i)=>notice(x as HomeNoticeKind,i)),
    workspaceSessions:{}
   };
   const events=[{homeSessionId:'home',phase:'tool:workspace_list',callKey:'call-id'}];
   const base={
    session,history:[],canonicalId:'home',isArchive:false,events,pending:false,loading:false,error:'',
    workspaceId:'',composer:{prompt:'',model:'',mode:'auto'},composerKey:'home',scrollPositions:new Map(),
    switchingModel:false,busy:false,hasConversation:true
   } as unknown as HomeWorkbenchController;
   const render=(controller:HomeWorkbenchController)=>renderToStaticMarkup(createElement(HomeWorkbench,{controller,cards:[],onSettings:()=>{},onOpenProject:async()=>{},isDirty:false}));
   const done=render({...base,result:{ok:true,homeSessionId:'home',summary:'3 configured models.',state:'complete'}});
   const conversation=done.split('data-testid="workbench-conversation"')[1].split('data-testid="workbench-fixed-composer"')[0];
   expect(conversation).toContain('Little V');
   expect(conversation).toContain('3 configured models.');
   expect(conversation).toContain('data-kind="saved"');
   expect(conversation).toContain('saving was unverified at that point.');
   expect(conversation).toContain('Draft entered review; the live timeline was unchanged at that point.');
   expect(conversation).not.toContain('save is not yet verified');
   expect(conversation).not.toMatch(/data-kind="(?:received|approved|queued|running)"|home-reply-pending|workbench-stop"/);
   expect(done).toContain('data-testid="home-process-notices"');
   expect(done).toContain('data-status="unconfirmed"');
   const live=render({...base,pending:true,busy:true,active:{homeSessionId:'home',phase:'tool:workspace_list',callKey:'call-id'}});
   expect(live).toContain('data-testid="home-reply-pending"');
   expect(live).toContain('data-testid="workbench-stop"');
   expect(live).toContain('data-status="running"');
  }finally{vi.unstubAllGlobals();}
 });
 it('localizes known genuine errors without guessing unknown failures',()=>{
  const zh=(a:string)=>a;
  expect(homeErrorLabel('Main conversation restored. Please send again.',zh)).toBe('已恢复原对话，消息还未发送。请再发送一次。');
  expect(homeErrorLabel('No matching running Workbench task.',zh)).toBe('这次任务已不在运行，无需停止。');
  expect(homeErrorLabel('Unknown precise host error',zh)).toBe('Unknown precise host error');
  expect(homeErrorLabel('__proto__',zh)).toBe('__proto__');
 });
});
