// Native source QA only: attach to the actual Vectrail renderer, not a bootstrap/DevTools page.
import http from 'node:http';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const expectedTarget=t=>t?.type==='page'&&typeof t.url==='string'&&t.url.includes('/dist/index.html');
function jsonAt(port,pathname){
 return new Promise((resolve,reject)=>{
  const req=http.get({hostname:'127.0.0.1',port,path:pathname,agent:false,headers:{Connection:'close'},timeout:1800},res=>{
   if(res.statusCode!==200){res.resume();reject(Error(pathname+' HTTP '+res.statusCode));return;}
   let body='';res.setEncoding('utf8');res.on('data',chunk=>{body+=chunk;if(body.length>1048576)req.destroy(Error('CDP response too large'))});res.on('end',()=>{try{resolve(JSON.parse(body))}catch(e){reject(e)}});res.on('error',reject);
  });req.on('timeout',()=>req.destroy(Error(pathname+' timeout')));req.on('error',reject);
 });
}
function connectSocket(url){
 return new Promise((resolve,reject)=>{
  const address=new URL(url);if(address.protocol!=='ws:'||!['127.0.0.1','localhost','[::1]'].includes(address.hostname)){reject(Error('Non-loopback CDP endpoint'));return;}
  const ws=new WebSocket(url);const timer=setTimeout(()=>{try{ws.close()}catch{};reject(Error('CDP WS open timeout'))},5000);
  ws.onopen=()=>{clearTimeout(timer);resolve(ws)};ws.onerror=()=>{clearTimeout(timer);reject(Error('CDP WS open error'))};
 });
}
function channel(ws){
 let id=0;const pending=new Map();
 ws.onmessage=e=>{const msg=JSON.parse(e.data),h=pending.get(msg.id);if(h){pending.delete(msg.id);clearTimeout(h.timer);msg.error?h.reject(Error(msg.error.message)):h.resolve(msg.result)}};
 ws.onclose=()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('CDP socket closed'))}pending.clear()};
 return (method,params={},sessionId)=>new Promise((resolve,reject)=>{const n=++id;const timer=setTimeout(()=>{pending.delete(n);reject(Error('CDP '+method+' timeout'))},8000).unref();pending.set(n,{resolve,reject,timer});try{ws.send(JSON.stringify({id:n,method,params,...(sessionId?{sessionId}:{})}))}catch(e){clearTimeout(timer);pending.delete(n);reject(e)}});
}
export async function attachActualSourceRenderer(port,{timeoutMs=90000}={}){
 const deadline=Date.now()+timeoutMs;let last='',counts={httpErrors:0,targetMisses:0,wsErrors:0};
 while(Date.now()<deadline){
  let ws;
  try{
   // Direct HTTP bypasses ambient proxy and IPv6 ambiguity; no credentials or external network.
   const [version,listed]=await Promise.all([jsonAt(port,'/json/version'),jsonAt(port,'/json/list')]);
   if(!Array.isArray(listed))throw Error('Expected CDP target list');
   last=JSON.stringify(listed.map(t=>({type:t.type,url:t.url})));
   // Browser-level target attachment also handles a page target omitted from /json/list.
   ws=await connectSocket(version.webSocketDebuggerUrl);
   const browser=channel(ws);
   const actual=(await browser('Target.getTargets')).targetInfos;
   let target=actual.find(expectedTarget);last=JSON.stringify(actual.map(t=>({type:t.type,url:t.url})));
   let send;
   if(target){
    const {sessionId}=await browser('Target.attachToTarget',{targetId:target.targetId,flatten:true});
    send=(method,params={})=>browser(method,params,sessionId);
   }else{
    // Fallback only to the same actual renderer URL from the direct list.
    target=listed.find(expectedTarget);if(!target){counts.targetMisses++;ws.close();await pause(250);continue;}
    ws.close();ws=await connectSocket(target.webSocketDebuggerUrl);send=channel(ws);
   }
   const evaluate=async expression=>{const x=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(x.exceptionDetails)throw Error(x.exceptionDetails.exception?.description??x.exceptionDetails.text);return x.result.value};
   if(await evaluate('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")')){
    console.log('Actual built source renderer attached:',target.url);
    return {ws,send,evaluate};
   }
   counts.targetMisses++;
  }catch(e){last=String(e.message);if(!ws)counts.httpErrors++;else counts.wsErrors++;}
  try{ws?.close()}catch{}await pause(250);
 }
 throw Error('Actual source renderer unavailable: '+JSON.stringify({port,...counts,last}));
}
export async function assertQaPortsFree(...ports){
 for(const port of ports){await new Promise((resolve,reject)=>{const s=http.createServer();s.once('error',reject);s.listen(port,'127.0.0.1',()=>s.close(resolve))});}
}
