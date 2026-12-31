// Test-only, native Electron actual renderer bridge. Never bundled or used by Vectrail.
const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {fileURLToPath}=require('node:url');
const hosted=(process.platform==='darwin'||process.platform==='win32')&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REF==='refs/heads/qa/v20-final-native-20261231';
const dotLinux=process.platform==='linux'&&process.env.VECTRAIL_DOT_LINUX_QA==='1';
function install(){
 const root=fs.realpathSync(process.cwd()),fixture=fs.realpathSync(process.env.QA_DRIVER_ROOT||''),relative=path.relative(root,fixture);
 if(!hosted&&!dotLinux)throw Error('Native source QA fixture only');
 if(!/^qa-cache[\\/]((data-ui|workbench-gui)-[a-zA-Z0-9]+)$/.test(relative)||!process.env.HOME||path.resolve(process.env.HOME)!==path.join(fixture,'home'))throw Error('Unsafe QA renderer fixture');
 const port=Number(process.env.QA_DRIVER_PORT),token=process.env.QA_DRIVER_TOKEN;
 if(!Number.isInteger(port)||port<1024||port>65535||!/^([a-f0-9]{64})$/.test(token||''))throw Error('Invalid QA driver setup');
 const expected=fs.realpathSync(path.join(root,'dist','index.html'));
 const allowed=new Set(['Runtime.evaluate','Page.reload','Page.captureScreenshot','Emulation.setDeviceMetricsOverride','Input.dispatchKeyEvent']);
 let contents,ready=false,loading=false;
 const exact=wc=>{try{return fs.realpathSync(fileURLToPath(wc.getURL()))===expected}catch{return false}};
 const observe=win=>{
   const wc=win.webContents;
   wc.on('did-start-loading',()=>{if(contents===wc)loading=true;});
   wc.on('did-finish-load',()=>{
    if(!exact(wc))return;
    if(contents&&contents!==wc&&!contents.isDestroyed()){ready=false;console.error('QA actual renderer ambiguity');return;}
    contents=wc;loading=false;
    try{if(!wc.debugger.isAttached())wc.debugger.attach('1.3');ready=true;console.log('QA actual renderer debugger attached',wc.id,wc.getURL());}
    catch(e){ready=false;console.error('QA debugger attach failed:',e.message);}
   });
   wc.on('render-process-gone',(_e,detail)=>{if(contents===wc)ready=false;console.error('QA actual renderer gone',detail.reason);});
   wc.on('destroyed',()=>{if(contents===wc){contents=undefined;ready=false;console.log('QA actual renderer destroyed')}});
 };
 app.on('browser-window-created',(_event,win)=>observe(win));
 const authentic=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&crypto.timingSafeEqual(Buffer.from(x,'hex'),Buffer.from(token,'hex'));
 const json=(res,code,obj)=>{const body=JSON.stringify(obj);res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','Connection':'close'});res.end(body)};
 const server=http.createServer(async(req,res)=>{
  if(!authentic(req.headers['x-vectrail-qa-token'])){json(res,403,{error:'QA authorization failed'});return;}
  const actual=ready&&!loading&&contents&&!contents.isDestroyed()&&exact(contents)&&contents.debugger.isAttached();
  if(req.method==='GET'&&req.url==='/ready'){json(res,actual?200:503,{ready:Boolean(actual),url:actual?contents.getURL():null});return;}
  if(req.method!=='POST'||req.url!=='/command'){json(res,404,{error:'Unknown QA route'});return;}
  if(!actual){json(res,503,{error:'Actual renderer not loaded'});return;}
  try{
   let body='';for await(const data of req){body+=String(data);if(Buffer.byteLength(body)>262144){json(res,413,{error:'QA request too large'});return;}}
   const request=JSON.parse(body);
   if(!allowed.has(request.method)||typeof request.params!=='object'||request.params===null||Array.isArray(request.params)){json(res,400,{error:'QA debugger method refused'});return;}
   const result=await contents.debugger.sendCommand(request.method,request.params);
   json(res,200,{result});
  }catch(e){json(res,500,{error:String(e.message||e).slice(0,500)});}
 });
 server.on('error',e=>{console.error('QA debugger bridge listen failed:',e.message)});
 server.listen(port,'127.0.0.1',()=>console.log('QA native debugger loopback ready, scope: synthetic fixture'));
 app.on('quit',()=>server.close());
}
module.exports={install};
