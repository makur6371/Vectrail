/** Exact, bounded read intent only. Never treat arbitrary prose, attachments,
 * copied commands or prior approval as authority for a concurrent model/write. */
export type SavedWorkspaceQuery={kind:'list'}|{kind:'summary'|'media';name:string};
export function savedWorkspaceQuery(prompt:unknown):SavedWorkspaceQuery|undefined{
 if(typeof prompt!=='string'||prompt.length>160||/[\x00-\x1f\x7f]/.test(prompt))return;
 const s=prompt.trim().replace(/[？?。.]$/,'');
 if(/^(?:列出(?:所有|已有|已保存的)?项目|(?:我|咱们|现在)?(?:都有|有)哪些项目|看看(?:我|咱们)?(?:有)?哪些项目|list (?:all |saved )?projects)$/i.test(s))return {kind:'list'};
 const m=s.match(/^(?:查看|看一下|看看)?项目[「“"]([^「」“”"\/\\:<>\x00-\x1f]{1,80})[」”"](?:的(素材|信息|概况))?$/);
 if(m)return {kind:m[2]==='素材'?'media':'summary',name:m[1]};
}
