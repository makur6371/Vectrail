import { REFERENCE_GRIDS } from '../../shared/referenceGrid';
import { RESOURCE_SOUNDS, RESOURCE_TRANSITIONS } from '../../shared/referenceTools';
import { ZHOU_BACKDROPS } from '../../shared/referenceZhou';

export const resourceCategories = [
  ['sound', '音效', 'Sounds'],
  ['background', '背景', 'Backgrounds'],
  ['caption', '字幕', 'Captions'],
  ['transition', '转场', 'Transitions'],
  ['pip', '画中画', 'Picture-in-picture'],
  ['motion', '关键帧与特效', 'Motion & effects'],
  ['graphic', '图文组件', 'Graphic elements'],
] as const;
export type ResourceCategory = typeof resourceCategories[number][0];
export type ResourcePreset = { id: string; category: ResourceCategory; titleZh: string; titleEn: string; tags?: string };

function group(category: ResourceCategory, entries: readonly (readonly [string, string, string, string?])[]): ResourcePreset[] {
  return entries.map(([id, titleZh, titleEn, tags]) => ({ id, category, titleZh, titleEn, tags }));
}

const soundNames = [['掠过','Whoosh'],['回闪','Flashback'],['提示','Ding'],['弹出','Pop'],['点击','Click'],['打字','Typing'],['重击','Impact'],['电波','Radio']] as const;
const transitionNames = [['溶解','Dissolve'],['过黑场','Dip to black'],['擦除','Wipe'],['左推','Slide left'],['上推','Slide up'],['推进','Zoom in'],['甩镜','Whip pan'],['闪白','White flash'],['圆形揭幕','Circle iris'],['拉远','Zoom out']] as const;

export const resourcePresets = [
  ...group('sound', RESOURCE_SOUNDS.map((id, i) => [id, ...soundNames[i], '音效 sfx'])),
  ...group('background', [
    ...REFERENCE_GRIDS.filter(g => g.id.endsWith('revised') || g.grid.geometry === 'flat').map((g): [string, string, string, string] => [
      g.id, g.grid.geometry === 'flat' ? '平面滚动网格' : g.grid.geometry === 'floor' ? '单透视网格' : '双透视网格', g.label, '点点学剪辑 方格 三维 grid scrolling',
    ]),
    ...ZHOU_BACKDROPS.map((p): [string, string, string, string] => [p.id, p.zh, p.en, '周惊蛰 教程 口播']),
    ['solid', '纯色底板', 'Solid color', '讲题 黑板 纯色'],
  ]),
  ...group('caption', [
    ['classic','经典白字','Classic white','口播 教程'],
    ['viralPill','口播胶囊','Speech pill','口播 黑底'],
    ['varietyYellow','综艺黄字','Variety yellow'],
    ['neonGlow','霓虹发光','Neon glow'],
    ['editorialMix','编辑风混排','Editorial mix'],
    ['layeredSerif','衬线层叠','Layered serif'],
    ['keyword','词级重点字','Timed keyword outline','Super豆 描边'],
  ]),
  ...group('transition', RESOURCE_TRANSITIONS.map((id, i) => [id, ...transitionNames[i], '切点 转场'])),
  ...group('pip', [
    ['circle','人物圆窗','Circle inset','奶盐 圆形'],
    ['rect','矩形录屏窗','Rectangle inset','教程 屏幕'],
    ['comparison','双画面对比','Before / after','Super豆 口播'],
  ]),
  ...group('motion', [
    ['fade_up','淡入上浮','Fade and rise','关键帧'],
    ['fade_in','原位淡入','Fade in place','关键帧'],
    ['slide_in','侧滑淡入','Slide and fade','关键帧'],
    ['pointer','定位环与指标','Pointer & metric','阿杜 追踪 图表'],
    ['recording_focus','录屏聚焦','Recording focus','周惊蛰 教程 放大'],
  ]),
  ...group('graphic', [
    ['data_explainer','数据讲解 · 双柱动效','Data explainer · Rising bars','数据 双柱 指标 对比 讲解 高亮'],
    ['jack_split_bars','双色分段数据对比','Jack split data bars','Jack 双柱 数据 对比'],
    ['jack_flow','三步流程＋圆窗','Jack three-step flow','Jack 流程 三卡 画中画'],
    ['pika_browser_gallery','暖纸 · 滚动浏览器教程','Pika tutorial gallery','Pika 镜头 光照 三列卡片 滚动'],
    ['paragraph','段落动效卡','Paragraph card','Super豆 章节'],
    ['chapter','章节索引','Chapter index','周惊蛰 教程 进度'],
    ['version','立体版本号','3D version','阿杜 3D字幕'],
    ['price','立体价格','3D price','阿杜 3D字幕'],
    ['short','立体短标题','3D headline','阿杜 3D字幕'],
  ]),
];

export function searchResourcePresets(category: ResourceCategory, query: string): ResourcePreset[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return resourcePresets.filter(item => item.category === category && words.every(word =>
    [item.titleZh, item.titleEn, item.tags ?? '', item.id].join(' ').toLowerCase().includes(word)));
}