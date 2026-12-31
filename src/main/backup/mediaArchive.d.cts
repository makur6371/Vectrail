export interface ArchiveReceipt {id:string;sha256:string;kind:'image'|'video';width:number;height:number;bytes:number;assetId?:string}
export interface ArchiveJob {id:string;sourceWorkspaceId:string;sourceSessionId:string;sourceRevision:string;state:string;sourceState:string;requestDigest:string;approvedAt:number;polls:number;artifactState:'none'|'available'|'missing';receipt?:ArchiveReceipt;provider?:unknown}
export interface ArchiveDoc {version:1;workspaceId:string;jobs:ArchiveJob[]}
export const ROOT:string,NAME:string;
export function artifactPath(id:string,kind:'image'|'video'):string;
export function load(root:string,id:string):ArchiveDoc;
export function write(root:string,doc:ArchiveDoc):void;
export function collect(root:string,id:string,live?:readonly unknown[],options?:{migrate?:boolean;restoring?:boolean}):{doc:ArchiveDoc;sources:Map<string,string>};
export function mirror(root:string,id:string,live:readonly unknown[]):void;
export function restoreDoc(doc:ArchiveDoc,oldId:string,newId:string):ArchiveDoc;
export function validate(doc:unknown,id:string):ArchiveDoc;
export function checkedBytes(root:string,relative:string,r:ArchiveReceipt):Buffer|undefined;
export function publish(root:string,r:ArchiveReceipt,bytes:Buffer):string;
export function ensureArchive(root:string):string;
