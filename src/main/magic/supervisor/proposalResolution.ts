/** Trusted proposal-only resolution. No editor operation, grant, session
 * dispatch or project write is possible in this module. */
export type ProposalProject={id:string;title:string;revision:string};
type UserMessage={role:'user'|'assistant';content:string};
const bounded=(v:unknown,n:number):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
export const validProposalId=(v:unknown):v is string=>typeof v==='string'&&/^(?:[a-f0-9-]{36}|legacy:[a-f0-9]{64})$/i.test(v);
const normal=(v:string)=>v.normalize('NFC').trim().toLocaleLowerCase();
export function isBareAgreement(prompt:string){
 const p=normal(prompt).replace(/[\s，。！、？,.!?；;：:]+$/gu,'');
 return /^(?:允许(?:你(?:去做|做|弄)?)?|同意(?:你)?|批准|确认|可以(?:的|吧)?|行|好|好啊|好的|继续|开始|去做吧?|行吧|ok(?:ay)?(?:啊)?|yes|approve|approved|go ahead|do it|confirm|continue)$/.test(p);
}
export function literalProjectMatches(prompt:string,projects:ProposalProject[]):ProposalProject[]{
 const p=normal(prompt);
 return projects.filter(row=>validProposalId(row.id)&&((bounded(row.title,100)&&normal(row.title).length>=2&&p.includes(normal(row.title)))||p.includes(normal(row.id))));
}
/** Only the immediately preceding user turn, not assistant assertions or
 * distant history, can give contextual meaning to an unscoped agreement. */
export function lastUserIntent(prior:UserMessage[]):string|undefined{
 let last:string|undefined;for(let i=prior.length-1;i>=0;i--)if(prior[i].role==='user'){last=prior[i].content;break;}
 return bounded(last,1500)&&!isBareAgreement(last)&&!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(last)?last:undefined;
}
function concreteEditIntent(text:string){
 if(/(?:什么|怎么|如何|是否|能否|可不可以|能不能|有没有|帮我看看|看看|看一下|了解|状态|进度|怎么样|咋样|吗[？?。！!]?$|[？?]$|\b(?:what|how|whether|status|explain|can you tell)\b)/i.test(text))return false;
 return /(?:添加|加上?|加一个|剪辑|剪掉|裁剪|制作|生成|修改|调整|更改|替换|导入|去掉|移除|删除|配音|配乐|加字幕|重剪|编辑|做成|做一个|\b(?:add|edit|cut|trim|replace|create|generate|remove|insert|make)\b)/i.test(text);
}
export type AgreementContext={prompt:string;project:ProposalProject};
export function resolveAgreementContext(prior:UserMessage[],projects:ProposalProject[]):AgreementContext|undefined{
 const prompt=lastUserIntent(prior);if(!prompt)return;
 const matches=literalProjectMatches(prompt,projects);if(matches.length!==1)return;
 const project=matches[0];
 const task=normal(prompt).split(normal(project.title)).join('').split(normal(project.id)).join('');
 if(!concreteEditIntent(task))return;
 const last=prior.at(-1);
 if(last?.role==='assistant'&&/(?:想让我做什么|希望我做什么|需要我做什么|具体(?:要|想)?做什么|告诉我(?:具体)?(?:剪辑任务|需要做什么)|项目导演已实际执行|项目导演已结束|草稿已放弃|本次剪辑已应用|本次剪辑结果已完成|已停止导演任务|project director (?:executed|finished)|director task was cancelled|user committed|what (?:would you like me to do|should i do|edit do you want))/i.test(last.content))return;
 return {prompt,project};
}
