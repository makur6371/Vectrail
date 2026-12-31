/** A saved workspace has stable identity independent of its display name. */
export interface ProjectWorkspaceMetadata {
  id: string;
  name: string;
  layoutVersion?: 1;
}
export interface ProjectWorkspaceRef {
  workspaceId: string;
  canonicalProjectPath: string;
  rootPath: string;
  displayName: string;
  revision: string; // SHA-256 of saved project JSON, not unsaved editor state
  managed: boolean;
  folders?: { input: string; assets: string; output: string; scripts: string; cache: string; temp: string };
}
export interface ProjectCreateRequest { name: string; parentPath?: string }
export interface ProjectRenameRequest { workspaceId: string; name: string; expectedRevision?: string }
export interface ProjectLifecycleContext { defaultParent: string }
export const WORKSPACE_FOLDERS = { input:'Input', assets:'Assets', output:'Output', scripts:'Scripts', cache:'Cache', temp:'Temp' } as const;

export interface WorkspaceArtifact { path:string; kind:'input'|'assets'|'output'|'scripts'|'cache'|'temp'; source:'workspace-local'; size:number; updatedAt:number; regenerable:boolean }
export interface WorkspaceArtifactIndex { files:WorkspaceArtifact[]; truncated:boolean }
/** Local regenerable preview of a saved revision (not full timeline render). */
export type ProjectCoverResult={status:'ready';imageUrl:string}|{status:'unavailable'|'deferred'};
