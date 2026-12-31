import React from 'react';

/** Lightweight presentation of common chat Markdown. React text nodes, not
 * HTML injection; don't fetch images, activate links, or execute code. Keep
 * incomplete/unrecognized syntax as visible plain text during streaming. */
function inline(text:string):React.ReactNode[] {
  const out:React.ReactNode[]=[];
  const pattern=/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|~~[^~\n]+~~)/g;
  let pos=0, index=0;
  for(const m of text.matchAll(pattern)){
    const i=m.index??0;
    if(i>pos)out.push(text.slice(pos,i));
    const v=m[0],key=index++;
    if(v.startsWith('`'))out.push(<code key={key} className="rounded px-1 break-all font-mono" style={{background:'var(--raised)'}}>{v.slice(1,-1)}</code>);
    else if(v.startsWith('**')||v.startsWith('__'))out.push(<strong key={key}>{v.slice(2,-2)}</strong>);
    else if(v.startsWith('~~'))out.push(<del key={key}>{v.slice(2,-2)}</del>);
    else out.push(<em key={key}>{v.slice(1,-1)}</em>);
    pos=i+v.length;
  }
  if(pos<text.length)out.push(text.slice(pos));
  return out;
}
const isHeading=(l:string)=>/^#{1,6}\s+\S/.test(l);
const listMatch=(l:string)=>/^(\s*)([-+*]|\d+[.)])\s+(.+)$/.exec(l);
const quoteMatch=(l:string)=>/^\s*>\s?(.*)$/.exec(l);
const fence=(l:string)=>/^\s*(```+|~~~+)([^\n]*)$/.exec(l);
const special=(l:string)=>!l.trim()||isHeading(l)||listMatch(l)||quoteMatch(l)||fence(l);
export function AgentMessageMarkdown({text,streaming=false}:{text:string;streaming?:boolean}) {
  const blocks:React.ReactNode[]=[];
  const lines=text.replace(/\r\n/g,'\n').split('\n');let i=0;
  while(i<lines.length){
    const key=i,line=lines[i];
    if(!line.trim()){i++;continue;}
    const f=fence(line);
    if(f){
      i++;const code:string[]=[];
      while(i<lines.length&&!lines[i].trim().startsWith(f[1])){code.push(lines[i]);i++;}
      if(i<lines.length)i++;
      blocks.push(<pre key={key} className="rounded-md overflow-x-auto p-2 text-[11px] whitespace-pre-wrap break-all" style={{background:'var(--raised)'}}><code>{code.join('\n')}</code></pre>);continue;
    }
    if(isHeading(line)){
      const m=/^(#{1,6})\s+(.*)$/.exec(line)!;
      const H=(`h${m[1].length}`) as 'h1'|'h2'|'h3'|'h4'|'h5'|'h6';
      blocks.push(<H key={key} className={m[1].length<=2?'font-semibold text-[13px] mt-2':'font-semibold text-[12px]'}>{inline(m[2])}</H>);i++;continue;
    }
    const first=listMatch(line);
    if(first){
      const ordered=/^\d/.test(first[2]),items:React.ReactNode[]=[];
      while(i<lines.length){
        const m=listMatch(lines[i]);if(!m||/^\d/.test(m[2])!==ordered)break;
        items.push(<li key={i} className="whitespace-pre-wrap" style={{marginLeft:Math.min(m[1].length,8)*4}}>{inline(m[3])}</li>);i++;
      }
      if(ordered)blocks.push(<ol key={key} start={Number.parseInt(first[2],10)} className="list-decimal pl-5 space-y-0.5">{items}</ol>);
      else blocks.push(<ul key={key} className="list-disc pl-4 space-y-0.5">{items}</ul>);
      continue;
    }
    if(quoteMatch(line)){
      const quote:string[]=[];while(i<lines.length){const m=quoteMatch(lines[i]);if(!m)break;quote.push(m[1]);i++;}
      blocks.push(<blockquote key={key} className="border-l-2 pl-2 whitespace-pre-wrap" style={{borderColor:'var(--stroke)',color:'var(--text-dim)'}}>{inline(quote.join('\n'))}</blockquote>);continue;
    }
    const paragraph=[line];i++;
    while(i<lines.length&&!special(lines[i])){paragraph.push(lines[i]);i++;}
    blocks.push(<p key={key} className="whitespace-pre-wrap break-words">{inline(paragraph.join('\n'))}</p>);
  }
  return <div data-testid="agent-message-markdown" className="space-y-1.5 break-words select-text">{blocks}{streaming&&<span className="inline-block w-1.5 h-3.5 ml-0.5 align-middle animate-pulse" style={{background:'var(--accent)'}}/>}</div>;
}
