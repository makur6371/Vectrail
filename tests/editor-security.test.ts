import {describe,it,expect} from 'vitest';
import {editorDocumentUrl,matchesEditorDocument,assertTrustedEditorSender} from '../src/main/editorSecurity';
describe('explicit editor frame security',()=>{
 const expected=editorDocumentUrl('/synthetic/app/dist/index.html',true,'https://untrusted.example/');
 it('packaged ignores development URL and only exact local renderer document is accepted',()=>{
  expect(expected).toMatch(/^file:/);expect(matchesEditorDocument(expected+'#home',expected)).toBe(true);
  for(const u of ['https://untrusted.example/',expected+'?x=1',expected.replace('index.html','other.html'),'file:///synthetic/app/dist/index.html.evil','about:blank'])expect(matchesEditorDocument(u,expected)).toBe(false);
 });
 it('development accepts exact loopback document, rejects credentials or untrusted origin',()=>{
  expect(editorDocumentUrl('/fixture',false,'http://localhost:5173/')).toEqual('http://localhost:5173/');
  for(const u of ['http://localhost.evil:5173/','http://user:pass@localhost:5173/','https://example.org/','file:///fixture'])expect(()=>editorDocumentUrl('/fixture',false,u)).toThrow();
 });
 it('rejects non-editor webContents, iframe, detached sender or same webContents after unexpected navigation',()=>{
  const mainFrame={url:expected},webContents={mainFrame},editor={webContents,isDestroyed:()=>false};
  expect(()=>assertTrustedEditorSender({sender:webContents,senderFrame:mainFrame},editor,expected)).not.toThrow();
  for(const event of [{sender:{},senderFrame:mainFrame},{sender:webContents,senderFrame:{url:expected}},{sender:webContents,senderFrame:null}])expect(()=>assertTrustedEditorSender(event,editor,expected)).toThrow();
  mainFrame.url='https://untrusted.example/';expect(()=>assertTrustedEditorSender({sender:webContents,senderFrame:mainFrame},editor,expected)).toThrow();
 });
});
