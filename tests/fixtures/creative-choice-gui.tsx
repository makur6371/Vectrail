import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AgentStudioPanel} from '../../src/renderer/components/AgentStudioPanel';
import {I18nProvider} from '../../src/renderer/i18n';
import {createEmptyProject} from '../../src/shared/project';
import type {AgentProviderStatus} from '../../src/shared/agentTypes';
import '../../src/renderer/styles.css';
localStorage.setItem('vectrail.locale.v1','zh');
const calls:string[]=[];const noop=()=>{};
const ctx={scopeKey:'fixture',imageSendReady:true,textSendReady:true,localReferenceReady:true,explanation:'Synthetic local test'};
Object.defineProperty(window,'vectrail',{value:{composerAttachmentContext:async()=>ctx}});
const status={provider:'cloud',installed:true,loggedIn:true,invocable:true,configured:true,discoveryStatus:'ready',availability:'available',turnSupported:true,models:[{id:'mockA',displayName:'Fixture A',group:'Mock',source:'manual'},{id:'mockB',displayName:'Fixture B',group:'Mock',source:'manual'}]} as AgentProviderStatus;
function App(){
 const [scope,setScope]=useState('fixture-project-a'),[model,setModel]=useState('mockA'),[project,setProject]=useState(()=>createEmptyProject(1920,1080,30));
 Object.assign(window,{creativeFixture:{calls,setScope,setModel,setProject}});
 return <I18nProvider><div className="agent-chat-dock flex shrink-0 h-full min-h-0" data-side="right" data-collapsed="false"><AgentStudioPanel project={project} assets={project.assets} selectedIds={[]} playhead={0} width={368} collapsed={false} provider="cloud" providerStatuses={{cloud:status}} discoveringProvider={null}
 sessions={[]} activeSession={null} selectedModel={model} selectedEffort="" reviewBeforeCommit={true} onChangeProvider={noop} onChangeModel={setModel} onChangeEffort={noop} onToggleReviewBeforeCommit={noop} onRefreshProvider={noop}
 onSelectSession={noop} onNewSession={noop} onDeleteSession={noop} onSendTurn={async p=>{calls.push(p);return true;}} attachmentScopeIdentity={scope}
 onCancelRun={noop} onResolveApproval={noop} onCommitDraft={noop} onDiscardDraft={noop} onUndoLast={noop} onOpenSettings={noop} onImportMedia={noop} onSelectResultRef={noop}/></div></I18nProvider>;
}
createRoot(document.querySelector('#root')!).render(<App/>);
