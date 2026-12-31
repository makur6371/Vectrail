/** The editor is a local document, not a web browser. Only that exact main
 * frame may access the powerful preload IPC API. Development uses an explicit
 * loopback Vite origin; production never trusts a configurable remote URL. */
import {pathToFileURL} from 'node:url';

export function editorDocumentUrl(file:string,packaged:boolean,devUrl?:string):string{
 if(!packaged&&devUrl){
  const u=new URL(devUrl);
  if(!['http:','https:'].includes(u.protocol)||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.username||u.password||u.search||u.hash)throw Error('Editor development URL must be an exact loopback document');
  return u.href;
 }
 return pathToFileURL(file).href;
}
export function matchesEditorDocument(observed:string,expected:string):boolean{
 try{const url=new URL(observed),target=new URL(expected);url.hash='';target.hash='';return url.href===target.href;}catch{return false;}
}
export function assertTrustedEditorSender(event:{sender:unknown;senderFrame?:{url:string}|null},editor:{webContents:{mainFrame:{url:string};isDestroyed?:()=>boolean};isDestroyed:()=>boolean}|null,expected:string){
 if(!editor||editor.isDestroyed()||editor.webContents.isDestroyed?.()||event.sender!==editor.webContents||!event.senderFrame||event.senderFrame!==editor.webContents.mainFrame||!matchesEditorDocument(event.senderFrame.url,expected))throw Error('Untrusted editor IPC sender');
}
