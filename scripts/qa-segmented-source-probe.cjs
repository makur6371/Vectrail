// QA-only source entrypoint. No Vectrail business or dialog mocks.
const {app,ipcMain}=require('electron');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {fileURLToPath}=require('node:url');
const root=fs.realpathSync(process.cwd()), fixture=fs.realpathSync(process.env.QA_PROBE_ROOT||''),token=process.env.QA_PROBE_TOKEN;
const allowedHost=(process.platform==='darwin'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REF==='refs/heads/qa/v20-new-home-review-20261231')||(process.platform==='linux'&&process.env.VECTRAIL_DOT_LINUX_QA==='1');
if(!allowedHost||!/^qa-cache[\\/]probe-[a-zA-Z0-9]+$/.test(path.relative(root,fixture))||!/^([a-f0-9]{64})$/.test(token||'')||process.env.HOME!==path.join(fixture,'home')||process.env.VECTRAIL_CACHE_DIR)throw Error('QA-only scoped fixture required');
const expected=fs.realpathSync(path.join(root,'dist/index.html')), events=path.join(fixture,'child-events.ndjson');
const log=(event,detail={})=>fs.appendFileSync(events,JSON.stringify({event,time:Date.now(),pid:process.pid,...detail})+'\n',{mode:0o600});
const atomic=(filename,data)=>{const tmp=filename+'.'+crypto.randomBytes(8).toString('hex');fs.writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});fs.renameSync(tmp,filename)};
const authentic=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)&&crypto.timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(token,'hex'));
const exact=wc=>{try{return !wc.isDestroyed()&&fs.realpathSync(fileURLToPath(wc.getURL()))===expected}catch{return false}};
const expr='({state:document.readyState,api:!!window.vectrail,root:!!document.querySelector("[data-testid=vectrail-app]")})';
let wc,ready=false,busy=false,seq=0;
const fault=process.platform==='linux'?process.env.QA_PROBE_FAULT:'';
const within=(promise,label)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error(label+' timeout')),4000);Promise.resolve(promise).then(x=>{clearTimeout(timer);resolve(x)},e=>{clearTimeout(timer);reject(e)});});
const execute=async(method)=>{
 if(method==='heartbeat')return {pid:process.pid,ready};
 if(!ready||!wc||!exact(wc))throw Error('actual renderer not ready');
 if(method==='execute'){return await within(wc.executeJavaScript(expr),'executeJavaScript');}
 if(method==='debugger'){return await within(fault==='hold-debugger'?new Promise(()=>{}):wc.debugger.sendCommand('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true}),'debugger Runtime.evaluate');}
 if(method==='close'){await wc.executeJavaScript('window.vectrail.closeWindow();true');return {requested:true};}
 throw Error('method refused');
};
const response=(res,code,obj)=>{res.writeHead(code,{'Content-Type':'application/json','Connection':'close','Cache-Control':'no-store'});res.end(JSON.stringify(obj));};
const server=http.createServer(async(req,res)=>{
 log('http-entry',{method:req.method,route:req.url});
 res.on('finish',()=>log('http-finish',{code:res.statusCode}));
 try{
 if(!authentic(req.headers['x-vectrail-qa-token']))return response(res,403,{error:'auth denied'});
 if(fault==='drop-http-get'&&req.method==='GET'&&req.url==='/ready'&&!req.headers['x-qa-self']){log('injected-drop-http-get');return;}
 if(req.method==='GET'&&req.url==='/ready')return response(res,200,{ready,pid:process.pid});
 if(req.method!=='POST'||req.url!=='/probe')return response(res,404,{error:'route refused'});
 let body='';for await(const data of req){body+=String(data);if(body.length>1024)return response(res,413,{error:'oversize'});}
 const command=JSON.parse(body);log('http-dispatch',{method:command.method});
 const result=await execute(command.method);log('http-result',{method:command.method});return response(res,200,{result});
 }catch(e){log('http-error',{error:String(e.message)});response(res,500,{error:String(e.message)});}
});
function selfHttp(port,stage){const req=http.get({hostname:'127.0.0.1',port,path:'/ready',agent:false,headers:{'x-vectrail-qa-token':token,'x-qa-self':'1'}},res=>{res.resume();res.on('end',()=>log('self-http-end',{stage,code:res.statusCode}));});
 req.setTimeout(3000,()=>req.destroy(Error('self-http timeout')));req.on('error',e=>log('self-http-error',{stage,error:e.message}));}
server.listen(0,'127.0.0.1',()=>{
 const port=server.address().port;log('listen',{port});atomic(path.join(fixture,'port.json'),{port,pid:process.pid});
 selfHttp(port,'server-start');
});
const tick=setInterval(()=>{atomic(path.join(fixture,'heartbeat.json'),{pid:process.pid,time:Date.now(),ready});
 const next=seq+1,request=path.join(fixture,'request-'+next+'.json'),reply=path.join(fixture,'reply-'+next+'.json');
 if(busy||!fs.existsSync(request))return;
 busy=true;seq=next;
 (async()=>{try{const fd=fs.openSync(request,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);let input;try{const st=fs.fstatSync(fd);if(!st.isFile()||st.size>1024)throw Error('invalid request');input=JSON.parse(fs.readFileSync(fd,'utf8'));}finally{fs.closeSync(fd)}if(!authentic(input.token)||input.seq!==next)throw Error('auth/sequence denied');
 log('mailbox-entry',{seq:next,method:input.method});const result=await execute(input.method);atomic(reply,{seq:next,result});log('mailbox-result',{seq:next,method:input.method});
 }catch(e){atomic(reply,{seq:next,error:String(e.message)});log('mailbox-error',{seq:next,error:String(e.message)});}finally{busy=false;}})();
},250);
// Observable native calls only: preserve receiver, arguments, return and rejection.
const register=ipcMain.handle;
ipcMain.handle=function(channel,handler){
 return Reflect.apply(register,this,[channel,function(...args){
  log('ipc-enter',{channel});try{const result=Reflect.apply(handler,this,args);
   if(result&&typeof result.then==='function')result.then(()=>log('ipc-resolve',{channel}),()=>log('ipc-reject',{channel}));
   log('ipc-return',{channel});return result;
  }catch(error){log('ipc-throw',{channel});throw error;}
 }]);
};
app.on('browser-window-created',(_e,w)=>{
 for(const method of ['show','focus']){
  const original=w[method];w[method]=function(...args){log('window-native-enter',{method});try{return Reflect.apply(original,this,args)}finally{log('window-native-exit',{method})}};
 }
 w.on('ready-to-show',()=>log('window-ready-to-show',{id:w.id}));

 const c=w.webContents;log('window-created',{id:c.id});
 c.on('did-finish-load',()=>{if(!exact(c))return;if(wc&&wc!==c&&!wc.isDestroyed())throw Error('ambiguous renderer');wc=c;try{if(!c.debugger.isAttached())c.debugger.attach('1.3');ready=true;log('actual-renderer-attached',{id:c.id,url:c.getURL()});if(server.listening)selfHttp(server.address().port,'renderer-attached');}catch(e){log('attach-error',{error:e.message})}});
 c.on('did-start-loading',()=>{if(wc===c)ready=false});
 c.on('render-process-gone',(_e,d)=>log('renderer-gone',{reason:d.reason}));
});
app.on('quit',()=>{clearInterval(tick);server.close();log('quit')});
for(const [key,p] of Object.entries({home:process.env.HOME,documents:path.join(fixture,'docs'),videos:path.join(fixture,'home','Videos'),appData:path.join(fixture,'data'),userData:path.join(fixture,'electron-default')}))app.setPath(key,p);
// Dot Linux source sandbox's AF_UNIX singleton unavailable; Mac remains real.
// This workaround is restricted to the synthetic Linux diagnostic, no writer admission mocked.
if(process.platform==='linux')app.requestSingleInstanceLock=()=>true;
if(process.platform==='darwin')app.on('window-all-closed',()=>app.quit());
require(path.join(root,'dist-electron/main/index.js'));
