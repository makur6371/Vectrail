import type { VisualIntentId } from './visualIntentCatalog';

/**
 * Original, composable directorial decision lenses, not fixed video genres or
 * automatic effects. Plan with a lens per semantic beat, not every word.
 */
export const VIDEO_DIRECTOR_METHOD_SOURCES = {
  'azhe-caption-sfx': {url:'https://www.douyin.com/video/7716863158983363850',learningZh:'观察字幕滚动、震动、向下显露和冰雪轻飘；独立实现透明动效，音效采用内置原创合成，不复制来源视频的音轨。'},
  'lujie-layout': {url:'https://www.douyin.com/video/7702376586418359603',learningZh:'七种口播排版：包围式、上中下、叠加空间、三段式、上下、空间、主题突出。原创实现真实素材、人物与文字独立布局，不引入参考原片素材。'},
  'yueyunchuan-opening': {url:'https://www.douyin.com/video/7698731900617335528',learningZh:'六种开场画面：暗场/人物蒙版，真人抠像/背景蒙版，聚光灯/抠像，大小字/人物窗，瞬闪/人物聚焦，电视纹理/文字预设。独立实现透明动效，未引入原片素材。'},
  'baicai-talk': {url:'https://www.douyin.com/video/7696707828446186794',learningZh:'诉求、痛点、补镜、真实资料、观点、数据、情绪分别选择不同视觉手法；原作者素材未引入。'},
  'fire-red': {url:'https://github.com/FireRedTeam/FireRed-OpenStoryline/blob/main/.storyline/skills/default_editing_workflow_skill/SKILL.md',learningZh:'素材理解、筛选、分组、元素规划与时间线分层。'},
  'find-broll': {url:'https://github.com/gitethanwoo/video-editing',learningZh:'词义选材、来源可追溯、确定性渲染与验证。'},
  'herk': {url:'https://github.com/nateherkai/herk-edit-kit/blob/main/docs/EDITING-PLAYBOOK.md',learningZh:'真人口播叙事优先，真实证据，自然停顿与审片反馈积累。'},
  'director': {url:'https://github.com/s1dashu/director/blob/main/SKILL.md',learningZh:'区分作品目标、视觉方法、实现工具，按叙事需求选择。'},
  'adu-motion': {url:'https://github.com/adunext/adu-motion-video/blob/main/README.md',learningZh:'将自己的口播、素材与可替换代码动画模板绑定，在可编辑工程中预览、修改并导出。'},
  'adu-vlog': {url:'https://github.com/adunext/adu-vlog-skill',learningZh:'先听真实对白、保持故事线、对不明事件询问而非编造。'},
  'adu-reuse': {url:'https://github.com/adunext/video-to-motion',learningZh:'从已完成的视频量化节奏和结构，确认后提炼蓝图，再以新素材复用；不能把尚未验证的效果当成果。'},
  'director-skill': {url:'https://github.com/wuwangzhang1216/DirectorSKILL',learningZh:'镜头语言、空间连续、调度和接力；未复用实际电影或第三方素材。'}
} as const;

export type DirectorMethodSourceKey = keyof typeof VIDEO_DIRECTOR_METHOD_SOURCES;
export interface DirectorMethodResource { id: string; reason: string }
export interface VideoDirectorMethod {
  id: string;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  intents: readonly VisualIntentId[];
  useWhen: readonly string[];
  avoidWhen: readonly string[];
  decision: string;
  alternatives: readonly string[];
  assetOrder: readonly string[];
  timing: string;
  resourceCandidates: readonly DirectorMethodResource[];
  qa: readonly string[];
  example: { line: string; plan: string };
  sourceKeys: readonly DirectorMethodSourceKey[];
}

export const VIDEO_DIRECTOR_METHODS = [
{
 id:'evidence-first',titleZh:'实证优先',titleEn:'Evidence first',
 summaryZh:'相信的依据比包装更重要；先让观众亲眼看见，再得出判断。',
 intents:['evidence','comparison','process'],
 useWhen:['产品演示、实际测试、事实核查、竞品差异、批评性观点需要证明'],
 avoidWhen:['本质是主观感受、寓言、未经证实的猜测；示意图不能作为证据'],
 decision:'从内容提取需要证明的主张，逐条配真实片段。只保留能读到结论的部分；无证据时标记待补拍或调整措辞。',
 alternatives:['A 真人提出观点→原始录屏→结果回看。','B 同条件的前后对照，适合确有双素材时。','C 无真实片：保留真人及限定性字幕，不伪造演示。'],
 assetOrder:['用户真实录屏/实拍','允许使用的真实来源并记录出处','自制说明图（明确标示示意）','AI 补镜仅作说明'],
 timing:'完整语义句提出主张后切证据；截图一般先设2–5秒，按可读性调整；结果回来时保留表情；对照关键动作保持同步。',
 resourceCandidates:[{id:'recording_focus',reason:'聚焦已有素材的实际按钮或结果，需要真实素材ID'},{id:'comparison',reason:'真实双素材；无任一不能作为证据'},{id:'pointer',reason:'只用观察到的位置、真实指标'},{id:'rect',reason:'保留真人配实际记录，需要已有媒体'},{id:'proof_board',reason:'实际原片、精剪结果及时间线录屏外层对照；两段素材需同步，缺失仅示意'}],
 qa:['每一业务主张有素材、时间、来源对应','关键字在实帧可读，与语音同步','比较条件对齐；生成图与占位不冒充实测'],
 example:{line:'你看，这行字挡手了。只改这三秒。',plan:'先给原始预览指出手的位置；再切同一时间的修改后画面；最后显示未变邻接段。两份记录不存在时，仅做操作计划，不宣称已修。'},
 sourceKeys:['fire-red','find-broll','herk']
},
{
 id:'editorial-metaphor',titleZh:'视觉隐喻与抽象具象化',titleEn:'Editorial metaphor',
 summaryZh:'不可直接拍摄的概念转化为能直觉理解的对象、动作和关系。',
 intents:['opinion','causality','process'],
 useWhen:['抽象技术、系统架构、心理变化、复杂因果、非现场过程'],
 avoidWhen:['比喻会造成事实错误；需要直接实测；一个概念轮番使用不相关隐喻'],
 decision:'找核心关系（散→合、堵→通、因→果），选择一个视觉动词，而非简单搜索名词；建立映射并保持视觉母题。',
 alternatives:['A 用真实对象做隐喻，如便签收进文件夹。','B 使用标注为示意的自制关系动画。','C 真人加单一重点字，不强行加粒子。'],
 assetOrder:['真实物件/项目截图','已有可编辑图文动效','独立代码动画','必要时准备AI补镜'],
 timing:'先给识别对象的时间，再让动作完成；2–5秒为单镜候选；揭示与重音对齐，不每一个词做动画。',
 resourceCandidates:[{id:'od_editorial_folder_index',reason:'展示提供的实际阶段名，不扫描目录'},{id:'od_edu_causal',reason:'解释因果，填真实文字'},{id:'od_edu_build',reason:'逐步构造，最多四步'},{id:'jack_flow',reason:'三步流程，第三项为文字参数'},{id:'od_adu_card_assembly',reason:'把用户提供的分散卡片归并为一体，标注示意'},{id:'od_vibe_relation_topology',reason:'用确认过的有向关系解释抽象依赖'},{id:'od_adu_semantic_portal',reason:'一镜中前后概念演进，不是实际两素材转场'}],
 qa:['无声音也能大致理解动作与关系','仅一个视觉焦点；比喻不造成事实误解','转场不能遮盖待读文字'],
 example:{line:'模板、录屏、实拍，还有 AI 素材，散在各个文件夹。',plan:'四类卡片分别出现，说散的时候显示分离目录；下句整合时按实际分类收拢进一工程；无真实目录则标示示意。'},
 sourceKeys:['director','director-skill','fire-red']
},
{
 id:'continuity-geometry',titleZh:'空间连续与动作接力',titleEn:'Continuity and geometry',
 summaryZh:'切镜服务于观众对空间、动作、状态变化的理解。',
 intents:['process','roles','evidence'],
 useWhen:['手部操作、桌面教程、人物行动、跨镜头移动、逐步演示'],
 avoidWhen:['空间关系不是核心的抽象解说；强制所有镜头相同造成单调'],
 decision:'确定主体、屏幕方向、动作起止及切前切后状态；先建立空间，再匹配动作或视线，必要时以中性广角重新建立关系。',
 alternatives:['A 同一真实机位连续录制，仅去掉冗余。','B 广角建立关系→近景手/操作→回到结果；保持状态连续。','C 无连续素材时用中性示意图，明确从示意返回现场。'],
 assetOrder:['同一真实连续视频','多角度同一动作的实际记录','授权参考图与补拍','经批准并确认首尾帧能力的静音AI空间补镜'],
 timing:'动作前先给定位；动作中匹配切，不用闪白掩盖跳断。后镜保留观众辨认结果的时间；需要时预览首尾帧。',
 resourceCandidates:[{id:'recording_focus',reason:'真实录屏内集中注意力，不凭空生成机位'},{id:'rect',reason:'保留真实操作与现场画面'},{id:'fade_in',reason:'仅无既有关键帧目标片段入口时可选'},{id:'dissolve',reason:'表现时间流逝时，可用相邻同轨片段溶解'}],
 qa:['方向、位置、动作、手部与对象状态无无解释跳变','切点前后抽帧，没有重复动作或失真','镜头顺序不改变事实；视线及因果关系清楚'],
 example:{line:'我把视频给 AI，让它一层层拆。',plan:'先是真人上传，再切同次真实录屏中素材出现，接分析结果；不把不同任务拼接冒充一次操作。'},
 sourceKeys:['director-skill','director','fire-red']
},
{
 id:'rhythmic-montage',titleZh:'节奏蒙太奇与密集信息',titleEn:'Rhythmic montage',
 summaryZh:'有目的地用短镜与疏密反差建立钩子，不盲目快切。',
 intents:['opinion','humor','process'],
 useWhen:['开头钩子、并列名词、作品示例、同类功能集中展示'],
 avoidWhen:['复杂图表尚未读清；情绪正在发酵；第一次见到对象；连续叙事证据'],
 decision:'按词义、重音、动作和语义边界标节点；同一层级内容统一构图快速轮换，跨层级时降速。',
 alternatives:['A 同尺寸同位置模板快切，表现多样选择。','B 真实剪辑实例逐个硬切，表现差异。','C 一个分组版面逐步展开，留够阅读时间。'],
 assetOrder:['真实片段选择与排序','同类原生预设及已有画面','原创短动效','原始或授权音频、静音；不默认添加第三方音乐'],
 timing:'短展示可从0.8–1.8秒每镜探索，复杂界面需2–4秒或更久；以实际声音重音或动作落切，不套固定BPM。',
 resourceCandidates:[{id:'od_editorial_triptych',reason:'开场并列构图，不声称自动生成多份真实素材'},{id:'od_edu_kinetic',reason:'依次短概念文字'},{id:'od_caption_flip_stagger',reason:'短词逐字进入后停留，透明叠在真实素材上'},{id:'od_caption_layered_hit',reason:'反差结论一次强调，正文字幕保持普通样式'},{id:'od_editorial_cover_wall',reason:'同类视觉例证组合'},{id:'short',reason:'仅一个可迅速读清的短词'},{id:'od_vibe_fisheye_keywords',reason:'反问或关键词单次高亮；留足阅读时间'}],
 qa:['每镜有新信息、对比或节奏任务','关键字幕界面读得完、不截断句子','至少一次快慢落差；高潮不被无意义特效淹没'],
 example:{line:'字幕、转场、画中画、背景、动效。',plan:'每术语对应一份真实或独立示例，保持画框与标签一致，五个短镜后回真人停一拍，让结论有落点。'},
 sourceKeys:['herk','fire-red','director']
},
{
 id:'observational',titleZh:'观察式留白与真人可信度',titleEn:'Observational restraint',
 summaryZh:'未经装饰的行为和表情往往比动画更能表达经验与真实感。',
 intents:['opinion','evidence'],
 useWhen:['真人经验、人物自述、反思、难以代替的肢体语言、实际困境'],
 avoidWhen:['复杂语义不能靠口播理解；长静音没有意义；关键证据不可见'],
 decision:'先找自然气口、表情、停顿、视线与手势；判断沉默的价值，只删冗余。允许不使用任何花字或补镜。',
 alternatives:['A 保留同一真人镜头，让语速表情传达。','B 插真实细节近景，再回说话者。','C 普通字幕和一个重点词，避免叠加动画。'],
 assetOrder:['原始口播与同期声','真实环境细节','基础字幕及克制图形','不默认人工配音或虚拟替身'],
 timing:'以完整短句作镜头单位；自然停顿按语义保留；允许2–6秒不切，先看实际录音和画面再粗剪。',
 resourceCandidates:[{id:'classic',reason:'项目级朴素字幕，勿每句重复设样式'},{id:'keyword',reason:'已有逐词字幕时仅强调少量关键词'},{id:'recording_focus',reason:'必要时切到真实操作后回真人'},{id:'paragraph',reason:'复杂句确需整理时给短说明，不铺满全片'}],
 qa:['表情、手势、语义停顿完整，嘴与手不被挡住','无音节误切，听起来不是机器朗读','画面变化有明确理由，无频率强制切换'],
 example:{line:'你别说，同一段画面，这下还真好看多了。',plan:'真人自然说完并保留笑意或停顿；再用真实前后对比，避免这里盖夸张的表情动效。'},
 sourceKeys:['herk','director','find-broll']
},
{
 id:'contrast-and-release',titleZh:'情绪反差与转折释放',titleEn:'Emotional contrast',
 summaryZh:'用预期、落差、再解释，让观众真正感到问题被解决。',
 intents:['opinion','humor','comparison','causality'],
 useWhen:['误解→发现、挫折→突破、幽默反转、真实前后变化'],
 avoidWhen:['庄重事实报道；没有真实转折；嘲弄他人或夸张事故博眼球'],
 decision:'找预期落空的确切句子及真实解决点。建立动机，在落差处降低或突然改变视觉密度；以结果回收开头。',
 alternatives:['A 承认误解后保留真人表达问题；真实演示解答。','B 同一视觉母题先失败后成功。','C 适度大字反问后安静半拍，不抢观众反应。'],
 assetOrder:['真人反应及真实过程','有来源的对照素材','少量原创视觉强调','授权同期声、原创音效或静音'],
 timing:'转折前不要抢跑，保留反问的小停顿；解决可适度加速，结果至少读懂一次，高潮后允许短暂落静。',
 resourceCandidates:[{id:'comparison',reason:'真实双素材验证差异'},{id:'od_editorial_torn_reveal',reason:'解决画面揭示，可选单图，不能替代原始证据'},{id:'od_edu_kinetic',reason:'强调问题词或解决词'},{id:'impact',reason:'可选合成单次音效，不盖口播'}],
 qa:['观众理解反差来因及转折逻辑','没有把主观判断夸张成事实','音效和动效不压过语言，结尾回答开头问题'],
 example:{line:'光标满屏飞，我也信了。……我就想挪一下这行字。',plan:'建立耀眼表象，以真人停顿表达怀疑；后半段用真实局部编辑前后及未变片段回答能否实用，不再演示花哨光标。'},
 sourceKeys:['director','director-skill','herk']
},
{
 id:'process-reveal',titleZh:'过程可见与递进教学',titleEn:'Progressive demonstration',
 summaryZh:'只在观众需要时揭开下一步，展示变化的因果和可操作性。',
 intents:['process','causality','evidence'],
 useWhen:['教程、工程流程、软件功能演示、学习型内容'],
 avoidWhen:['实际过程未验证却想伪装成功；观众只需看最终情绪或美学'],
 decision:'从输出回推必要步骤，先说结果，再展示可验证中途状态。每个节点有输入、操作、输出，避免堆点击。',
 alternatives:['A 实际录屏，缩放关键区域与阶段标记。','B 动画流程图解释不可见接口/结构，注明示意。','C 真人给一个问题，只展示关键步骤和结果。'],
 assetOrder:['实际软件操作及项目快照','已有结构图/数据','原生流程组件（示意）','必要时原创代码动画或授权AI图像'],
 timing:'每阶段2–5秒起，按复杂度与可读性调整；先说任务动词，再随即发生动作，结果停至理解；快切不能藏错误。',
 resourceCandidates:[{id:'od_edu_build',reason:'逐段构造，最多四个实际步骤名'},{id:'od_edu_route',reason:'最多五个节点路径示意'},{id:'od_editorial_review_pins',reason:'填入实际时序标注，不冒充真正审片系统'},{id:'recording_focus',reason:'真实步骤操作区域放大'},{id:'od_vibe_chapter_ruler',reason:'章节导航，不冒充项目进度'},{id:'od_vibe_cascade_steps',reason:'用户提供步骤的结构示意'},{id:'od_vibe_prompt_composer',reason:'演示输入意图，不是真实调用记录'}],
 qa:['每步有明确输入、操作、真实或标注示意的输出','模拟界面不被宣称为真实截图','步骤因果及同步状态正确，结果能读懂'],
 example:{line:'AI 负责剪，我负责看。',plan:'实际MCP请求及候选资源→时间线落位与实际预览→真人给出局部修改；没有真实结果的步骤标待执行。'},
 sourceKeys:['fire-red','director','find-broll']
},
{
 id:'role-and-space',titleZh:'角色分工与画面调度',titleEn:'Role-oriented staging',
 summaryZh:'角色价值、责任与动作关系用稳定位置、色彩及视线表达。',
 intents:['roles','causality','comparison'],
 useWhen:['人和AI协作、多个主体职责、两种方案、对照解释'],
 avoidWhen:['把同一主体不同时段硬分成不同角色；角色过多遮盖主视线'],
 decision:'先分清主体目标、动作和结果；保持空间及标签身份，用焦点移动表达谁正在做决定；可共享同一真实结果。 ',
 alternatives:['A 真人与真实录屏分屏，位置服从意图。','B 多角色卡片按职责依次展开。','C 顺序切镜，统一文字与颜色身份。'],
 assetOrder:['真实人物和实际动作','真实UI、日志、示例','原生折页/标签或关系图','必要时明确虚构的生成素材'],
 timing:'主体介绍后留识别时间；随后随实际发言或动作切换焦点。不同时让所有面板争夺视线。',
 resourceCandidates:[{id:'od_editorial_accordion',reason:'三组文字依次强调，非三路真实视频'},{id:'od_edu_semantic_stripes',reason:'颜色稳定对应角色与说明，明确提供文本'},{id:'circle',reason:'真实人物圆窗，需要已有图/视频'},{id:'rect',reason:'真实屏幕辅助，需要已有媒体'}],
 qa:['颜色、方位、角色名不无理由变换','画面说明谁做什么，无假界面','9:16分屏可读，不遮嘴手或关键内容'],
 example:{line:'你用代码控时间线，我盯着实时预览。',plan:'AI和人分别稳定区域，一侧真实录屏展示工具操作，一侧真人作视觉判断，无需机器人形象。'},
 sourceKeys:['director-skill','director','herk']
},
{
 id:'open-loop-payoff',titleZh:'悬念回收与首尾呼应',titleEn:'Open loop and payoff',
 summaryZh:'给观众一个具体待解决问题，结尾用可验证结果回应。',
 intents:['opinion','process','evidence'],
 useWhen:['钩子知识视频、产品故事、实战挑战、揭示结果'],
 avoidWhen:['答案必须开场说明的操作指引；关键安全信息；无可信结论'],
 decision:'从抽象卖点转化出一条具体问题，开头展示冲突或部分结果；中段素材均服务主线，结尾兑现，不隐藏重要事实。',
 alternatives:['A 先闪出问题和结果，再解释过程。','B 提真实问题，按证据逐段解除悬念。','C 开头直接结论，中段讲为什么，适合教学。'],
 assetOrder:['同一真实操作前后','与主线有关的现实录屏与现场','重复出现的简洁视觉母题','必要时标示图文示意'],
 timing:'约1–3秒建立问题，再快速背景；中段每次推进都增加价值，结尾给真实结果阅读时间，不强套三秒公式。',
 resourceCandidates:[{id:'od_edu_story_chapters',reason:'问题|转折|结论三段结构示意'},{id:'od_editorial_type_frame',reason:'单焦点疑问标题'},{id:'comparison',reason:'同条件真实解决前后，无素材改口播'},{id:'chapter',reason:'长内容确需导航，标签至少两项'}],
 qa:['开头提出的具体问题在结尾被回答','没有伪造惊人结果吸引点击；CTA不取代结果','素材能对应主线、真实问题及观众需求'],
 example:{line:'为什么 AI 就剪不出来？',plan:'前段真实操作不足，中段给可复用资源与工作台思路，结尾实际局部编辑回收问题；没证据就限定表达。'},
 sourceKeys:['herk','director','fire-red']
},
{
 id:'graphic-information',titleZh:'图形信息与可读性设计',titleEn:'Graphic information design',
 summaryZh:'数字、层级、变量与对比转换为结构化视图，减少认知负担。',
 intents:['comparison','causality','process','evidence'],
 useWhen:['费用或性能对比、架构图、分类、统计、概念关系'],
 avoidWhen:['没有可靠数据或比较口径；拿高颜值图替代事实'],
 decision:'先决定观众需做何判断，再选视觉编码：大小、方向、分组或连接关系。优先同一基线及单位，不混淆尺度。',
 alternatives:['A 两数比较：同尺度柱图，显示真实单位及来源。','B 复杂因果：文字、关系图逐段揭示。','C 无数据：只给定性观点和来源，不使用随机数。'],
 assetOrder:['真实数据与用户截图','真实数据驱动原生图表','明确标注的流程图/原创示意','禁止伪造图表与伪证据'],
 timing:'先给对象及单位，数字变化随语音揭示；图停留至标签、数值和差异都读清，一般3–5秒起调。',
 resourceCandidates:[{id:'data_explainer',reason:'真实双数，覆盖示例默认值及标签'},{id:'jack_split_bars',reason:'真实分段数据，明确单位及一致尺度'},{id:'od_edu_editorial_chart',reason:'使用真实来源填充，默认仅示例'},{id:'od_edu_causal',reason:'没有数据时表达因果结构'},{id:'od_adu_spatial_data_city',reason:'真实同单位数据空间化，默认值是示例'},{id:'od_adu_decision_balance',reason:'仅用于可比数值或标注的概念权衡'},{id:'od_vibe_time_compression',reason:'两项真实时长同尺度对照'},{id:'od_vibe_semantic_reorder',reason:'同一组标签重新排序，示意信息层级'},{id:'od_vibe_document_evidence',reason:'用户提供引用与解读分开，未独立核验，不作证据'}],
 qa:['真实数值有出处；示例明确区分','横竖屏单位及标签可读，视觉比例无误导','图表与讲话同步，无倒序或无关元素'],
 example:{line:'咱们到底有几个用于填充素材动效的库呀？',plan:'从实际资源与工程目录拿统计，区分资源、代码动效与工作流，交集不简单相加；真实数字对比卡并注明口径。'},
 sourceKeys:['fire-red','find-broll','director-skill']
},
{
 id:'demonstrate-as-explain',titleZh:'自证式教程 · 内容展示合一',titleEn:'Demonstrate as you explain',
 summaryZh:'讲剪辑的那段视频，就由自己现场展示正在讲的剪辑方法；观众同时理解原理、看到效果、获得可复做的证据。',
 intents:['evidence','process','comparison','causality'],
 useWhen:['AI剪辑技巧、动效或模板教学、软件工作流、自媒体制作经验、对可验证能力的演示'],
 avoidWhen:['无法真实实现所声称的效果；素材或来源不可核实；教学内容并非视觉技法；文字本身已经足够时不强行加无关动效'],
 decision:'每段先提取“教什么/证明什么”，再确定用本段的一个真实可执行效果、切换或布局直接演示；记录源片段、版本、时间范围、实际工具、模板ID和参数。若讲的是工具本身，同时给真实操作或前后状态，让人可核对因果。只在效果服务当前概念时使用，不让动效密度替代内容。',
 alternatives:['A 讲某种字幕/转场时在当前口播上实时实施，随后给同源未处理→处理结果，标注模板和关键设置。','B 讲局部剪辑就展示同一时间点真实工程的选中区间、执行后预览和前后未变部分。用真实录屏作为证据，非模拟光标。','C 功能无法执行时只展示标注为示意的原创动画或说明，并将实际复做列为待验证；不得拿形成的其他动画冒充所述技术。'],
 assetOrder:['本条视频真实口播和源片段（前态可复检）','本工程真实工具录屏、实际参数与变更记录','与当前台词对应的已存在、可编辑原生模板','自行构建的明确示意或经授权的补镜；示意不算实际功能证据'],
 timing:'语义锚点出现时实施对应效果，同一技术至少停至能看清前态和结果；对照版本使用同源同时间、同画幅和同期语音。先声明操作、再出现可观察变化，不提前揭露结果；复杂教程放慢至能复做。切换无关概念时回到干净真人或实拍。',
 resourceCandidates:[{id:'keyword',reason:'讲词级高亮就在实际句子上启用：已有逐词字幕、明确关键词；项目级设置，不误称只改局部语音'},{id:'wipe',reason:'讲擦除时在真实现有相邻同轨未锁片段边界实施，时长受两片段约束'},{id:'fade_up',reason:'讲入场关键帧时在已有无关键帧目标片段应用，保留前态并检验实际运动'},{id:'recording_focus',reason:'用真实素材ID聚焦实际工具/API操作和状态，而非伪造界面'},{id:'comparison',reason:'核验同源真实前后效果；缺任一实际素材时不得称为证据'},{id:'od_edu_kinetic',reason:'讲关键词切换时按实际讲述顺序生成可读原创示例；保留模板ID和参数'}],
 qa:['逐句核对“讲的是啥”和“本段示范的是啥”，不能无关炫技','关键效果在实际项目和实际渲染帧都存在，口播与视觉同步；源片段、模板ID/参数、对照时间可回查','前后比较只改变已讲的变量，非同源例子注明说明；无真实工具证明不宣称该技术已验证','观众能在真实素材与预设条件下复做，能说明失败条件；局部修改前后相邻区间不被暗改'],
 example:{line:'把关键字高亮一下，AI也可以只改时间线上这一处。',plan:'说到高亮时对已有词级字幕调用真实关键词样式并留完整参数；随后对另一个已有图像/视频目标执行可局部化的入场效果，给同源前后帧和真实工程变更状态。明确字幕样式为项目级而非局部修改，不混淆两个能力；如果当前无法执行，就标为示意并等真实操作验证。'},
 sourceKeys:['adu-motion','adu-vlog','adu-reuse','herk','fire-red']
},
{
 id:'continuous-motion-world',titleZh:'连续动效场景与共享元素接力',titleEn:'Continuous motion world',
 summaryZh:'分镜不是换一张幻灯片；下一画面从上一画面的空间、对象与运动自然生长，真人出镜服从语义。',
 intents:['process','causality','opinion','evidence','comparison','roles'],
 useWhen:['科技博主口播用代码动效作为主要视觉','长叙事、年度复盘、技术演绎，需要统一视觉母题','多类素材、数据或界面进入同一空间'],
 avoidWhen:['真实表情是内容核心或客观实拍必须保持原貌','持续运动会干扰阅读；章节转折需要明确硬切'],
 decision:'先设 scene_world_id、background_anchor、camera_track、persistent_object_ids、semantic_state；对每段声明 carry_in/carry_out 共享锚点和出入场方向。一个世界覆盖多个意群；需要真实录屏时将它作为场景中的实体，不退回默认真人镜头。',
 alternatives:['A 持久背景+一条虚拟镜头轨迹，真实图像、关键词、关系图作为世界中可替换实体。','B 保持同一图形身份，前一关键帧位置成为后一关键帧起点，形态变换或遮挡接力。','C 对于真实操作或强情绪，保留原片或干净硬切；再用有意义的共同锚点回到动效世界。'],
 assetOrder:['用户已有真实视觉证据','内置动态关系、章节标尺及可编辑动画','原创新场景或代码运动','必要时有授权的生成视觉，明确示意'],
 timing:'连续场景跨多句；对相邻关键帧 position/scale/rotation/opacity 和运动方向做继承检查。局部过渡通常0.25–0.65秒，缓慢背景不抢焦点；无必要不让每个元素都动。',
 resourceCandidates:[{id:'od_vibe_continuous_world',reason:'一个持久空间、共享背景、移动镜头与语义导航的多阶段原创示意'},{id:'od_vibe_chapter_ruler',reason:'可作为持续章节导航；预设默认均匀分段仅示意，真实时间需显式对齐'},{id:'od_vibe_relation_topology',reason:'节点身份持续演进；预设是局部示例，跨镜头用共享状态连接'},{id:'od_vibe_cascade_steps',reason:'同一空间逐步推进焦点'},{id:'od_vibe_review_grid',reason:'用用户联系表与人工选定序号示意素材筛选'},{id:'od_vibe_halftone_chapter',reason:'章节确实换世界时才用简短网点标题过场'},{id:'od_adu_card_assembly',reason:'散落对象归拢并交给后续场景'},{id:'od_adu_semantic_portal',reason:'同一画面概念更替；不是任意两个片段的自动转场'},{id:'recording_focus',reason:'真实录屏在连续世界中放大验证，不把模拟界面当实证'}],
 qa:['每个连续组检查首帧、末帧及切点中帧，至少一个共享空间或对象锚点维持连续性；源字幕与口播时序不变。','量化真人全屏时长；不让真人回场只是为了填空，亦不为达比例去掉必要情绪及证据。','背景速度和相邻镜头运动方向有明确检查，不以固定模板时长或单一淡变掩盖硬切。','每段真实证据来源清晰，原创动画只作表达，不复制参考作者专属角色、内容或音乐。'],
 example:{line:'素材太分散了，所以我做了一个工作台。',plan:'黑网格舞台上，四个素材对象从不同位置向中心移动；镜头随它们推近，保留同一文件夹锚点变成真实工程录屏的容器；真人只留声音，必要时短暂小窗验证。'},
 sourceKeys:['director-skill','adu-motion','adu-reuse','fire-red']
},
{
 id:'semantic-quality-talking-head',titleZh:'口播去廉价感 · 语义触发七式',titleEn:'Semantic talking-head polish',
 summaryZh:'不是每句话套同样特效，而是把内容目的与最合适的镜头动作绑定；每次只改一个焦点。',
 intents:['opinion','evidence','comparison','process','humor'],
 useWhen:['真人口播、产品评测、知识讲解和科技观点；画面空洞或重复出镜时','需要在同一个声音或语义时间轴上按内容选择补镜、文字、画面和数据'],
 avoidWhen:['字幕、真实证据和人物需要保持无干扰；无真实素材或未经核实的数据','夸张娱乐手法破坏专业语气；静音审片不得擅自改变配音或音色'],
 decision:'在锁定的一句话或意群时段先判断其表达目的，再从七类选择一个主手法。①核心诉求：只有重点词变大/变色，用 keyword（项目级，慎用）或 od_caption_layered_hit、od_caption_flip_stagger 局部透明动效。②痛点吐槽：仅在语义合适时，split_clip 建立局部区段，set_grade saturation=-100 + set_transform 小幅退远，回到原色原构图；禁止无意义全片黑白；参考片提及变音但现有 set_audio 不含变调，静音版本不处理。③ 展示细节：place_broll 用真实有权使用的素材覆盖原视频并静音，set_mask 圆形/矩形或 circle 小窗保留讲述者，避开细节。④真实资料：录屏或实际截图以同一底板、轻微错层或镜头推近呈现，用 recording_focus / rect / place_pip，来源与本人验证状态明确，不虚构内容。⑤输出观点：有实际透明素材时分层组合或 compose_opinion_cutout；检查点位和边缘，复杂背景先 rembg_cutout 或降级圆窗，不把 mask 误称抠像。⑥数据：从用户提供的可核实百分比选择 od_baicai_metric_ring_overlay，真实值/单位/来源齐全，未知用 ?；非百分比改用同单位条图。⑦情绪拉伸：以实际表情/重音/停顿为触发，使用 set_zoom 或 set_transform 细微推近/回落；已有关键帧不要无审查地覆盖。可用 apply_speech_rhythm 辅助，不把关键词命中代替真实语义判断。',
 alternatives:['A 重点或情绪：保留真人的真实表情与正常字幕，最多一处局部关键词或运镜。','B 需要解释事实：让真实补镜或资料成为主画面，讲述者小窗且不挡主体；只在有独立依据时加入图表。','C 没有可靠素材：保留简洁口述，备注补拍事项；不为了覆盖七式而造假或重复切回真人。'],
 assetOrder:['本人实拍、录屏和用户提供的真实数据','许可明确的实际资料及其来源','透明原创关键词/数据图、原生蒙版和关键帧','检测不通过则回到真实镜头与朴素字幕'],
 timing:'按语义句/实际重音和阅读时长选择，尽量不改已有口播时间轴；锁定人声和普通字幕。关键词通常短入场后留白持稳；情绪推拉缓和；图表需足够读完。原始关键帧、色彩、音轨和章节条应在局部前后恢复或保留。',
 resourceCandidates:[{id:'keyword',reason:'存在词级字幕时仅强调真实关键词；为项目级样式，慎用'},{id:'od_caption_layered_hit',reason:'只在转折或结论叠局部透明重点字'},{id:'od_caption_flip_stagger',reason:'短关键词动起来并留阅读停顿'},{id:'circle',reason:'真实 B-roll 为主时保留同步圆形头像'},{id:'rect',reason:'资料、录屏及人物可分区域'},{id:'recording_focus',reason:'真实来源截图或画面局部放大，不伪造工具证据'},{id:'od_baicai_metric_ring_overlay',reason:'用真实比例绘制透明资料浮层，未知仍为问号'},{id:'data_explainer',reason:'不同于百分比的可靠同单位数据，使用明确数值'}],
 qa:['七类不是全部必选：对每个镜头标注语义目的、候选、选择理由，并检查实际画面是否让内容更清楚。','局部编辑前/中/后读取相邻镜头与真实帧；保留原声、字幕时间、背景锚点和章节进度；不得无意重置其他已验收设置。','真实资料注明出处，数字与单位真实、能读完；抠像检查人物、手指和口型，蒙版不挡操作；无数据不造数字。','负面缩小/黑白与情绪推拉节制使用；无音频不猜重音，不执行素材未支持的变调；正常字幕仍可读。'],
 example:{line:'我之前一直手搓，直到把这些模板放进同一个剪辑工作台。',plan:'前半句用一次局部黑白退镜表现苦恼，恢复原色后在统一背景给真实操作录屏，角落保留头像。实际结论出现时用一种透明关键词，若有真实效率数据再用图表；保留声音、字幕、章节条和邻接镜头。'},
 sourceKeys:['baicai-talk','herk','director-skill']
},

{
 id:'five-second-talking-head-opening',titleZh:'口播五秒开场 · 六式择一',titleEn:'Five-second talking-head opening',
 summaryZh:'第一句话先建立问题、结果或反差；让真实人物、素材与文字层级共同承担钩子。',
 intents:['opinion','humor','evidence'],
 useWhen:['前2–5秒具备明确问题、判断或真实结果，需要视觉钩子','知识口播、产品实测、科技教程'],
 avoidWhen:['没有明确主张；真实证据或嘴部被遮住；同一开头堆六式','禁止把普通几何蒙版称作语义抠像；避免频闪'],
 decision:'先锁定第一句真实语音与论点，选一个开场结构。①暗场揭示：保留原视频，叠 od_hook_dim_mask，人物轮廓若有实际 alpha 素材则独立叠高一轨。②背景渐开：od_hook_backdrop_wipe，真人抠像和背景各层可编辑；没有分离素材时只做几何窗口。③聚光：od_hook_cinematic_spot，先将人物位置与透明窗口对齐。④大小字与人物窗：od_hook_type_window，黑网格与字排版，调整原片构图使脸和手在窗口内。⑤瞬闪：od_hook_flash_focus 单次弱闪，仅在语义强调处。⑥CRT：od_hook_crt_type，轻纹理与竖排重点，不牺牲人声字幕。真实素材优先，蒙版/绿幕/透明图层检查边缘。六个资源均是透过实际下层画面的可渲染透明动效，而非自动抠像。',
 alternatives:['A 真实产品演示先出结果，真人只做角落圆窗，避免开场全屏卡片。','B 真人情绪可信时保留真实全屏，仅叠一个聚光或局部字。','C 缺失人像分离素材时用明确几何窗口或恢复原片，不伪装智能抠像。'],
 assetOrder:['本人原片和原音','真实可用结果/录屏','已分离透明素材或绿幕/亮度键控素材','原创透明开场动效'],
 timing:'通常3–5秒，入场0.3–0.7秒内建立视觉信息，标题随重音，尾部回落并平滑解除遮罩。不要重复同句；不改变口播字幕和音轨。',
 resourceCandidates:[{id:'od_hook_dim_mask',reason:'暗场蒙版揭示，需已有真人画面'},{id:'od_hook_backdrop_wipe',reason:'背景从中间渐开，需已有真人画面'},{id:'od_hook_cinematic_spot',reason:'柔边聚光聚焦人或证据'},{id:'od_hook_type_window',reason:'网格、文字层级与圆角真实画面窗口'},{id:'od_hook_flash_focus',reason:'一次柔闪，非频闪'},{id:'od_hook_crt_type',reason:'轻扫描纹理与竖排关键词'},{id:'circle',reason:'若真实结果是主体，则使用同步真人小窗'}],
 qa:['观看真实合成首、中、末帧，人物脸、手和关键证据在有效窗口内；没有素材时不冒充自动抠像。','文字读得完、退出顺滑、无黑闪或突兀亮度跳变；音轨和字幕时间不动。','只在首句需要时择一。完播表现以发布后的实际数据评估，不承诺提升比例。'],
 example:{line:'你以为光标乱飞就算AI剪辑？',plan:'首拍用真实软件演示，真人圆窗；若选择真人为主体则叠暗场揭示，随真正问题高亮短词，转入正文真实证据。'},
 sourceKeys:['yueyunchuan-opening','herk']
},
{
 id:'talking-head-layout-choice',titleZh:'口播七种空间排版 · 内容优先',titleEn:'Seven talking-head compositions',
 summaryZh:'真实画面与人物不必固定全屏；依据当前语义，选择主体、证据和标题的合适层级。',
 intents:['opinion','evidence','roles','process'],
 useWhen:['知识类、评测、产品讲解、操作和真实素材同时存在','需要用多种排版统一画面节奏，保留原口播'],
 avoidWhen:['无真实素材又宣称实拍；文字遮挡嘴/手/关键信息；频繁更换底板与章节进度','无需补图的自然真人表达'],
 decision:'先决定主角是观点者还是实物/录屏/数据。包围式：真实素材作为大主图，讲述者置底角；上中下：头像、主题、证据图分区；叠加空间：主体在人与背景交界建立层次；三段式：标题/人和素材/字幕分别留区；上下：真人在上、真实证明在下，文字不压脸；空间：实景为底，轻量透视标签；主题突出：大标题、真人和层叠真实素材。选择一种时仍要符合证据真实性、现有项目轨道和字幕时间。',
 alternatives:['A 实物或录屏为主，真人是同步小窗（包围/空间）。','B 人物、证据、结论层级分明（上中下/三段/上下）。','C 观点本身为主且需视觉焦点时用叠加空间或主题突出；有真实透明前景才称抠像。'],
 assetOrder:['本人真实口播与实拍素材','真实许可录屏/图片/背景','独立可编辑标题和原生遮罩','无素材时明确占位、补录或退回朴素真人'],
 timing:'按语义段选一次布局；同一段保持位置锚点，进入和退出通过原生过渡/关键帧或自然切换；原字幕与人声不自动重置。',
 resourceCandidates:[{id:'talking_head_surround',reason:'大主素材＋真人小窗'},{id:'talking_head_vertical_stack',reason:'上头像、中标题、下真实证据'},{id:'talking_head_layered_overlap',reason:'前景人物与上下背景交叠'},{id:'talking_head_triptych',reason:'标题、内容、字幕三区'},{id:'talking_head_upper_lower',reason:'真人与真实资料上下分层'},{id:'talking_head_spatial_labels',reason:'图像主导与少量关键词'},{id:'talking_head_hero',reason:'主题中心与人物、背景层次'}],
 qa:['主体、证据、短标题一眼可辨；常规字幕留独立安全区，人物脸和手不被挡。','实际素材来源明确，占位不叫实拍；透明前景、几何窗的区别明确。','按真实素材长度检查首、中、尾帧；不得复制口播音频或者改动其他已验收轨道。'],
 example:{line:'我不想让AI替我看，而是让AI真的剪时间线。',plan:'用真实时间线作为证据主图，角落保留真人，短标题与字幕分别放置；讲方法时切上下布局，背景锚点不变。'},
 sourceKeys:['lujie-layout','herk']
},
{
 id:'caption-action-sfx',titleZh:'字幕动作与音效落点',titleEn:'Subtitle action and sound accents',
 summaryZh:'重点词的动作、语义重音和可选短音效同步；普通对白字幕保持安静可读。',
 intents:['opinion','humor','process'],
 useWhen:['内容出现揭晓、反差、线索、知识点或实际操作落点','需要以同一素材快切展示多种可选字幕样式'],
 avoidWhen:['普通对白每个词都加音效','对话尚未配音或需要静音审片时擅加音效','反复震动、音效遮盖人声'],
 decision:'选一个语义关键词，圆柱滚动搭轻掠过 whoosh，放大震动搭低音量 impact，向下显露搭短 pop，冰晶轻飘优先静音或轻 ding。先确定文字相对人脸和证据的位置，再依据实际渲染调整入场落点。文字和原创内置音效分别通过 apply_editing_resource 添加；音效独立轨可删、调音或静音。不要提取参考片音轨。',
 alternatives:['A 真实口播加一个重点词，保留完全静音或清晰对白。','B 语义重音很强时叠一个短促音效，建议 -20 dB 起调，试听后再调整。','C 展示资源库时保持同一素材、相同文案和构图，以 0.8–1.5 秒快切变体，必要时比较音效开关；把样式名标在安全区。正式成片不照此机械快切。'],
 assetOrder:['用户真实口播和字级时间戳','已有透明重点字幕','内置原创短音效；无需背景音乐'],
 timing:'以文字真正落定与语音重音为准；whoosh 可略提前，impact/pop 对齐入场落点，ding 对齐稳定显露。持续约 0.8–2.5 秒，按词长保证阅读；转场前不生硬截断。',
 resourceCandidates:[{id:'od_caption_cylinder_roll',reason:'线索或步骤滚动'},{id:'od_caption_zoom_shake',reason:'反差与惊讶的短促强调'},{id:'od_caption_drop_reveal',reason:'答案或钩子显露'},{id:'od_caption_ice_drift',reason:'视觉轻量的知识点'},{id:'whoosh',reason:'短掠过'},{id:'impact',reason:'压低音量的重音'},{id:'pop',reason:'显露落点'},{id:'ding',reason:'轻提示'}],
 qa:['真实合成帧无撞脸、无遮挡原字幕、文字定格可读。','音效是独立轨道，不替换原声，不复用参考音轨；静音项目不添加。','实际试听确认音效没有压住语音，并可单独撤销。'],
 example:{line:'这才是真正的关键。',plan:'只把关键两字作为透明揭晓动效；在重音对齐短 pop，已有旁白时从低音量开始；其余字幕普通展示。'},
 sourceKeys:['azhe-caption-sfx','herk']
},
] as const satisfies readonly VideoDirectorMethod[];

export type VideoDirectorMethodId = typeof VIDEO_DIRECTOR_METHODS[number]['id'];

export function getVideoDirectorMethod(id: string): VideoDirectorMethod | undefined {
  return VIDEO_DIRECTOR_METHODS.find(method => method.id === id);
}

export function formatVideoDirectorMethod(method: VideoDirectorMethod): string {
  const bullet = (items: readonly string[]) => items.map(text => '- ' + text).join('\n');
  return [
    '## ' + method.titleZh + ' / ' + method.titleEn + ' (' + method.id + ')',
    method.summaryZh,
    '适用：\n' + bullet(method.useWhen),
    '避免：\n' + bullet(method.avoidWhen),
    '判断方法：' + method.decision,
    '构思候选（据语义选择，不叠加全套）：\n' + bullet(method.alternatives),
    '取材顺序（缺少素材允许不加，未经确认不付费生成）：\n' + bullet(method.assetOrder),
    '时序指导（不是固定规则）：' + method.timing,
    '既有资源候选（先查询实际参数与素材，再决定是否调用）：\n' + bullet(method.resourceCandidates.map(resource => resource.id + '：' + resource.reason)),
    '审片验证：\n' + bullet(method.qa),
    '示例，仅用于构思：' + method.example.line + '\n' + method.example.plan,
    '学习来源（原创综合，未引入第三方代码或素材）：\n' + bullet(method.sourceKeys.map(key => VIDEO_DIRECTOR_METHOD_SOURCES[key].url + ' · ' + VIDEO_DIRECTOR_METHOD_SOURCES[key].learningZh)),
  ].join('\n\n');
}
