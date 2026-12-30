import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { getAutoSaveEnabled, getCloudAiConfig, getPluginEnabledState, setPluginEnabledState } from '../src/main/settings';
import { ProjectStore } from '../src/main/state';

describe('existing user-data compatibility',()=>{
  it('opens a v1 project and preserves previous settings, plugin state and project data using an isolated AppData fixture',()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-upgrade-fixture-'));
    const old=process.env.VECTRAIL_CACHE_DIR;
    process.env.VECTRAIL_CACHE_DIR=dir;
    try{
      fs.mkdirSync(path.join(dir,'Config'),{recursive:true});
      const settings=path.join(dir,'Config','settings.json');
      fs.writeFileSync(settings,JSON.stringify({
        cloudAi:{baseUrl:'https://example.invalid/v1',apiKey:'fixture-only',model:'legacy-model'},
        autoSave:false,pluginsEnabled:{'dji-wireless-import':false},recentProjects:[],
      }));
      const input={version:1,width:1280,height:720,fps:30,settingsLocked:false,assets:[],
        videoTracks:[{id:'video-old',kind:'video'}],audioTracks:[{id:'audio-old',kind:'audio'}],
        clips:[],markers:[]};
      const f=path.join(dir,'old.vectrail');
      fs.writeFileSync(f,JSON.stringify(input));
      const initial=fs.readFileSync(f,'utf8');
      const app=new ProjectStore();app.openFromFile(f);
      expect(app.project).toEqual(input);
      expect(fs.readFileSync(f,'utf8')).toBe(initial);
      expect(getAutoSaveEnabled()).toBe(false);
      expect(getCloudAiConfig()).toMatchObject({baseUrl:'https://example.invalid/v1',apiKey:'fixture-only',model:'legacy-model'});
      expect(getPluginEnabledState('dji-wireless-import')).toBe(false);
      setPluginEnabledState('apple-ios-import',true);
      expect(getPluginEnabledState('apple-ios-import')).toBe(true);
      expect(getPluginEnabledState('dji-wireless-import')).toBe(false);
      expect(getCloudAiConfig().model).toBe('legacy-model');
      expect(JSON.parse(fs.readFileSync(settings,'utf8')).recentProjects).toContain(f);
      app.saveToFile(path.join(dir,'copy.vectrail'));
      expect(JSON.parse(fs.readFileSync(path.join(dir,'copy.vectrail'),'utf8'))).toEqual(input);
    } finally {
      if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;
      fs.rmSync(dir,{recursive:true,force:true});
    }
  });
});
