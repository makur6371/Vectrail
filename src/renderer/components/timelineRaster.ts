/** Logical timeline coordinates never depend on the backing-store scale or
 * tile position. Only the pixels inside/relevant to the viewport are rasterized. */
export const TILE_X=256;
export const TILE_Y=128;
export const MAX_TIMELINE_RASTER_EDGE=4096;
export const MAX_TIMELINE_RASTER_PIXELS=4_000_000;
export interface TimelineViewport {width:number;height:number;anchorX:number;anchorY:number;dpr:number}
export interface TimelineRaster {x:number;y:number;width:number;height:number;pixelWidth:number;pixelHeight:number;scaleX:number;scaleY:number}
const finite=(v:number,fallback:number)=>Number.isFinite(v)?v:fallback;
export function timelineViewport(width:number,height:number,left:number,top:number,dpr:number):TimelineViewport{
 return {width:Math.max(1,Math.ceil(finite(width,1))),height:Math.max(1,Math.ceil(finite(height,1))),
  anchorX:Math.max(0,Math.floor(finite(left,0)/TILE_X)*TILE_X),anchorY:Math.max(0,Math.floor(finite(top,0)/TILE_Y)*TILE_Y),dpr:Math.max(0.5,Math.min(4,finite(dpr,1)))};
}
export function timelineRaster(totalWidth:number,totalHeight:number,v:TimelineViewport,quality=1):TimelineRaster{
 const worldW=Math.max(1,Math.ceil(finite(totalWidth,1))),worldH=Math.max(1,Math.ceil(finite(totalHeight,1)));
 // Clamp stale scroll anchors on shrink until the browser's real scroll
 // position is reported. The extra cell covers any within-cell scroll offset.
 const ax=Math.min(v.anchorX,Math.max(0,worldW-v.width)),ay=Math.min(v.anchorY,Math.max(0,worldH-v.height));
 const x=Math.max(0,ax-TILE_X), y=Math.max(0,ay-TILE_Y);
 const width=Math.max(1,Math.min(worldW,ax+v.width+2*TILE_X)-x),height=Math.max(1,Math.min(worldH,ay+v.height+2*TILE_Y)-y);
 const scale=Math.max(Number.EPSILON,Math.min(v.dpr*Math.max(0.1,Math.min(1,quality)),MAX_TIMELINE_RASTER_EDGE/width,MAX_TIMELINE_RASTER_EDGE/height,Math.sqrt(MAX_TIMELINE_RASTER_PIXELS/(width*height))));
 const pixelWidth=Math.max(1,Math.floor(width*scale)),pixelHeight=Math.max(1,Math.floor(height*scale));
 return {x,y,width,height,pixelWidth,pixelHeight,scaleX:pixelWidth/width,scaleY:pixelHeight/height};
}
export function timelineWorldPoint(clientX:number,clientY:number,world:{left:number;top:number}):{x:number;y:number}{
 return {x:clientX-world.left,y:clientY-world.top};
}
export function intersectsTimelineRaster(r:TimelineRaster,x:number,y:number,width:number,height:number):boolean{
 return x+width>=r.x&&x<=r.x+r.width&&y+height>=r.y&&y<=r.y+r.height;
}
/** Limit expensive thumbnail/audio loops to the visible tile, maintaining the
 * original index relative to the clip start (and therefore source timing). */
export function visibleTimelineSamples(r:TimelineRaster,clipX:number,clipW:number,step:number):[number,number]{
 if(step<=0||!Number.isFinite(step)||!Number.isFinite(clipW)||clipW<=0)return [0,0];
 const count=Math.max(0,Math.ceil(clipW/step));
 return [Math.max(0,Math.min(count,Math.floor((r.x-clipX)/step))),Math.max(0,Math.min(count,Math.ceil((r.x+r.width-clipX)/step)))];
}
