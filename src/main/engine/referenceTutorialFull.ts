import fs from 'node:fs';
import path from 'node:path';
import { ensureExplainerBoardPng } from './boardGenerator';
import { ensureSfxWav } from './sfxGenerator';
import { getDurableDataDir } from './ffmpeg';
import { renderPointerImage } from './referenceLaunchEffects';
import { addTrack, makeClipsForAsset, newId, projectDuration, snapFrame } from '../../shared/project';
import type { Clip, MediaAsset, Project, RGBA } from '../../shared/types';
import type { ProjectStore } from '../state';

export interface ReferenceTutorialFullInput {
  hostId: string;
  screenId: string;
  nodeImageId?: string;
  board: 'light' | 'dark';
  sound: boolean;
  zh: boolean;
}
const white: RGBA = {r:1,g:1,b:1,a:1};
const dark: RGBA = {r:.05,g:.09,b:.12,a:.94};
const mint: RGBA = {r:.57,g:.94,b:.76,a:1};
const beats = [
  [0,2.7,'结果预告','Result first'],
  [2.7,5.6,'三步路线','Three steps'],
  [5.6,13,'导入素材','Import media'],
  [13,21,'连接节点','Connect nodes'],
  [21,25.4,'检查结果','Check playback'],
  [25.4,30,'复盘流程','Review the workflow'],
] as const;
const ringMoments = [[15.05,.39,.55],[16.60,.51,.53],[18.15,.62,.48]] as const;

function visual(draft:Project,asset:MediaAsset,trackID:string,time:number,seconds:number,offset=0){
  const c=makeClipsForAsset(draft,asset,time,trackID,(draft.audioTracks[0]??addTrack(draft,'audio')).id,offset,seconds)
    .find((item)=>item.kind!=='audio');
  if(!c)throw new Error('素材没有可用画面。');
  delete c.linkID;
  draft.clips.push(c);
  return c;
}

export async function applyReferenceTutorialFull(store:ProjectStore,input:ReferenceTutorialFullInput){
  const project=store.project;
  const needsCanvas=Math.abs(project.width/project.height-16/9)>.015;
  if(needsCanvas&&(project.clips.length>0||project.settingsLocked))throw new Error('请在16:9项目套用30秒教程。');
  const host=project.assets.find(a=>a.id===input.hostId&&a.kind==='video'&&a.duration>=30);
  const screen=project.assets.find(a=>a.id===input.screenId&&a.kind==='video'&&a.duration>=19.8);
  const node=project.assets.find(a=>a.id===input.nodeImageId&&a.kind==='image');
  if(!host||!screen||host.id===screen.id)throw new Error('需要两段不同素材：30秒口播和至少19.8秒录屏。');
  const fps=project.fps;
  const frame=(seconds:number)=>snapFrame(seconds,fps);
  const width=needsCanvas?1920:Math.min(1920,project.width);
  const height=needsCanvas?1080:Math.round(width*project.height/project.width);
  const boardFile=ensureExplainerBoardPng(input.board==='dark'?'blackboard':'grid_light',width,height);
  const ringFile=path.join(getDurableDataDir('Boards'),'tutorial-native-click-ring-v1.png');
  if(!fs.existsSync(ringFile))fs.writeFileSync(ringFile,renderPointerImage('#76f1ac'));
  const files=[boardFile,ringFile,...(input.sound?[ensureSfxWav('click')]:[])];
  const [board,ring,sfx]=await store.importFiles(files);
  if(!board||!ring||(input.sound&&!sfx))throw new Error('教程独立资源导入未完成。');
  let clipId='';
  store.mutate(draft=>{
    if(!draft.assets.some(a=>a.id===host.id)||!draft.assets.some(a=>a.id===screen.id))throw new Error('用户素材已不在当前项目。');
    if(needsCanvas){
      if(draft.clips.length>0||draft.settingsLocked)throw new Error('项目画幅在导入期间发生变化，请先设为16:9。');
      draft.width=width;draft.height=height;
    }
    const start=Math.ceil(projectDuration(draft)*fps-1e-6)/fps;
    const ts=(n:number)=>start+frame(n);
    const dur=(a:number,b:number)=>frame(b)-frame(a);
    const base=addTrack(draft,'video'), screenTrack=addTrack(draft,'video'), hostTrack=addTrack(draft,'video');
    const nodeTrack=addTrack(draft,'video'), ringTrack=addTrack(draft,'video'), chapterTrack=addTrack(draft,'video');
    const titleTrack=addTrack(draft,'video'), lineTrack=addTrack(draft,'video'), progressTrack=addTrack(draft,'video');
    const voiceTrack=addTrack(draft,'audio');
    const sfxTrack=input.sound?addTrack(draft,'audio'):undefined;
    visual(draft,board,base.id,start,frame(30));
    const voice=makeClipsForAsset(draft,host,start,hostTrack.id,voiceTrack.id,0,frame(30)).find(c=>c.kind==='audio');
    if(voice){delete voice.linkID;draft.clips.push(voice);}
    const open=visual(draft,host,screenTrack.id,start,dur(0,2.7));
    // Intro and conclusion retain a narrow view of the same presenter; the board stays visible.
    open.transform={x:.26,y:0,scale:.50,opacity:1,rotation:0,cornerRadius:.025,borderWidth:4,borderColor:'#76f1ac'};
    clipId=open.id;
    for(const [from,to,zoom] of [[5.6,13.5,1],[13.5,19.6,1.075],[19.6,25.4,1]] as const){
      const c=visual(draft,screen,screenTrack.id,ts(from),dur(from,to),frame(from)-frame(5.6));
      c.transform={x:-.039,y:.016,scale:.71*zoom,opacity:1,rotation:0,cornerRadius:.021,borderWidth:3,borderColor:'#76f1ac'};
    }
    const presenter=visual(draft,host,hostTrack.id,ts(5.6),dur(5.6,25.4),frame(5.6));
    const ratio=Math.max(.1,host.width/host.height||16/9);
    const fit=Math.min(draft.width,draft.height*ratio);
    presenter.transform={x:.377,y:.177,scale:draft.height*.30/Math.min(1,1/ratio)/fit,opacity:1,rotation:0};
    presenter.mask={shape:'circle',x:.5,y:.5,width:Math.min(1,1/ratio),height:Math.min(1,ratio),feather:.012,borderWidth:4,borderColor:'#fff5e7'};
    // Editable node callout outside the recording. Real project assets are optional.
    if(node){
      const c=visual(draft,node,nodeTrack.id,ts(13.15),dur(13.15,20.75));
      c.transform={x:.36,y:-.159,scale:.19,opacity:1,rotation:0,cornerRadius:.03,borderWidth:3,borderColor:'#76f1ac'};
    }
    for(const [t,x,y] of ringMoments){
      const ringClip=visual(draft,ring,ringTrack.id,ts(t),frame(.60));
      ringClip.transform={x:x-.5,y:y-.5,scale:.13,opacity:1,rotation:0,keyframes:[
        {time:0,opacity:0},{time:.12,opacity:1},{time:.52,opacity:.72},{time:.58,opacity:0},
      ]};
    }
    const text=(trackID:string,a:number,b:number,string:string,x:number,y:number,size:number,color:RGBA,bgColor?:RGBA,entrance:NonNullable<Clip['text']>['entrance']='none')=>{
      draft.clips.push({id:newId(),trackID,start:ts(a),duration:dur(a,b),kind:'text',text:{
        string,x,y,size,color,bgColor,bgPadding:12,fontName:'Microsoft YaHei',bold:true,entrance,
      }});
    };
    const say=(cn:string,en:string)=>input.zh?cn:en;
    const tag={r:.07,g:.27,b:.17,a:.93};
    for(const [i,[a,b,cn,en]] of beats.entries()){
      text(chapterTrack.id,a,b,say(cn,en),.114,.085,33,mint,tag);
      text(progressTrack.id,a,b,say('步骤 '+(i+1)+' / 6','STEP '+(i+1)+' / 6'),.867,.082,28,mint,tag);
    }
    const caps=[
      [0,2.7,'先看最后做出来的样子','Start with the result'],
      [2.7,5.6,'导入、连线、检查，只做三步','Import, connect, and verify'],
      [5.6,13,'把参考素材拖到画布上','Bring the references onto the canvas'],
      [13,21,'点住端口，逐个连到视频节点','Connect each port to the video node'],
      [21,25.4,'播放一遍，确认素材都在','Play it through and check the references'],
      [25.4,30,'按这个顺序再走一遍','Review the same three steps'],
    ] as const;
    for(const [a,b,cn,en] of caps)text(lineTrack.id,a,b,say(cn,en),.5,.926,45,white,dark);
    text(titleTrack.id,0,2.7,say('素材怎样变成视频？','How do references become video?'),.285,.41,63,white,dark,'pop');
    text(titleTrack.id,2.7,5.6,say('01 导入   →   02 连线   →   03 检查','01 Import  →  02 Connect  →  03 Check'),.50,.49,47,white,dark,'slideUp');
    if(!node)text(nodeTrack.id,14.1,19.6,say('输入  →  视频节点','Input  →  Video node'),.82,.34,30,mint,dark,'pop');
    text(titleTrack.id,25.4,30,say('导入素材 → 连接节点 → 检查','Import → Connect → Check'),.50,.49,52,white,dark,'slideUp');
    if(sfx && sfxTrack)for(const phase of [5.6,6.65,7.85,9.05,13,15.05,16.6,18.15,21,25.4]){
      const cue:Clip=makeClipsForAsset(draft,sfx,ts(phase),base.id,sfxTrack.id)[0];
      cue.gainDB=-19;cue.fadeIn=.01;cue.fadeOut=.04;
      draft.clips.push(cue);
    }
  },true);
  return {snapshot:store.snapshot(),clipId};
}

