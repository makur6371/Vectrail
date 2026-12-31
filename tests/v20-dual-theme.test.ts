import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe,it,expect,vi} from 'vitest';
import {THEMES,normalizeAppTheme,toggleAppTheme} from '../src/shared/themes';
import {validUiPreference,normalizeUiPreferenceValues} from '../src/shared/uiPreferences';
import {getDurableDataDir} from '../src/main/engine/ffmpeg';
import {readUiPreferences,patchUiPreferences} from '../src/main/storage/uiPreferencesStore';
describe('two appearance themes and legacy migration',()=>{
 it('only dark/light selectable; original dark and light palettes and brand colors remain',()=>{
   expect(Object.keys(THEMES)).toEqual(['dark','light']);
   expect(THEMES.dark.bg).toBe('#0A0A0A');expect(THEMES.dark.text).toBe('#F2F2F0');
   expect(THEMES.light.bg).toBe('#F3F3F1');expect(THEMES.light.text).toBe('#161614');
   expect(THEMES.dark.accent).toBe('#FF4A1C');expect(THEMES.light.accent).toBe('#FF4A1C');
   expect(THEMES.dark.isLight).toBe(false);expect(THEMES.light.isLight).toBe(true);
   for(const value of ['dark','grey','amber',null,undefined,'system','unexpected'])expect(normalizeAppTheme(value)).toBe('dark');
   expect(normalizeAppTheme('light')).toBe('light');expect(toggleAppTheme('light')).toBe('dark');expect(toggleAppTheme('grey')).toBe('light');expect(toggleAppTheme('amber')).toBe('light');
   expect(validUiPreference('vectrail.theme.v1','amber')).toBe(true);expect(validUiPreference('vectrail.theme.v1','garbage')).toBe(false);
 });
 it('old durable file reads then migrates safely; light, locale and unrelated preferences persist',async()=>{
   const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-theme-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=root;
   const values={'vectrail.theme.v1':'amber','vectrail.lastDarkTheme.v1':'grey','vectrail.locale.v1':'zh','vectrail.agentChatWidth':'370'};
   const target=path.join(getDurableDataDir('Config'),'ui-preferences.json');fs.writeFileSync(target,JSON.stringify({version:1,values}));
   const legacy=new Map<string,string>(),listeners=new Map<string,()=>void>();
   const bind=()=>vi.stubGlobal('window',{localStorage:{getItem:(k:string)=>legacy.get(k)??null,setItem:(k:string,v:string)=>legacy.set(k,v),removeItem:(k:string)=>legacy.delete(k)},vectrail:{readUiPreferences,patchUiPreferences:async(p:unknown)=>patchUiPreferences(p),flushUiPreferences:patchUiPreferences},setTimeout,clearTimeout,addEventListener:(k:string,f:()=>void)=>listeners.set(k,f),dispatchEvent:()=>true});
   try{
    expect(readUiPreferences()).toEqual({ok:true,values});
    bind();vi.resetModules();const browser=await import('../src/renderer/uiPreferences');
    expect(browser.durableLocalStorage.getItem('vectrail.theme.v1')).toBe('dark');
    expect(browser.durableLocalStorage.getItem('vectrail.lastDarkTheme.v1')).toBe('dark');
    listeners.get('beforeunload')?.();
    const canonical=normalizeUiPreferenceValues(values);expect(readUiPreferences()).toEqual({ok:true,values:canonical});expect(JSON.parse(fs.readFileSync(target,'utf8')).values).toEqual(canonical);
    browser.durableLocalStorage.setItem('vectrail.theme.v1','light');listeners.get('beforeunload')?.();
    expect(readUiPreferences()).toEqual({ok:true,values:{...canonical,'vectrail.theme.v1':'light'}});
    vi.resetModules();const reloaded=await import('../src/renderer/uiPreferences');expect(reloaded.durableLocalStorage.getItem('vectrail.theme.v1')).toBe('light');
    expect(patchUiPreferences({'vectrail.theme.v1':'invalid'}).ok).toBe(false);expect(readUiPreferences()).toEqual({ok:true,values:{...canonical,'vectrail.theme.v1':'light'}});
   }finally{vi.unstubAllGlobals();vi.resetModules();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
 });
});
