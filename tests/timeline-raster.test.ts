import {describe,it,expect} from 'vitest';
import {timelineViewport,timelineRaster,timelineWorldPoint,visibleTimelineSamples,intersectsTimelineRaster,MAX_TIMELINE_RASTER_EDGE,MAX_TIMELINE_RASTER_PIXELS,TILE_X,TILE_Y} from '../src/renderer/components/timelineRaster';
import fs from 'node:fs';
import path from 'node:path';

describe('bounded timeline raster, unchanged logical world',()=>{
 it.each([1,1.25,2])('4–30 min, 12+ tracks, zoom and scrolling at DPR %s',dpr=>{
  for(const seconds of [205,240,600,1800])for(const zoom of [12,48,240]){
   const worldW=Math.max(600,(seconds+8)*zoom),worldH=28+16*58+6*48;
   for(const [w,h] of [[280,220],[1400,360],[3840,2160]]){
    const viewW=Math.min(worldW,w),viewH=Math.min(worldH,h);
    for(const sx of [0,Math.max(0,(worldW-viewW)/2),Math.max(0,worldW-viewW)]){
      for(const sy of [0,Math.max(0,worldH-viewH)]){
       const v=timelineViewport(viewW,viewH,sx,sy,dpr),r=timelineRaster(worldW,worldH,v);
       expect(r.pixelWidth).toBeGreaterThan(0);expect(r.pixelHeight).toBeGreaterThan(0);
       expect(r.pixelWidth).toBeLessThanOrEqual(MAX_TIMELINE_RASTER_EDGE);expect(r.pixelHeight).toBeLessThanOrEqual(MAX_TIMELINE_RASTER_EDGE);
       expect(r.pixelWidth*r.pixelHeight).toBeLessThanOrEqual(MAX_TIMELINE_RASTER_PIXELS);
       expect(r.x).toBeLessThanOrEqual(sx);expect(r.y).toBeLessThanOrEqual(sy);
       expect(r.x+r.width).toBeGreaterThanOrEqual(Math.min(worldW,sx+viewW));expect(r.y+r.height).toBeGreaterThanOrEqual(Math.min(worldH,sy+viewH));
       expect(r.x+r.width).toBeLessThanOrEqual(worldW);expect(r.y+r.height).toBeLessThanOrEqual(worldH);
      }
    }
   }
  }
 });
 it('reuses the same overscan cell during small scroll increments and covers its full range',()=>{
  const v0=timelineViewport(1000,300,2*TILE_X,2*TILE_Y,2);
  const v1=timelineViewport(1000,300,3*TILE_X-1,3*TILE_Y-1,2);
  expect(v0).toEqual(v1);const r=timelineRaster(400_000,2000,v1);
  expect(r.x+r.width).toBeGreaterThanOrEqual(3*TILE_X-1+1000);
  expect(r.y+r.height).toBeGreaterThanOrEqual(3*TILE_Y-1+300);
  expect(timelineViewport(1000,300,3*TILE_X,3*TILE_Y,2)).not.toEqual(v1);
 });
 it('retains time/vertical track coordinates through viewport scroll, zoom and lower DPR',()=>{
  const zoom=240,clipStart=612.5,rowY=26+12*58,scrollLeft=146100,scrollTop=560,world={left:100-scrollLeft,top:650-scrollTop};
  const click=timelineWorldPoint(world.left+clipStart*zoom+24,world.top+rowY+10,world);
  expect(click.x/zoom).toBeCloseTo(612.6);expect(click.y).toBe(rowY+10);
  const a=timelineRaster(432000,1500,timelineViewport(1000,300,scrollLeft,scrollTop,2));
  const b=timelineRaster(432000,1500,timelineViewport(1000,300,scrollLeft,scrollTop,2),.25);
  expect([b.x,b.y,b.width,b.height]).toEqual([a.x,a.y,a.width,a.height]);
  expect(b.pixelWidth*b.pixelHeight).toBeLessThan(a.pixelWidth*a.pixelHeight);
  expect(intersectsTimelineRaster(a,clipStart*zoom,rowY,5*zoom,54)).toBe(true);
  expect(intersectsTimelineRaster(a,0,30,zoom,54)).toBe(false);
 });
 it('limits long video strip and waveform work to the visible tile without shifting sample source positions',()=>{
  const zoom=240,clipX=0,clipW=1800*zoom;
  const r=timelineRaster(clipW,2000,timelineViewport(1400,340,240000,400,2));
  const [start,end]=visibleTimelineSamples(r,clipX,clipW,2);
  expect(start).toBe(Math.floor(r.x/2));expect(end-start).toBeLessThan(1100);
  expect((start*2/zoom)*1.5+3).toBeCloseTo(3+(Math.floor(r.x/2)*2/zoom)*1.5);
  const [tileStart,tileEnd]=visibleTimelineSamples(r,clipX,clipW,46);
  expect(tileStart).toBe(Math.floor(r.x/46));expect(tileEnd-tileStart).toBeLessThan(50);
  expect(visibleTimelineSamples(r,r.x+r.width+10,100,2)).toEqual([0,0]);
 });
 it('shrunk project + stale scroll anchor cannot allocate offworld or unbounded raster',()=>{
  const r=timelineRaster(800,250,timelineViewport(1300,400,400_000,2000,2));
  expect([r.x,r.y,r.width,r.height]).toEqual([0,0,800,250]);
 });
 it('timeline component keeps logical interaction plane, actual clip/cursor anchors and bounded draw loop',()=>{
  const source=fs.readFileSync(path.join(process.cwd(),'src/renderer/components/TimelinePanel.tsx'),'utf8');
  expect(source).toContain('ref={worldRef} data-testid="timeline-logical-world"');
  expect(source).toContain('data-magic-anchor="timeline-canvas"');
  expect(source).toContain('data-clip-id={c.id}');
  expect(source).toContain('left: c.start * zoomPx');
  expect(source).toContain('timelineWorldPoint(ev.clientX,ev.clientY,world.getBoundingClientRect())');
  expect(source).toContain('timelineWorldPoint(e.clientX,e.clientY,worldRef.current.getBoundingClientRect())');
  expect(source).toContain('Math.floor((ti / count) * strip.length)');
  expect(source).toContain('const px=i*pxStep');
  expect(source).toContain('raster.pixelWidth,targetH=raster.pixelHeight');
  expect(source).not.toContain('Math.round(totalW * dpr)');
  expect(source).toContain('if(rasterFailureRef.current&&attemptedRetryRef.current===rasterRetry)return');
  expect(source).toContain('data-testid="timeline-raster-error"');
 });
});
