import {createServer} from 'node:http';import {createRequire} from 'node:module';import {strict as assert} from 'node:assert';
const require=createRequire(import.meta.url),{mediaTransport}=require('../dist-electron/main/media/transport.js');
let hits=0;const server=createServer((req,res)=>{hits++;if(req.url==='/redirect'){res.writeHead(302,{location:'/ok'});res.end();return}if(req.url==='/large'){res.end('a'.repeat(1024));return}if(req.url==='/hang'){setTimeout(()=>res.end('late'),100).unref();return}res.end('fixture only')});
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 const base='http://127.0.0.1:'+server.address().port;
 const get=(p,extra={})=>mediaTransport({url:new URL(base+p),method:'GET',headers:{},maxBytes:128,allowLoopback:true,...extra});
 assert.equal((await get('/ok')).body.toString(),'fixture only');console.log('PASS actual local HTTP response');
 await assert.rejects(get('/redirect'));assert.equal(hits,2);console.log('PASS redirect not followed');
 await assert.rejects(get('/large'));console.log('PASS HTTP body cap');
 const c=new AbortController();const task=get('/hang',{signal:c.signal});setTimeout(()=>c.abort(),10);await assert.rejects(task);console.log('PASS actual request abort');
 const before=hits;await assert.rejects(get('/ok',{allowLoopback:false}));assert.equal(hits,before);console.log('PASS loopback default refused');
}finally{server.closeAllConnections();server.close()}
