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
// A deliberately bounded table subset: plain React text and the existing
// inline formatting. Escaped pipes remain literal. No URL/HTML execution.
function tableCells(line:string):string[]|undefined {
  if(line.length>8000)return;
  const cells:string[]=[];let cell='',separators=0;
  const value=line.trim();
  for(let j=0;j<value.length;j++){
    const c=value[j];
    if(c==='\\'&&value[j+1]==='|'){cell+='|';j++;continue;}
    if(c==='|'){cells.push(cell.trim());cell='';separators++;continue;}
    cell+=c;
  }
  cells.push(cell.trim());
  if(!separators)return;
  if(value.startsWith('|'))cells.shift();
  if(value.endsWith('|')&&cells.at(-1)==='')cells.pop();
  return cells.length>0&&cells.length<=32?cells:undefined;
}
function tableHeader(lines:string[],i:number){
  if(i+1>=lines.length)return;
  const cols=tableCells(lines[i]),markers=tableCells(lines[i+1]);
  if(!cols||!markers||cols.length!==markers.length||!markers.every(v=>/^:?-{3,}:?$/.test(v)))return;
  const align=markers.map(v=>v.endsWith(':')?(v.startsWith(':')?'center':'right'):'left') as Array<'left'|'right'|'center'>;
  return {cols,align};
}
export function AgentMessageMarkdown({text,streaming=false,tables=false}:{text:string;streaming?:boolean;tables?:boolean}) {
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
    const table=tables?tableHeader(lines,i):undefined;
    if(table){
      const rows:string[][]=[];i+=2;
      while(i<lines.length&&rows.length<160&&!special(lines[i])) {
        const next=tableCells(lines[i]);if(!next||tableHeader(lines,i))break;
        // Never silently drop content if a malformed/wider row arrives.
        if(next.length>table.cols.length)break;
        rows.push(next);i++;
      }
      blocks.push(<div key={key} data-testid="home-markdown-table" tabIndex={0} role="region" aria-label="Table" className="home-markdown-table-scroll">
        <table><thead><tr>{table.cols.map((c,j)=><th scope="col" key={j} style={{textAlign:table.align[j]}}>{inline(c)}</th>)}</tr></thead>
        <tbody>{rows.map((row,r)=><tr key={r}>{table.cols.map((_,j)=><td key={j} style={{textAlign:table.align[j]}}>{inline(row[j]??'')}</td>)}</tr>)}</tbody></table>
      </div>);
      continue;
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
    while(i<lines.length&&!special(lines[i])&&!(tables&&tableHeader(lines,i))){paragraph.push(lines[i]);i++;}
    blocks.push(<p key={key} className="whitespace-pre-wrap break-words">{inline(paragraph.join('\n'))}</p>);
  }
  return <div data-testid="agent-message-markdown" className="space-y-1.5 break-words select-text">{blocks}{streaming&&<span className="inline-block w-1.5 h-3.5 ml-0.5 align-middle animate-pulse" style={{background:'var(--accent)'}}/>}</div>;
}
