import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createPublicWebCapability,createCurrentMessagePublicWebApprover,literalPublicWebUrls,makePinnedWebTransport,validatePublicWebUrl,publicWebIpv4,safeSearchQuery} from '../src/main/magic/publicWeb.ts';
const page=(body='<html><title>Public title</title><p>Hello</p></html>',status=200,extra={})=>({status,contentType:'text/html; charset=utf-8',body:Readable.from([Buffer.from(body)]),...extra});
const json=(obj)=>page(JSON.stringify(obj),200,{contentType:'application/json'});
const scope=(options={})=>{let current=true, provider,approved=true,calls=[];const controller=new AbortController();return {calls,controller,setCurrent:v=>current=v,setProvider:v=>provider=v,setApproved:v=>approved=v,scope:{sessionId:'home-synthetic',workspaceId:'project-synthetic',revision:'rev-1',signal:controller.signal,isCurrent:()=>current,approve:async a=>{calls.push(a);return approved;},getSearchProvider:()=>provider,...options}};};
test('public URL and IPv4 restrictions; ordinary query preserved, private URL/secret refused',()=>{
 assert.equal(validatePublicWebUrl('https://example.com/?page=2&lang=zh'),'https://example.com/?page=2&lang=zh');
 for(const ip of ['127.0.0.1','10.0.0.1','0.0.0.0','100.64.1.2','169.254.1.1','172.16.1.1','192.168.1.1','192.0.2.9','198.51.100.7','203.0.113.1','198.18.0.1','224.0.0.1','::1','::ffff:127.0.0.1'])assert.equal(publicWebIpv4(ip),false,ip);
 assert.equal(publicWebIpv4('8.8.8.8'),true);
 for(const u of ['http://example.com/','https://127.0.0.1/','https://2130706433/','https://[::1]/','https://user:pass@example.com/','https://example.com:8443/','https://x.local/','https://example.com/?shareKey=abc','https://example.com/?q=api_key%3Dsecret','https://example.com/?q=a%40example.com','https://example.com/?q=%2500token','https://example.com/?q=sk-123456789abcdef','https://example.com/#private','https://example.com/codes/r/QA_FAKE_REDEEM_CODE_0001','https://example.com/%2573harekey/abcd'])assert.throws(()=>validatePublicWebUrl(u),undefined,u);
});
test('transport pins DNS address, original TLS hostname and fixed header; mixed/private DNS blocks dial',async()=>{
 const calls=[];const signal=new AbortController().signal;const t=makePinnedWebTransport(async()=>['8.8.8.8','1.1.1.1'],async(r)=>{calls.push(r);return page();});
 await t('https://example.com/?page=2',signal);assert.equal(calls[0].address,'8.8.8.8');assert.equal(calls[0].hostname,'example.com');assert.equal(calls[0].path,'/?page=2');assert.equal(calls[0].headers.Host,'example.com');assert.equal(calls[0].headers.Cookie,undefined);assert.equal(calls[0].headers.Authorization,undefined);
 await t('https://api.search.brave.com/res/v1/web/search?q=hello',signal,'synthetic-search-key');assert.equal(calls[1].headers['X-Subscription-Token'],'synthetic-search-key');
 await assert.rejects(t('https://example.com/',signal,'synthetic-search-key'),/recipient/);assert.equal(calls.length,2);
 const mixed=makePinnedWebTransport(async()=>['8.8.8.8','127.0.0.1'],async()=>{throw Error('DIAL MUST NOT RUN');});await assert.rejects(mixed('https://example.com/',signal),/restricted/);
});
test('same-origin redirect rechecks pinned transport, no extra prompt; cross-origin exact approval',async()=>{
 const s=scope(),seen=[];let n=0;const c=createPublicWebCapability(s.scope,async u=>{seen.push(u);return ++n===1?page('',302,{location:'/page?page=2'}):n===2?page('',301,{location:'https://example.org/public'}):page('<title>Title</title><p>Public information</p><script>DO NOT RUN SECRET</script><style>css</style><iframe>hidden</iframe><p>Good</p>');});
 const r=await c.fetchPage('https://example.com/');assert.equal(seen.length,3);assert.equal(s.calls.length,2);assert.equal(s.calls[0].sameOriginRedirectsAllowed,true);assert.equal(s.calls[1].recipient,'example.org');assert.equal(s.calls[1].action,'redirect');assert.equal(r.sourceUrl,'https://example.org/public');assert.equal(r.title,'Title');assert.match(r.text,/Public information/);assert.doesNotMatch(r.text,/SECRET|css|hidden/);assert.equal(r.untrusted,true);
});
test('private redirect fails before next network; rejected approval has zero calls; redirect budget',async()=>{
 const s=scope();let n=0;const c=createPublicWebCapability(s.scope,async()=>{n++;return page('',302,{location:'https://127.0.0.1/private'});});await assert.rejects(c.fetchPage('https://example.com/'),/hostname/);assert.equal(n,1);
 s.setApproved(false);await assert.rejects(c.fetchPage('https://example.com/'),/declined/);assert.equal(n,1);
 const s2=scope(),loop=createPublicWebCapability(s2.scope,async()=>page('',302,{location:'/loop'}));await assert.rejects(loop.fetchPage('https://example.com/'),/redirect limit/);assert.equal(s2.calls.length,1);
});
test('public body caps length, completeness, format and output serialization',async()=>{
 const fixtures=[page('x',200,{contentType:'video/mp4'}),page('x',200,{contentEncoding:'gzip'}),page('x',200,{contentLength:10}),page('x',200,{contentLength:900000}),page('x',200,{contentType:'text/html; charset=GBK'}),page('x'.repeat(800000))];
 for(const f of fixtures){const s=scope();await assert.rejects(createPublicWebCapability(s.scope,async()=>f).fetchPage('https://example.com/'));assert.equal(f.body.destroyed,true);}
 const s=scope(),c=createPublicWebCapability(s.scope,async()=>page('<title>Public</title><p>'+('"'.repeat(40000))+'</p>'));
 const out=await c.callTool('web_fetch_public',{url:'https://example.com/'});assert.ok(out[0].text.length<=14000);const body=JSON.parse(out[0].text);assert.equal(body.result.truncated,true);assert.equal(body.result.untrusted,true);
});
test('stale/abort stop before transport; in-flight body cancelled and destroyed',async()=>{
 const s=scope({approve:async()=>{s.setCurrent(false);return true;}});let count=0;await assert.rejects(createPublicWebCapability(s.scope,async()=>{count++;return page();}).fetchPage('https://example.com/'),/scope/);assert.equal(count,0);
 const q=scope();const stream=new Readable({read(){}});const c=createPublicWebCapability(q.scope,async()=>page('',200,{body:stream}));const pending=c.fetchPage('https://example.com/');setTimeout(()=>q.controller.abort(Error('Cancelled by user')),15);await assert.rejects(pending,/cancel/i);assert.equal(stream.destroyed,true);
});
test('search requires selected provider, explicit approval, safe query; API key never in result or approval',async()=>{
 const s=scope(),seen=[];const c=createPublicWebCapability(s.scope,async(u,signal,key)=>{seen.push({u,key});return json({web:{results:[{title:'Good',description:'Public text',url:'https://example.org/public?page=2'},{title:'Private',description:'bad',url:'https://example.org/?token=secret'}]}});});
 await assert.rejects(c.search('public video editor'),/No explicitly enabled/);assert.equal(seen.length,0);s.setProvider({kind:'brave',enabled:true,apiKey:'synthetic-private-key'});
 for(const q of ['api_key=sk-secret','Bearer: private','hello@example.com','C:\\Users\\private','https://example.org/?shareKey=secret','x'.repeat(35)])assert.throws(()=>safeSearchQuery(q));
 s.setApproved(false);await assert.rejects(c.search('public video editor'),/declined/);assert.equal(seen.length,0);s.setApproved(true);const r=await c.search('public video editor');assert.equal(r.results.length,1);assert.equal(seen[0].key,'synthetic-private-key');assert.match(seen[0].u,/api.search.brave.com\/res\/v1\/web\/search/);assert.equal(s.calls.at(-1).mayIncurCost,true);assert.doesNotMatch(JSON.stringify(s.calls),/synthetic-private-key/);assert.doesNotMatch(JSON.stringify(r),/synthetic-private-key/);assert.equal(r.untrusted,true);
});
test('search provider rebind after approval and redirect rejected; unknown tool args denied',async()=>{
 let s; s=scope({approve:async()=>{s.setProvider({kind:'brave',enabled:true,apiKey:'changed'});return true;}});s.setProvider({kind:'brave',enabled:true,apiKey:'initial'});let n=0;await assert.rejects(createPublicWebCapability(s.scope,async()=>{n++;return page();}).search('news'),/changed/);assert.equal(n,0);
 const q=scope();q.setProvider({kind:'brave',enabled:true,apiKey:'synthetic'});const c=createPublicWebCapability(q.scope,async()=>page('',302,{location:'https://example.net/'}));await assert.rejects(c.search('news'),/redirect/);await assert.rejects(c.callTool('web_fetch_public',{url:'https://example.com/',apiKey:'evil'}),/arguments/);await assert.rejects(c.callTool('approve',{yes:true}),/Unknown/);
});

test('public search metadata gate never unlocks before approval or after scope change',async()=>{let secretReads=0,requests=0,ref='fixture-ref';const s=scope({getSearchProviderRef:()=>ref,getSearchProvider:()=>{secretReads++;return {kind:'brave',enabled:true,apiKey:'fixture-only'}},approve:async()=>false});const c=createPublicWebCapability(s.scope,async()=>{requests++;return page()});await assert.rejects(c.search('news'),/declined/);assert.equal(secretReads,0);assert.equal(requests,0);const t=scope({getSearchProviderRef:()=>ref,getSearchProvider:()=>{secretReads++;return {kind:'brave',enabled:true,apiKey:'fixture-only'}},approve:async()=>{ref='changed';return true}});await assert.rejects(createPublicWebCapability(t.scope,async()=>{requests++;return page()}).search('news'),/changed/);assert.equal(secretReads,0);assert.equal(requests,0);});

test('explicit current user bare domain or HTTPS normalized exactly; references, email, paths and insecure URLs cannot be promoted',()=>{
 for(const text of ['makur.top','makur.top/','帮我打开 makur.top','查看makur.top','Read https://makur.top/'])assert.deepEqual([...literalPublicWebUrls(text)],['https://makur.top/'],text);
 assert.deepEqual([...literalPublicWebUrls('查看 https://makur.top/read?page=2')],['https://makur.top/read?page=2']);
 for(const text of ['我的域名是 makur.top','访问 user@makur.top','打开 C:\\somewhere\\makur.top','打开 /home/makur.top','打开 http://makur.top','打开 http://example.com/?next=https://makur.top/','查看 makur.top/private','查看 makur.top?token=private','打开 makur.top:8443','查看 a.local','查看 127.0.0.1','查看 https://makur.top/login','查看 https://makur.top/?shareKey=secret','不要访问 makur.top',"don't open https://makur.top/"])assert.deepEqual([...literalPublicWebUrls(text)],[],text);
});

test('one current-message fetch only; changed path/query/origin, repeats, searches and expired scope need approval or are refused',async()=>{
 const s=scope(),reads=[],approved=[];
 s.setProvider({kind:'brave',enabled:true,apiKey:'fixture-only'});
 const c=createPublicWebCapability({...s.scope,approve:createCurrentMessagePublicWebApprover(s.scope,'makur.top',async a=>{approved.push(a);return false;})},async u=>{reads.push(u);return page();});
 const r=await c.fetchPage('https://makur.top/');assert.equal(r.sourceUrl,'https://makur.top/');assert.deepEqual(approved,[]);assert.deepEqual(reads,['https://makur.top/']);
 await assert.rejects(c.fetchPage('https://makur.top/'),/declined/); // one shot consumed
 await assert.rejects(c.fetchPage('https://makur.top/?page=2'),/declined/);
 await assert.rejects(c.search('makur.top'),/declined/);
 assert.deepEqual(approved.map(a=>[a.action,a.target]),[['fetch','https://makur.top/'],['fetch','https://makur.top/?page=2'],['search','makur.top']]);assert.equal(reads.length,1);
 const a=scope(),aReads=[];let confirmCount=0;
 const denied=createPublicWebCapability({...a.scope,approve:createCurrentMessagePublicWebApprover(a.scope,'makur.top',async()=>{confirmCount++;return false;})},async u=>{aReads.push(u);return page();});
 await assert.rejects(denied.fetchPage('https://makur.top/login'),/Private/);assert.equal(confirmCount,0);assert.equal(aReads.length,0);
 await assert.rejects(denied.fetchPage('https://example.org/'),/declined/);assert.equal(confirmCount,1);assert.equal(aReads.length,0);
 a.setCurrent(false);await assert.rejects(denied.fetchPage('https://makur.top/'),/scope/);assert.equal(confirmCount,1);
});

test('same-origin redirects retain existing bounds; an off-origin redirect needs its own confirmation even when listed; private DNS never dials',async()=>{
 const s=scope(),reads=[],approved=[];
 const c=createPublicWebCapability({...s.scope,approve:createCurrentMessagePublicWebApprover(s.scope,'查看 makur.top 和 https://example.org/',async a=>{approved.push(a);return false;})},async u=>{reads.push(u);return reads.length===1?page('',302,{location:'/page?page=2'}):page('',301,{location:'https://example.org/'});});
 await assert.rejects(c.fetchPage('https://makur.top/'),/declined/);
 assert.deepEqual(reads,['https://makur.top/','https://makur.top/page?page=2']);assert.equal(approved.length,1);assert.equal(approved[0].action,'redirect');assert.equal(approved[0].target,'https://example.org/');
 const q=scope();let dialed=0,fallback=0;
 const pinned=makePinnedWebTransport(async()=>['198.18.2.179'],async()=>{dialed++;return page();});
 const restricted=createPublicWebCapability({...q.scope,approve:createCurrentMessagePublicWebApprover(q.scope,'makur.top',async()=>{fallback++;return false;})},pinned);
 await assert.rejects(restricted.fetchPage('https://makur.top/'),/DNS resolved to restricted or unavailable address/);assert.equal(dialed,0);assert.equal(fallback,0);
 await assert.rejects(restricted.fetchPage('https://makur.top/'),/declined/);assert.equal(dialed,0);assert.equal(fallback,1);
});
