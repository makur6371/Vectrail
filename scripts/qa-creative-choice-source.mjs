// Real Electron renderer interaction using actual AgentStudioPanel source.
// Mock host only captures outgoing prompts, no provider/network and no user profile.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {build} from 'vite';import {spawnSync} from 'node:child_process';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);const root=process.cwd(),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vt-creative-choice-gui-'));
const out=path.join(tmp,'dist'),electron=require('electron');
const driver=path.join(tmp,'driver.cjs'),html=path.join(out,'tests','fixtures','creative-choice-gui.html');
try{
 await build({configFile:false,root,base:'./',logLevel:'error',esbuild:{jsx:'automatic'},build:{outDir:out,emptyOutDir:true,rollupOptions:{input:path.resolve(root,'tests/fixtures/creative-choice-gui.html')}}});
 fs.writeFileSync(driver,`
const {app,BrowserWindow}=require('electron');const fs=require('fs');const assert=require('node:assert/strict');const path=require('path');
app.setPath('userData',${JSON.stringify(path.join(tmp,'profile'))});
if(process.platform==='linux')app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor','1');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 let w=new BrowserWindow({width:640,height:760,show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,offscreen:true,backgroundThrottling:false}});
 let errors=[];w.webContents.on('console-message',(_e,l,m)=>{if(l>=3)errors.push(m)});
 await w.loadFile(${JSON.stringify(html)});const evaluate=s=>w.webContents.executeJavaScript(s);
 const q='[data-testid=creative-choice-card]',toggle='[data-testid=creative-choice-toggle]',format='[data-testid=creative-choice-format]',send='[data-testid=btn-agent-send]',prompt='[data-testid=agent-prompt-input]';
 const wait=async(fn)=>{for(let i=0;i<80;i++){if(await fn())return;await sleep(50)}throw Error('Timeout '+JSON.stringify(errors))};
 const exists=s=>evaluate('!!document.querySelector('+JSON.stringify(s)+')');
 const input=async text=>{await evaluate('(()=>{const e=document.querySelector('+JSON.stringify(prompt)+');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(text)+');e.dispatchEvent(new Event("input",{bubbles:true}))})()');await sleep(100)};
 const click=async selector=>{await evaluate('document.querySelector('+JSON.stringify(selector)+').click()');await sleep(100)};
 const choose=async(selector,value)=>{await evaluate('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event("change",{bubbles:true}))})()');await sleep(100)};
 const calls=()=>evaluate('window.creativeFixture.calls');
 await wait(()=>exists(prompt));assert.equal(await exists(q),false);
 // Truly optional: direct Send on collapsed card is exactly one original request.
 await input('做一条产品宣传片');await wait(()=>exists(q));assert.equal(await exists(format),false);assert.deepEqual(await calls(),[]);assert.ok(await evaluate('document.querySelector('+JSON.stringify(q)+').getBoundingClientRect().width>250'));
 await click(send);assert.deepEqual(await calls(),['做一条产品宣传片']);
 // User actually selects preferences: one explicit send, typed text + fixed values only.
 await input('做一条欢迎短片');await click(toggle);await wait(()=>exists(format));await choose(format,'vertical');await choose('[data-testid=creative-choice-duration]','15');
 assert.equal(await evaluate('document.querySelector('+JSON.stringify(format)+').value'),'vertical');assert.equal((await calls()).length,1);
 if(process.env.VT_CREATIVE_CHOICE_SCREENSHOT){await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');await sleep(300);const capture=await w.capturePage();const pixels=capture.getBitmap();let lo=255,hi=0;for(let i=0;i<pixels.length;i+=64){lo=Math.min(lo,pixels[i]);hi=Math.max(hi,pixels[i]);}assert.ok(hi-lo>40,'actual screenshot must be nonuniform');fs.writeFileSync(process.env.VT_CREATIVE_CHOICE_SCREENSHOT,capture.toPNG());}
 await click(send);const submitted=await calls();assert.equal(submitted.length,2);assert.match(submitted[1],/画幅：9:16/);assert.match(submitted[1],/时长：约15秒/);assert.match(submitted[1],/不是权限或费用授权/);assert.equal(await exists(q),false);
 // Changing actual request / project / model resets transient choices.
 await input('制作一条短片');await click(toggle);await choose(format,'square');await evaluate('window.creativeFixture.setScope("fixture-project-b")');await sleep(150);assert.equal(await exists(format),false);
 await click(toggle);assert.equal(await evaluate('document.querySelector('+JSON.stringify(format)+').value'),'');await choose(format,'wide');await evaluate('window.creativeFixture.setModel("mockB")');await sleep(150);assert.equal(await exists(format),false);
 await input('做一个2027欢迎短片，自己设计，惊艳到我');assert.equal(await exists(q),false);await click(send);assert.equal((await calls())[2],'做一个2027欢迎短片，自己设计，惊艳到我');
 assert.equal((await calls()).length,3);console.log('CREATIVE_CHOICE_GUI: actual composer mounted, collapsed direct send, selected choices exactly once, project/model invalidation, delegated bypass; no model calls');
 w.destroy();app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
`);
 const result=spawnSync(electron,['--ozone-platform=headless','--headless',driver],{stdio:'inherit',timeout:90000,env:{...process.env}});if(result.error||result.status!==0)throw result.error||Error('Electron GUI failed: '+result.status);
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
