import type {Project} from './types';
export const DETACHED_MEDIA_PREFIX='vectrail-savedview://';
export interface DetachedProjectView{viewId:string;kind:'saved';workspaceId:string;revision:string;capturedAt:number;title:string;project:Project;missingAssetIds:string[];director:{linked:boolean}}
export interface DetachedProjectViewRequest{workspaceId:string;revision:string;homeId:string}
