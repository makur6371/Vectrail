import { describe, expect, it } from 'vitest';
import { normalizeReferenceGrid, REFERENCE_GRIDS } from '../src/shared/referenceGrid';
import { renderReferenceGrid, referenceGridPng } from '../src/main/engine/referenceGrid';

describe('reference grids', () => {
  it('bounds untrusted settings and preserves explicit zero opacity', () => {
    const grid = normalizeReferenceGrid({ background: 'bad', spacing: Infinity, lineWidth: -4, opacity: 0, tilt: 99 });
    expect(grid).toMatchObject({ background: '#101821', spacing: 40, lineWidth: .25, opacity: 0, tilt: 45 });
  });

  it('keeps square spacing on a portrait canvas and applies both phase offsets', () => {
    const width = 108;
    const spec = normalizeReferenceGrid({ background: '#000000', line: '#ffffff', spacing: 80, lineWidth: 10, opacity: 1, offsetX: 15, offsetY: 35 });
    const pixels = renderReferenceGrid(width, 192, spec);
    const at = (x: number, y: number) => pixels[(y * width + x) * 4];
    expect(at(1, 6)).toBe(255);
    expect(at(9, 6)).toBe(255);
    expect(at(4, 3)).toBe(255);
    expect(at(4, 11)).toBe(255);
    expect(at(4, 6)).toBe(0);
  });

  it('derives three distinct time-varying grid compositions from the measured variants', () => {
    const [flat, floor, mirrored] = REFERENCE_GRIDS.map((item) => item.grid);
    const raster = (s: typeof flat, t = 0) => renderReferenceGrid(192, 108, s, t);
    expect(raster(flat, 0)).not.toEqual(raster(flat, .2));
    expect(raster(floor, 0)).not.toEqual(raster(floor, .2));
    expect(raster(mirrored, 0)).not.toEqual(raster(mirrored, .2));
    const peak = (buf: Uint8Array, y0: number, y1: number) => {
      let max = 0;
      for (let i = y0 * 192 * 4; i < y1 * 192 * 4; i += 4) max = Math.max(max, buf[i]);
      return max;
    };
    expect(peak(raster(flat), 0, 22)).toBeGreaterThan(30);
    expect(peak(raster(floor), 0, 22)).toBe(0);
    expect(peak(raster(floor), 85, 108)).toBeGreaterThan(30);
    expect(peak(raster(mirrored), 0, 22)).toBeGreaterThan(30);
    expect(peak(raster(mirrored), 43, 65)).toBe(0);
  });

  it('keeps the old versions and makes the revised perspective grid visible nearer the center',()=>{
    const [old,revised]=[REFERENCE_GRIDS[2].grid,REFERENCE_GRIDS[4].grid];
    const firstFromBottom=(s:typeof old)=>{
      const w=192,h=108;
      const pixels=renderReferenceGrid(w,h,s,.3);
      for(let y=h/2;y<h;y++)for(let x=0;x<w;x++) if(pixels[(y*w+x)*4]>=30)return y;
      return h;
    };
    expect(old.featherProfile).toBe('original');
    expect(revised.featherProfile).toBe('revised');
    expect(firstFromBottom(revised)).toBeLessThan(firstFromBottom(old)-4);
  });

  it('uses the same generator to produce a PNG with requested dimensions', () => {
    const out = referenceGridPng(100, 200, normalizeReferenceGrid({}));
    expect(out.readUInt32BE(16)).toBe(100);
    expect(out.readUInt32BE(20)).toBe(200);
    expect(out[25]).toBe(6);
  });
});

