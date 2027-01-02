const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
module.exports=async ctx=>{
 if(ctx.electronPlatformName!=='win32'||ctx.arch!==1||process.platform!=='win32'||process.arch!=='x64')throw Error('Expected original Windows x64 Electron package');
 const res=path.join(ctx.appOutDir,'resources');
 if(['native-agent','full-pi-plan'].some(x=>fs.existsSync(path.join(res,x))))throw Error('Retired Pi resources forbidden');
 const pkg=path.join(ctx.appOutDir,'Vectrail.exe');
 if(!fs.lstatSync(pkg).isFile())throw Error('Missing package executable');
 const pe=fs.readFileSync(pkg);if(pe.readUInt16LE(0)!==0x5a4d||pe.readUInt32LE(pe.readUInt32LE(60))!==0x4550||pe.readUInt16LE(pe.readUInt32LE(60)+4)!==0x8664)throw Error('Unexpected Windows executable architecture');
 const files={};for(const rel of ['app.asar','Base.mp4','icon.png','motion/three.iife.js','licenses/ios_transfer.txt']){
  const file=path.join(res,rel),st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size<=0)throw Error('Required package resource absent: '+rel);
  files[rel]=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 }
 fs.mkdirSync('qa-cache',{recursive:true});fs.writeFileSync('qa-cache/EXTERNAL_RESOURCES.json',JSON.stringify({schema:1,files}));
 console.log('PASS external-only package PE/resources; retired Pi absent');
};
