import { describe,it,expect } from 'vitest';
import { getOpenDesignMotionTheme, openDesignMotionThemes, resolveOpenDesignMotionTokens, openDesignMotionThemeCss, resolveOpenDesignMotionThemeFields, openDesignColorContrast, openDesignReadableForeground } from '../src/shared/openDesignMotionThemes';

function lum(hex:string):number {
  const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4));
  return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
}
function contrast(a:string,b:string):number {
  const values=[lum(a),lum(b)].sort((x,y)=>y-x);
  return (values[0]+.05)/(values[1]+.05);
}
describe('OpenDesign-inspired original motion themes',()=>{
  it('has fourteen unique, bilingual, constrained visual themes',()=>{
    expect(openDesignMotionThemes).toHaveLength(14);
    expect(new Set(openDesignMotionThemes.map(t=>t.id)).size).toBe(14);
    expect(openDesignMotionThemes.filter(t=>t.dark)).toHaveLength(7);
    for(const theme of openDesignMotionThemes) {
      expect(theme.titleZh).not.toBe(theme.titleEn);
      expect(theme.descriptionZh).toBeTruthy();
      expect(theme.rules.length).toBeGreaterThanOrEqual(3);
      expect(theme.tokens.radius).toBeGreaterThanOrEqual(0);
      expect(theme.tokens.spacing).toBeGreaterThan(0);
      for(const field of ['background','surface','text','muted','accent','accentSecondary','border'] as const) {
        expect(theme.tokens[field]).toMatch(/^#[0-9A-F]{6}$/);
      }
      expect(contrast(theme.tokens.text,theme.tokens.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.tokens.text,theme.tokens.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.tokens.muted,theme.tokens.background)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('defaults unknown ids and rejects CSS injection',()=>{
    expect(getOpenDesignMotionTheme('bad').id).toBe('neutral');
    expect(resolveOpenDesignMotionTokens('paper-editorial','#abcdef').accent).toBe('#ABCDEF');
    expect(resolveOpenDesignMotionTokens('paper-editorial','red;}</style><script>').accent)
      .toBe(getOpenDesignMotionTheme('paper-editorial').tokens.accent);
    expect(openDesignMotionThemeCss('telemetry','url(https://example.com)')).not.toContain('https');
    expect(openDesignMotionThemeCss('telemetry','#ffeedd')).toContain('--od-accent:#FFEEDD;');
  });
  it('returns detached editable copies and stable declarations',()=>{
    const resolved=resolveOpenDesignMotionTokens('studio-violet');
    resolved.text='#FFFFFF';
    expect(getOpenDesignMotionTheme('studio-violet').tokens.text).not.toBe('#FFFFFF');
    expect(openDesignMotionThemeCss('studio-violet')).toBe(openDesignMotionThemeCss('studio-violet'));
    expect(openDesignMotionThemeCss()).toContain('--od-heading-weight:700;');
  });

  it('adapts six semantic fields, not only accent or mode, and keeps foreground legibility',()=>{
    const a=resolveOpenDesignMotionThemeFields('white-editorial');
    const b=resolveOpenDesignMotionThemeFields('ice-interface');
    const c=resolveOpenDesignMotionThemeFields('film-stock');
    expect(Object.keys(a)).toEqual(['background','surface','text','muted','accentSecondary','border']);
    expect(Object.keys(a).filter(k=>a[k as keyof typeof a]!==b[k as keyof typeof b]).length).toBe(6);
    expect(Object.keys(a).filter(k=>a[k as keyof typeof a]!==c[k as keyof typeof c]).length).toBe(6);
    for(const t of openDesignMotionThemes){
      expect(openDesignColorContrast(t.tokens.text,t.tokens.surface)).toBeGreaterThanOrEqual(4.5);
      expect(openDesignColorContrast(t.tokens.muted,t.tokens.surface)).toBeGreaterThanOrEqual(4.5);
      expect(openDesignColorContrast(t.tokens.accent,t.tokens.background)).toBeGreaterThanOrEqual(4.5);
      const chosen=openDesignReadableForeground(t.tokens.accent);
      expect(openDesignColorContrast(t.tokens.accent,chosen)).toBeGreaterThanOrEqual(4.5);
    }
    expect(openDesignReadableForeground('#FFFFFF')).toBe('#000000');
    expect(openDesignReadableForeground('#000000')).toBe('#FFFFFF');
    expect(openDesignColorContrast('red;','bad')).toBe(0);
  });
});
