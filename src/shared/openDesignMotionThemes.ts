/**
 * Original Vectrail palettes informed by semantic design-system organization in OpenDesign.
 * No upstream brand tokens, fonts, logos, or assets are bundled.
 */
export interface OpenDesignMotionTokens {
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  accentSecondary: string;
  border: string;
  fontFamily: string;
  titleFontFamily: string;
  monoFontFamily: string;
  radius: number;
  spacing: number;
  headingWeight: number;
  ease: string;
}
export interface OpenDesignMotionTheme {
  id: string;
  titleZh: string;
  titleEn: string;
  descriptionZh: string;
  descriptionEn: string;
  dark: boolean;
  tokens: OpenDesignMotionTokens;
  rules: readonly string[];
}
const SANS = '"Microsoft YaHei UI","Segoe UI","Arial",sans-serif';
const SERIF = '"SimSun","Georgia","Times New Roman",serif';
const MONO = '"Consolas","Cascadia Mono",monospace';
const EASE = 'cubic-bezier(.22,.8,.24,1)';
type Palette = readonly [string,string,string,string,string,string,string];
function theme(id: string, titleZh: string, titleEn: string, descriptionZh: string, descriptionEn: string,
  dark: boolean, colors: Palette, radius: number, spacing: number, headingWeight: number,
  rules: readonly string[], titleFontFamily = SANS): OpenDesignMotionTheme {
  const [background,surface,text,muted,accent,accentSecondary,border] = colors;
  return Object.freeze({id,titleZh,titleEn,descriptionZh,descriptionEn,dark,
    tokens:Object.freeze({background,surface,text,muted,accent,accentSecondary,border,
      fontFamily:SANS,titleFontFamily,monoFontFamily:MONO,radius,spacing,headingWeight,ease:EASE}),
    rules:Object.freeze([...rules])});
}
export const openDesignMotionThemes: readonly OpenDesignMotionTheme[] = Object.freeze([
  theme('neutral','克制中性','Quiet neutral','清晰中性底色，适合通用讲解','Balanced contrast for practical explainers',false,
    ['#F3F5F6','#FFFFFF','#18212C','#4C5968','#225CB5','#156A58','#CBD4DE'],14,24,700,
    ['Keep one visual focal point','Use generous negative space','Prefer single-direction reveal']),
  theme('paper-editorial','纸感编辑','Paper editorial','暖纸与墨色，大标题适合长文解读','Warm paper and ink with serif editorial titles',false,
    ['#F5EFE3','#FFFBF3','#24231F','#60594C','#9A3B28','#255B47','#D6C9B5'],5,26,700,
    ['Set wide text margins','Use one warm accent','Reveal headline before supporting annotations'],SERIF),
  theme('signal-grid','信号网格','Signal grid','几何网格、粗标题、鲜明标注','Geometric grid and high-contrast annotation',false,
    ['#F6F4EA','#FFFFFF','#161D28','#49566A','#194AB0','#8D3023','#BDC9DA'],3,20,800,
    ['Align labels to a consistent grid','Use bold numeric hierarchies','Avoid decorative noise']),
  theme('telemetry','深海遥测','Deep telemetry','深蓝、青蓝与琥珀，适合模型/技术讲解','Dark data console for technology explainers',true,
    ['#0D192A','#16263A','#EDF3FB','#9FB2C8','#49D4E8','#F2BA62','#344C63'],12,18,700,
    ['Use mono only for numbers or code','Animate traces deterministically','Annotate measurements and units']),
  theme('modular-mint','薄荷模块','Mint modular','友好的卡片布局和薄荷强调','Friendly modular panels for task breakdowns',false,
    ['#EAF3EF','#FFFFFF','#172F2A','#466057','#126D53','#A24435','#B8D5CB'],26,22,700,
    ['Use at most three cards per portrait row','Pair icons with text','Avoid tiny nested cards']),
  theme('studio-violet','雾紫工作室','Violet studio','低饱和雾紫和玻璃层次，产品演示','Soft violet studio for product demos',true,
    ['#1D192A','#2D2841','#F4F0FF','#BEB3D5','#C5ACFF','#7ADECF','#49415F'],24,28,650,
    ['Use translucent accents sparingly','Keep solid high-contrast labels','No flashing or moving glass behind text']),
  theme('night-cinema','深夜电影','Night cinema','暗背景和暖色标题，节制电影质感','Dark cinema title cards with warm focal accents',true,
    ['#171A20','#252932','#F5EFE4','#B3B8C1','#F0BD73','#82BCBA','#414754'],6,30,650,
    ['Keep motion slow enough for reading','No hard flashes','Separate foreground text from footage'],SERIF),
  theme('high-energy','活力海报','Energy poster','粗体、亮色点缀，适合短视频钩子','Punchy titles and controlled pop colors for hooks',false,
    ['#FFF4DA','#FFFDF6','#20202A','#595761','#98234A','#214D94','#DCCBA9'],10,16,800,
    ['Limit the palette to two accents','Do not rely on color alone','Hold final hook legibly']),
  theme('white-editorial','白页刊物','White editorial','明亮新闻编辑部，红蓝小标题与分栏叙事','Luminous editorial columns and restrained red-blue annotations',false,
    ['#FDFCF9','#F2F4F6','#17212C','#4E5B66','#AA3039','#234F9A','#CFD7DD'],2,34,750,
    ['Use a single large headline above two short columns','Use rules for hierarchy, not decoration','Keep numeric evidence separate from opinion'],SERIF),
  theme('film-stock','暖色胶片','Warm film stock','暖棕色暗房、怀旧橙和青绿，适合人物故事','Warm charcoal, film amber and cool green for stories',true,
    ['#2C231E','#382C25','#FFF3DE','#D1BEA7','#FFB86F','#9BD4C4','#6D5745'],8,32,650,
    ['Limit grain to background textures','Hold foreground captions for reading','Use a slow push rather than arbitrary shake'],SERIF),
  theme('ice-interface','冰白科技','Ice interface','冰白底、冷青蓝，极简专业功能演示','Ice-white surfaces and cool blue for restrained interface demos',false,
    ['#ECF5FA','#FFFFFF','#102D43','#455D73','#005E97','#156650','#B8CDD9'],20,36,600,
    ['Give the feature a single dominant panel','Use thin outlines and sparing gradients','Anchor pointer motion to a relevant element']),
  theme('acid-stage','电光舞台','Acid stage','深石墨与酸青、蓝紫，高冲击但保持可读','Graphite, acid lime and periwinkle for energetic posters',true,
    ['#171C1B','#25302C','#F5FBEA','#B4C8BD','#CEEF59','#A8B9FF','#56665E'],4,18,800,
    ['One large statement dominates the scene','Use shape wipes instead of strobing','Contrast first, saturation second']),
  theme('editorial-spectrum','霓彩海报','Spectrum poster','蓝青橙红颗粒渐变，适合章节切换','Blue, cyan and coral color field for section cards',true,
    ['#172040','#32243E','#FFF7EC','#E5E9FC','#FF8A5F','#00B6D1','#D2B5E2'],5,16,850,
    ['Large contrast headline','Keep texture subtle','Avoid hard flashes']),
  theme('editorial-ember','橙黑仪表','Ember console','深棕黑背景与橙色指标，适合技术讲解','Warm charcoal and vivid amber metrics',true,
    ['#1A100C','#34271F','#FAE9D9','#BCA79B','#FF7038','#F2C16C','#5E4231'],9,20,800,
    ['Use one accent for conclusions','Use cards to contextualize evidence','Data labels remain legible'])

]);
export function getOpenDesignMotionTheme(id?: string): OpenDesignMotionTheme {
  return openDesignMotionThemes.find(item => item.id === id) ?? openDesignMotionThemes[0];
}
export function resolveOpenDesignMotionTokens(id?: string, accentOverride?: string): OpenDesignMotionTokens {
  const base = getOpenDesignMotionTheme(id).tokens;
  // Only allow six-digit hex colors, never arbitrary CSS or HTML from the caller.
  return {...base, accent: typeof accentOverride === 'string' && /^#[0-9a-fA-F]{6}$/.test(accentOverride)
    ? accentOverride.toUpperCase() : base.accent};
}
/** Safe declarations (not a stylesheet wrapper). Include in a scene's :root or style attribute. */
export function openDesignMotionThemeCss(id?: string, accentOverride?: string): string {
  const t = resolveOpenDesignMotionTokens(id, accentOverride);
  return [
    ['background',t.background],['surface',t.surface],['text',t.text],['muted',t.muted],
    ['accent',t.accent],['accent-secondary',t.accentSecondary],['border',t.border],
    ['font-family',t.fontFamily],['title-font-family',t.titleFontFamily],['mono-font-family',t.monoFontFamily],
    ['radius',t.radius+'px'],['spacing',t.spacing+'px'],['heading-weight',String(t.headingWeight)],['ease',t.ease],
  ].map(([key,value])=>'--od-'+key+':'+value+';').join('');
}

/** Shared optional scene palette fields supported by product and education templates. */
export type OpenDesignMotionThemeFields = Pick<OpenDesignMotionTokens,
  'background' | 'surface' | 'text' | 'muted' | 'accentSecondary' | 'border'>;

/** Adapter for scene options: consumes exactly the six semantic palette fields. */
export function resolveOpenDesignMotionThemeFields(id?: string): OpenDesignMotionThemeFields {
  const { background, surface, text, muted, accentSecondary, border } = resolveOpenDesignMotionTokens(id);
  return {background,surface,text,muted,accentSecondary,border};
}

/** Relative luminance contrast ratio for six-digit hex palette values. */
export function openDesignColorContrast(a: string, b: string): number {
  if(!/^#[0-9a-f]{6}$/i.test(a)||!/^#[0-9a-f]{6}$/i.test(b)) return 0;
  const luminance = (h:string) => {
    const [r,g,b] = [1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255)
      .map(x=>x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4));
    return r*.2126+g*.7152+b*.0722;
  };
  const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);
  return (hi+.05)/(lo+.05);
}
/**
 * Pick a readable text color for a user-customizable solid accent badge.
 * This does not guarantee contrast over photographs, translucent gradients or video.
 */
export function openDesignReadableForeground(solid: string): '#000000' | '#FFFFFF' {
  if(!/^#[0-9a-f]{6}$/i.test(solid)) return '#000000';
  return openDesignColorContrast(solid,'#000000') >= openDesignColorContrast(solid,'#FFFFFF')
    ? '#000000' : '#FFFFFF';
}
