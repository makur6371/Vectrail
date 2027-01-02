import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
export interface OriginalCliLoginTarget{executable:string;args:readonly string[];env:NodeJS.ProcessEnv;cwd:string}
/** No renderer-supplied command string, no shell, no credential capture.
 * A launched terminal is user-owned; successful spawn is NOT authentication. */
function validTarget(t:OriginalCliLoginTarget){if(!path.isAbsolute(t.executable)||!path.isAbsolute(t.cwd)||fs.realpathSync(t.executable)!==t.executable||!fs.statSync(t.executable).isFile()||fs.realpathSync(t.cwd)!==t.cwd||!fs.lstatSync(t.cwd).isDirectory()||t.args.length>12||t.args.some(x=>typeof x!=='string'||x.length>4096||/[\x00-\x1f\x7f]/.test(x)))throw Error('Official CLI login launch target was not verified');}
const loginProfilePaths=new Set(['HOME','USERPROFILE','QWEN_HOME','QWEN_RUNTIME_DIR','CODEBUDDY_CONFIG_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME','OPENCODE_CONFIG','OPENCODE_CONFIG_DIR']);
function profileEnvironment(t:OriginalCliLoginTarget):Record<string,string>{
 const result:Record<string,string>={};
 for(const [key,value] of Object.entries(t.env)){if(!value||!loginProfilePaths.has(key))continue;if(!path.isAbsolute(value)||fs.realpathSync(value)!==value||fs.lstatSync(value).isSymbolicLink())throw Error('Original Agent profile is not a canonical verified path');result[key]=value;}
 for(const k of ['QWEN_DISABLE_AUTO_TITLE'])if(t.env[k]==='1')result[k]='1';
 return result;
}
function cleanLoginEnvironment(t:OriginalCliLoginTarget):Record<string,string>{
 const clean=profileEnvironment(t);
 for(const key of ['PATH','LANG','LC_ALL','LC_CTYPE','DISPLAY','WAYLAND_DISPLAY','DBUS_SESSION_BUS_ADDRESS','XAUTHORITY','XDG_RUNTIME_DIR','USER','LOGNAME','TERM','SHELL','TMPDIR','TMP','TEMP']){const v=t.env[key];if(v&&v.length<=8192&&!/[\x00-\x1f\x7f]/.test(v))clean[key]=v;}
 return clean;
}
function manualLoginCommand(t:OriginalCliLoginTarget):string{
 const env=cleanLoginEnvironment(t);if(process.platform==='win32'){const quote=(x:string)=>"'"+x.replace(/'/g,"''")+"'";return ['Set-Location -LiteralPath '+quote(t.cwd),...Object.entries(env).map(([k,v])=>'$env:'+k+' = '+quote(v)),'& '+[t.executable,...t.args].map(quote).join(' ')].join('\n');}
 const quote=(x:string)=>"'"+x.replace(/'/g,"'\"'\"'")+"'";return ['cd '+quote(t.cwd),'env -i '+Object.entries(env).map(([k,v])=>k+'='+quote(v)).join(' ')+' '+[t.executable,...t.args].map(quote).join(' ')].join('\n');
}
function trustedTerminal(file:string){try{const target=fs.realpathSync(file),s=fs.statSync(target);if(!s.isFile())return;if(process.platform!=='win32'&&(s.uid!==0||s.mode&0o022))return;return target;}catch{return;}}
export function originalTerminalCommand(target:OriginalCliLoginTarget):{bin:string;args:string[]}|undefined{
 validTarget(target);profileEnvironment(target);
 if(process.platform==='win32'){const root=process.env.SystemRoot??process.env.WINDIR;if(!root||!path.isAbsolute(root))return;const bin=trustedTerminal(path.join(root,'System32','conhost.exe'));return bin?{bin,args:[target.executable,...target.args]}:undefined;}
 if(process.platform==='linux'){
  const envBin=trustedTerminal('/usr/bin/env');if(!envBin)return;const clean=cleanLoginEnvironment(target);
  for(const [file,prefix] of [['/usr/bin/x-terminal-emulator',['-e']],['/usr/bin/gnome-terminal',['--']],['/usr/bin/konsole',['-e']],['/usr/bin/xterm',['-e']]] as const){const bin=trustedTerminal(file);if(bin)return {bin,args:[...prefix,envBin,'-i',...Object.entries(clean).map(([k,v])=>k+'='+v),target.executable,...target.args]};}
 }
 // macOS Terminal's AppleEvents shell-command path is intentionally not used.
 return undefined;
}
export async function openOriginalCliTerminal(target:OriginalCliLoginTarget,signal:AbortSignal):Promise<void>{
 signal.throwIfAborted();const launch=originalTerminalCommand(target);if(!launch)throw Error('No verified native terminal launcher. Run the following command in your terminal, complete official login, then rescan.\n'+manualLoginCommand(target));
 await new Promise<void>((resolve,reject)=>{const child=spawn(launch.bin,launch.args,{cwd:target.cwd,env:process.platform==='linux'?cleanLoginEnvironment(target):target.env,shell:false,windowsHide:false,detached:true,stdio:'ignore'});
  child.once('error',()=>reject(Error('Could not open the native terminal. Use official login instructions and rescan.')));child.once('spawn',()=>{child.unref();resolve();});
 });
}
