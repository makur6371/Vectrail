import http from 'node:http';
import assert from 'node:assert/strict';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function attachActualDebugger(port,token,{timeoutMs=90000}={}){
 const deadline=Date.now()+timeoutMs;let last='';let closed=false;
 function request(method,url,input,auth=token){
  return new Promise((resolve,reject)=>{
   const data=input===undefined?undefined:Buffer.from(JSON.stringify(input));
   const req=http.request({hostname:'127.0.0.1',port,path:url,method,agent:false,timeout:15000,headers:{'x-vectrail-qa-token':auth,Connection:'close',...(data?{'Content-Type':'application/json','Content-Length':data.length}:{})}},res=>{
    let body='';res.setEncoding('utf8');res.on('data',chunk=>{body+=chunk;if(body.length>24*1024*1024)req.destroy(Error('QA response too large'))});
    res.on('end',()=>{try{const parsed=JSON.parse(body);if(res.statusCode!==200)reject(Error(parsed.error||'QA HTTP '+res.statusCode));else resolve(parsed)}catch(e){reject(e)}});res.on('error',reject);
   });req.on('timeout',()=>req.destroy(Error('QA debugger request timeout')));req.on('error',reject);req.end(data);
  });
 }
 const send=async(method,params={})=>{if(closed)throw Error('QA debugger client closed');return (await request('POST','/command',{method,params})).result};
 const evaluate=async expression=>{const x=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(x.exceptionDetails)throw Error(x.exceptionDetails.exception?.description??x.exceptionDetails.text);return x.result.value};
 while(Date.now()<deadline){
  try{
   const ready=await request('GET','/ready');
   if(ready.ready&&String(ready.url).includes('/dist/index.html')&&await evaluate('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")')){
    const wrong=(token[0]==='0'?'1':'0')+token.slice(1);
    await assert.rejects(request('GET','/ready',undefined,wrong),/QA authorization failed/);
    await assert.rejects(send('Runtime.getIsolateId'),/QA debugger method refused/);
    console.log('PASS native QA driver wrong token and non-whitelisted command refused');
    console.log('Actual loaded source renderer via native debugger:',ready.url);
    return {send,evaluate,close(){closed=true}};
   }
  }catch(e){last=e.message;}
  await pause(250);
 }
 throw Error('Native QA actual renderer unavailable: '+last);
}
