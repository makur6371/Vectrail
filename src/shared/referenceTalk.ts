import { addTrack, cloneProject, createSolidClip, makeClipsForAsset, newId, projectDuration, snapFrame } from './project';
import type { Clip, MediaAsset, Project, RGBA } from './types';

const yellow: RGBA = { r: 1, g: .84, b: .18, a: 1 };
const white: RGBA = { r: 1, g: 1, b: 1, a: 1 };
const dark: RGBA = { r: .04, g: .04, b: .04, a: 1 };

export type TalkReferenceMode = 'comparison' | 'full';

export function appendReferenceTalk(input: Project, hostId: string, timelineId?: string, insertId?: string, zh = true, mode: TalkReferenceMode = 'comparison') {
  const full = mode === 'full';
  const total = full ? 30 : 10;
  if (Math.abs(input.width / input.height - 9 / 16) > .01) {
    throw new Error(zh ? '原片是竖屏，请在 9:16 项目里套用。' : 'The reference is portrait; use a 9:16 project.');
  }
  const host = input.assets.find((a) => a.id === hostId && a.kind === 'video' && a.duration >= total);
  if (!host) throw new Error(zh ? `请选择至少 ${total} 秒的口播视频。` : `Choose at least ${total} seconds of presenter footage.`);
  const timeline = input.assets.find((a) => a.id === timelineId && a.kind === 'image');
  const insert = input.assets.find((a) => a.id === insertId && a.kind === 'image');
  if (full) return assemblePortraitTalk(input,host,timeline,insert,zh);
  const project = cloneProject(input);
  const voice = addTrack(project, 'audio');
  const bg = addTrack(project, 'video');
  const bottom = addTrack(project, 'video');
  const left = addTrack(project, 'video');
  const right = addTrack(project, 'video');
  const leftText = addTrack(project, 'video');
  const rightText = addTrack(project, 'video');
  const labelL = addTrack(project, 'video');
  const labelR = addTrack(project, 'video');
  const start = Math.ceil(projectDuration(project) * project.fps - 1e-6) / project.fps;
  const tick = (n: number) => snapFrame(n, project.fps);
  const duration = tick(10);
  createSolidClip(project, '#060608', start, duration, bg.id);
  const cell = (clip: Clip, x: number, y: number, scale: number) => {
    clip.transform = { x, y, scale, rotation: 0, opacity: 1 };
    delete clip.linkID;
    return clip;
  };
  const bottomScale = timeline ? Math.min(.97, .415 * (timeline.width / timeline.height) / (9 / 16)) : .96;
  if (timeline) {
    project.clips.push(cell(makeClipsForAsset(project, timeline, start, bottom.id, voice.id, 0, duration)[0],
      0, .268, bottomScale));
  } else {
    const slate = createSolidClip(project, '#202126', start, duration, bottom.id);
    slate.transform = { x: 0, y: .275, scale: 1, scaleX: .98, scaleY: .42, rotation: 0, opacity: 1 };
  }
  const centralVoice = makeClipsForAsset(project, host, start, left.id, voice.id, 0, duration).find((c) => c.kind === 'audio');
  if (centralVoice) { delete centralVoice.linkID; project.clips.push(centralVoice); }
  const baseline = cell(makeClipsForAsset(project, host, start, right.id, voice.id, 0, duration)
    .find((clip) => clip.kind === 'video')!, .25, -.186, .494);
  project.clips.push(baseline);
  const split = insert ? [[0, 3.1], [6.7, 10]] : [[0, 10]];
  const packaged = split.map(([from, to]) => cell(makeClipsForAsset(project, host, start + tick(from), left.id,
    voice.id, tick(from), tick(to) - tick(from)).find((clip) => clip.kind === 'video')!, -.25, -.186, .494));
  project.clips.push(...packaged);
  if (insert) project.clips.push(cell(makeClipsForAsset(project, insert, start + tick(3.1), left.id,
    voice.id, 0, tick(6.7) - tick(3.1))[0], -.25, -.186, .494));
  const text = (trackID: string, x: number, y: number, string: string, size: number, color: RGBA, from = 0, to = 10) =>
    project.clips.push({ id: newId(), trackID, kind: 'text', start: start + tick(from), duration: tick(to) - tick(from),
      text: { x, y, string, size, color, fontName: 'Microsoft YaHei', bold: true, strokeColor: dark, strokeWidth: 1.1 } });
  text(labelL.id, .25, .033, zh ? '包装' : 'Polished', 35, yellow);
  text(labelR.id, .75, .033, zh ? '基础' : 'Baseline', 35, yellow);
  const lines = [
    [0, 3.1, '把关键词挑出来', 'Pick the key word', '关键词', 'Key word'],
    [3.1, 6.7, '有画面就放证据', 'Show visual evidence', '画面证据', 'Evidence'],
    [6.7, 10, '然后回到讲述者', 'Return to the presenter', '回到人物', 'Presenter'],
  ] as const;
  for (const [from, to, cn, en, keyCn, keyEn] of lines) {
    text(rightText.id, .75, .43, zh ? cn : en, 17, white, from, to);
    text(leftText.id, .25, .43, zh ? keyCn : keyEn, 24, yellow, from, to);
  }
  if (!timeline) {
    const mock = addTrack(project, 'video');
    text(mock.id, .5, .77, zh ? '可换成自己的剪辑时间线录屏帧' : 'Replace with your own timeline frame', 20, white);
  }
  return { project, firstClipId: packaged[0].id };
}

function assemblePortraitTalk(input: Project, host: MediaAsset, proof: MediaAsset | undefined, insert: MediaAsset | undefined, zh: boolean) {
  const project=cloneProject(input);
  const start=Math.ceil(projectDuration(project)*project.fps-1e-6)/project.fps;
  const tick=(n:number)=>snapFrame(n,project.fps);
  const bg=addTrack(project,'video'), video=addTrack(project,'video'), overlays=addTrack(project,'video');
  const titleTrack=addTrack(project,'video'), labelTrack=addTrack(project,'video'), capTrack=addTrack(project,'video');
  const voice=addTrack(project,'audio');
  createSolidClip(project,'#161c22',start,30,bg.id);
  const narration=makeClipsForAsset(project,host,start,video.id,voice.id,0,tick(30)).find(c=>c.kind==='audio');
  if(narration){delete narration.linkID;project.clips.push(narration);}
  const beats=[
    [0,4,'先看这个差别','Look at the difference'],
    [4,8,'先把条件说清楚','Set the baseline before comparing'],
    [8,15,'看实际过程，不看宣传词','Watch the actual workflow'],
    [15,23,'这里就是我用的证据','Here is the supporting evidence'],
    [23,30,'所以我会这样选','Here is what I would choose'],
  ] as const;
  let firstClipId='';
  const text=(trackID:string, from:number,to:number,string:string,x:number,y:number,size:number,color:RGBA, emphasis=false)=>{
    const c:Clip={id:newId(),trackID,kind:'text',start:start+tick(from),duration:tick(to)-tick(from),
      text:{string,x,y,size,color,fontName:'Microsoft YaHei',bold:true,strokeColor:dark,strokeWidth:2.2,
        bgColor:emphasis?{r:.05,g:.06,b:.08,a:.8}:undefined,bgPadding:14,entrance:emphasis?'pop':'none'}};
    project.clips.push(c);
  };
  for(const [i,[from,to,cn,en]] of beats.entries()){
    const duration=tick(to)-tick(from);
    const picture=i===2?insert:i===3?proof:undefined;
    const talking=makeClipsForAsset(project,host,start+tick(from),video.id,voice.id,tick(from),duration).find(c=>c.kind==='video')!;
    delete talking.linkID;
    if(i===1||i===4) talking.transform={x:0,y:0,scale:i===1?1.08:1.12,opacity:1,rotation:0};
    if(picture&&i===2) talking.transform={x:0,y:0,scale:1,opacity:.37,rotation:0};
    if(picture&&i===3){
      const aspect=host.width/host.height||9/16, fitW=Math.min(project.width,project.height*aspect);
      const size=project.width*.23/Math.min(1,1/aspect)/fitW;
      talking.transform={x:.345,y:.24,scale:size,opacity:1,rotation:0};
      talking.mask={shape:'circle',x:.5,y:.5,width:Math.min(1,1/aspect),height:Math.min(1,aspect),feather:.009,borderWidth:4,borderColor:'#ffffff'};
    }
    if(!firstClipId)firstClipId=talking.id;
    project.clips.push(talking);
    if(picture){
      const img=makeClipsForAsset(project,picture,start+tick(from),overlays.id,voice.id,0,duration)[0];
      img.transform={x:0,y:i===3?-.105:0,scale:.87,opacity:1,rotation:0,cornerRadius:.025,borderColor:'#ffffff',borderWidth:2};
      project.clips.push(img);
    }
    text(capTrack.id,from,to,zh?cn:en,.5,.89,38,white);
  }
  text(titleTrack.id,0,3.1,zh?'实际差别有多大？':'How big is the difference?',.50,.22,52,yellow,true);
  text(labelTrack.id,8,15,zh?'操作片段':'WORKFLOW',.5,.18,32,yellow,true);
  text(labelTrack.id,15,23,zh?'证据与来源':'EVIDENCE',.5,.12,32,yellow,true);
  text(titleTrack.id,23,28.8,zh?'先验证，再下结论':'Verify, then decide',.5,.21,48,yellow,true);
  return {project,firstClipId};
}


