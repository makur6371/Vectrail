import type { VisualIntentId } from './visualIntentCatalog';

/**
 * Independent editorial cards, separate from executable template presets.
 * IDs are resource-catalog candidates, not blanket instructions to place assets.
 * References are public reading sources; no upstream media, text, code or prompts copied.
 */
export interface VideoStyleUse {
  intent: VisualIntentId;
  when: string;
  resourceIds: readonly string[];
  fallback: string;
}
export interface VideoStyleCard {
  id: string;
  titleZh: string;
  titleEn: string;
  summary: string;
  tags: readonly string[];
  audience: string;
  goal: string;
  aspects: readonly ('9:16'|'16:9'|'1:1')[];
  pacing: { shotSeconds: readonly [number,number]; rhythm: string };
  visualGrammar: readonly string[];
  materialOrder: readonly string[];
  themeIds: readonly string[];
  uses: readonly VideoStyleUse[];
  avoid: readonly string[];
  qa: readonly string[];
  references: readonly string[];
}
const sources = {
  oral: 'https://github.com/nateherkai/herk-edit-kit/blob/main/docs/EDITING-PLAYBOOK.md',
  workflow: 'https://github.com/FireRedTeam/FireRed-OpenStoryline',
  broll: 'https://github.com/gitethanwoo/video-editing',
  mode: 'https://github.com/s1dashu/director',
  camera: 'https://github.com/wuwangzhang1216/DirectorSKILL',
} as const;
const use = (intent: VisualIntentId, when: string, resourceIds: readonly string[], fallback: string): VideoStyleUse =>
  ({intent,when,resourceIds,fallback});

export const VIDEO_STYLE_CARDS = [
  {
    id: 'tech-opinion', titleZh: '科技口播 · 观点与实证', titleEn: 'Tech commentary · Opinion and proof',
    summary: '真人负责信任与态度，真正的演示画面负责证据，动效只在概念与转折帮助表达。',
    tags: ['科技','口播','产品体验','Agent','观点','证据','自媒体'],
    audience: '对新技术感兴趣、希望判断值不值得使用的人',
    goal: '先让观众理解冲突，再用事实回答问题，最后给一个判断或行动方向。',
    aspects: ['9:16','16:9'],
    pacing: { shotSeconds: [1.4,4.5], rhythm: '钩子及列举更快；核心判断保留人脸和完整气口；证据画面留足阅读或操作时间。' },
    visualGrammar: ['真人近景→真实画面或局部录屏→返回真人，不连续用抽象卡片替代证据。','同一屏只突出一个词或一个功能，图文、滚屏与字幕分层，避免盖嘴。','前后对比用相同素材、画幅和操作尺度；不熟悉的 UI 动效仅标为示意。'],
    materialOrder: ['本人实拍与同期声','本人真实使用录屏、公开可授权证据','已有动态图文和真实截图','缺失非事实性解释时定制动效或生成标注为示意的素材'],
    themeIds: ['ice-interface','white-editorial','telemetry'],
    uses: [
      use('opinion','反问、关键结论或产品定位',['keyword','layeredSerif','od_editorial_type_frame','od_caption_layered_hit','od_caption_serif_duotone'],'直接保留表情与一句普通字幕，不强制做动画。'),
      use('evidence','软件界面中存在明确操作或变化',['recording_focus','rect','od_edu_annotated_code'],'没有可核实录屏则保留真人并列出待补录项。'),
      use('comparison','有真实的前后结果或竞争产品演示',['comparison','od_editorial_accordion','proof_board'],'没有两侧素材，用口述说明局限，不用示例数值冒充实测。'),
      use('process','介绍实际工程步骤与局部返工',['od_editorial_folder_index','od_editorial_review_pins','jack_flow'],'真实项目录屏或朴素步骤文字优先。'),
      use('process','讲述构思、给 AI 输入任务或素材整合（不是实际操作证据）',['od_vibe_prompt_composer','od_adu_card_assembly'],'优先真实录屏；模拟画面明确示意。'),
      use('opinion','关键反问需要一次视觉强调',['od_vibe_fisheye_keywords','od_vibe_focus_spotlight'],'一句普通字幕亦可。'),
    ],
    avoid: ['未确认的竞争产品缺陷写成事实；将模拟仪表盘当真实运行。','每个名词都切换模板；口播间无意义闪白或频繁大幅缩放。'],
    qa: ['逐个事实段检查录屏或来源与台词相符；没有来源的主张明示个人体验。','对照成片与原话听两遍，切点无断字，主体眼嘴和操作目标可见。','钩子、实证和结尾各有明确功能；复看能区分真实录屏与示意。'],
    references: [sources.oral,sources.workflow,sources.broll],
  },
  {
    id: 'hands-on-review', titleZh: '开箱评测 · 实验式对比', titleEn: 'Hands-on review · Fair demonstration',
    summary: '用实际操作、比较条件和可观察结果建立信任，视觉重点是证据而非包装。',
    tags: ['测评','评测','开箱','实验','对比','实测','数据'],
    audience: '购买或试用前需要真实判断的人',
    goal: '展示同条件比较、关键差异及适用人群，而非简单打分。',
    aspects: ['9:16','16:9'],
    pacing: { shotSeconds: [2,7], rhythm: '动作起始后等待能看到结果；结论短，证据长；对照双方留等量阅读时间。' },
    visualGrammar: ['结果预告→说明方法→实际操作→结果对照→个人取舍。','正反例保持相同比例、时间标尺、数值单位；相同操作尽量同一角度。','以真实声音和反应支持体验；测试参数单独列在不遮挡实验画面的区域。'],
    materialOrder: ['真实操作录像、测试日志','实拍细节、真实回执与截图','有来源的数据图','非关键形象的原创动画'],
    themeIds: ['neutral','white-editorial','signal-grid'],
    uses: [
      use('evidence','展现实验输入和动作时',['recording_focus','rect','pointer'],'保持原始演示，全屏暂停或局部放大。'),
      use('comparison','同条件且真实测量的 A/B',['comparison','data_explainer','jack_split_bars'],'没有公平对照，不排名，只描述观察。'),
      use('process','复现实验方法',['jack_flow','od_edu_build','chapter'],'以逐步录屏说明方法。'),
    ],
    avoid: ['没有实际来源的示例值、假评论或模拟产品截图。','过场覆盖关键结果；同类画面用不同时间尺度夸大差距。'],
    qa: ['画面存在完整输入、条件、结果；图表值与原始记录相符。','观察到的结果与推测明确区分，A/B 读数均可辨认。','每一结论可以回溯到素材或明确是个人观点。'],
    references: [sources.oral,sources.broll,sources.workflow],
  },
  {
    id: 'screen-tutorial', titleZh: '屏幕教程 · 跟做式', titleEn: 'Screen tutorial · Follow along',
    summary: '只围绕当前操作任务，读者可暂停并照着步骤完成。',
    tags: ['教程','录屏','软件','跟做','步骤','操作演示'],
    audience: '初次接触工具、要完成特定动作的学习者',
    goal: '动作位置、必要前置条件、成功标志一目了然。',
    aspects: ['16:9','9:16'],
    pacing: { shotSeconds: [2.5,8], rhythm: '实际动作开始前给提示，等待结果出现，解释后再切；只对无意义等待加速或删减。' },
    visualGrammar: ['章节起始说明当前目标，主画面永远优先服从真实操作。','必要时侧栏或圆窗保留讲者；光标放大和定位环只用于实际点击。','竖屏录大屏时裁掉非关键空白，逐块跟随指令，不缩成看不清的全屏。'],
    materialOrder: ['真实屏幕录像','关键状态截图与操作日志','步骤动效与标注','原创模拟 UI（明确标注示意，不替代真实动作）'],
    themeIds: ['ice-interface','modular-mint','neutral'],
    uses: [
      use('process','一组可依次完成的实际步骤',['chapter','od_edu_build','jack_flow'],'使用清晰的编号字幕和真实录屏。'),
      use('evidence','需要看清按钮、代码或状态变化',['recording_focus','rect','od_edu_annotated_code'],'画面放大并延长阅读时间，不伪造界面。'),
      use('causality','解释操作导致哪一种结果',['od_edu_decision','od_edu_causal'],'用两个准确的真实状态画面对比。'),
      use('process','阶段导航及模拟输入说明，需要与实际操作区分',['od_vibe_chapter_ruler','od_vibe_prompt_composer','od_vibe_cascade_steps'],'实际操作录屏优先。'),
    ],
    avoid: ['遮住将要点击的控件；用模拟画面跳过失败、重试或权限提示。','指示器漂到与口述无关区域；同时进行多个高亮。'],
    qa: ['静音观看仍可根据画面确定每步动作与成功标志。','正常速度暂停后可读核心按钮、状态和关键文字。','人工按成片步骤复走一次，未依赖省略的关键前置操作。'],
    references: [sources.broll,sources.workflow,sources.oral],
  },
  {
    id: 'concept-explainer', titleZh: '知识讲解 · 概念可视化', titleEn: 'Concept explainer · Visual reasoning',
    summary: '抽象词先翻译成可观察的关系、因果和行为，再设计信息动效。',
    tags: ['科普','知识','解释','动画','概念','类比','教学'],
    audience: '想先建立正确心智模型的非专业观众',
    goal: '让观众在概念、例子与结果之间建立可复述的联系。',
    aspects: ['16:9','9:16','1:1'],
    pacing: { shotSeconds: [2.5,6], rhythm: '一次只引入一个新概念；先出对象，再出关系，最后出结论。读完节点后才推进。' },
    visualGrammar: ['真实生活例子引出问题，主视图的对象位置稳定，关系线逐条出现。','保持颜色语义、字号层级、视线方向与单位一致。','用旁白不足时的图形辅助理解，而不是让画面逐字复读台词。'],
    materialOrder: ['已验证的示例和真实示范','可编辑因果、流程、分类组件','原创示意图和定制代码动画','必要的 AI 原创视觉隐喻'],
    themeIds: ['paper-editorial','modular-mint','signal-grid'],
    uses: [
      use('causality','前因、条件、结果有明确关系',['od_edu_causal','od_edu_decision','od_edu_route'],'做两个对象的朴素箭头示意，只表达确定关系。'),
      use('roles','相似术语或系统角色容易混淆',['od_edu_semantic_stripes','od_editorial_accordion'],'使用固定色和文字标签，降低额外视觉移动。'),
      use('process','抽象算法或知识点需要分步骤理解',['od_edu_build','jack_flow','od_edu_rollup'],'留白画布配编号解释。'),
      use('causality','真实依赖关系或有方向的概念关系',['od_vibe_relation_topology','od_adu_semantic_portal'],'简单关系用文字，不制造因果。'),
      use('process','概念重排、素材归并或阶段推进',['od_vibe_semantic_reorder','od_adu_card_assembly','od_vibe_cascade_steps'],'真实关系不足时保留口播。'),
    ],
    avoid: ['用暗示性箭头表达尚未证明的因果。','用比喻替代事实定义，或以抽象粒子充当解释。'],
    qa: ['关键图形逐帧核对：方向、先后、单位、分类关系正确。','观众在画面停下时能复述本段只新增了哪一个关系。','样张没有未经提供的数值、专名、引文或现实人物假证据。'],
    references: [sources.mode,sources.workflow,sources.broll],
  },
  {
    id: 'data-editorial', titleZh: '数据新闻 · 编辑部图文', titleEn: 'Data editorial · Evidence first',
    summary: '先定义统计口径，再以图表、解释和来源帮助观众比较。',
    tags: ['数据','统计','新闻','财经','证据','趋势','对比'],
    audience: '需要迅速看懂数据、口径及结论的读者',
    goal: '把实际数值转为可阅读且不误导的变化或比较。',
    aspects: ['16:9','9:16','1:1'],
    pacing: { shotSeconds: [3,8], rhythm: '数字出现后停留到读完；逐项加入一至两个量而不满屏同时计数。' },
    visualGrammar: ['先给问题，再给基准、单位、样本或时间范围，最后强调差异。','同一主题使用同一尺度，比较图标注双方名称和确切值。','来源放在稳定区域，并将证据和作者评论用明确布局区分。'],
    materialOrder: ['实际可追溯数据与原始来源','实拍或有授权的报道素材','原生数据组件','简洁手制标注'],
    themeIds: ['white-editorial','signal-grid','paper-editorial'],
    uses: [
      use('comparison','比较两项同口径的已验证数值',['data_explainer','jack_split_bars','od_edu_editorial_chart'],'缺少可比较数据时用非量化的文字对照。'),
      use('evidence','单个占比、趋势或来源文档',['od_edu_stat','od_edu_editorial_chart','recording_focus'],'引用真实原图或截图，避免拿示例值补空。'),
      use('opinion','从已展示事实中提炼结论',['od_edu_rollup','od_editorial_type_frame'],'回到作者说明，而不是用数字动效表现观点。'),
      use('comparison','实际时间变化或至少三组等口径数值的空间具象化',['od_vibe_time_compression','od_adu_spatial_data_city','od_adu_decision_balance'],'保留统一单位，未知数据不上图。'),
      use('process','引用提供的原文并单独解读',['od_vibe_document_evidence'],'真实来源截图优先；自制卡片不冒充原始证据。'),
    ],
    avoid: ['默认 36/62 等预设样例进入真实成片；截断基准夸大差异。','声明因果而证据只支持相关；图表比例视觉失真。'],
    qa: ['逐项审对源值、单位、标签、时间、分母及来源；缺失信息须标明。','停留时间足够观众读图并对照数值。','相同颜色、图例及比例语义贯穿整片。'],
    references: [sources.workflow,sources.broll],
  },
  {
    id: 'cinematic-story', titleZh: '电影叙事 · 情感与留白', titleEn: 'Cinematic story · Emotional restraint',
    summary: '用行动、反应、视线和空间连续性演进情感，而不是频繁换漂亮画面。',
    tags: ['电影','叙事','微电影','故事','情感','人物'],
    audience: '期待故事起伏、人物关系和情绪体验的观众',
    goal: '让故事转折由可见的行动或人物选择引发，并为反应保留空间。',
    aspects: ['16:9','9:16'],
    pacing: { shotSeconds: [3,10], rhythm: '日常设置慢，紧张转折短；情感落点给呼吸，不以固定节拍强行切换。' },
    visualGrammar: ['建立场景与动作方向→中景行动→近景反应或关键物件→保留余韵。','前后镜头人物位置、视线和动作阶段连续；偏轴必须服务表达。','光线、色温、颗粒和构图一致，字幕少而准确，章节卡可独立而非铺满正片。'],
    materialOrder: ['已有实拍人物、场景和动作','同期环境、真实物件细节','自制或有授权的情境补镜','缺口才用经授权 AI 生成并检查连续性的镜头'],
    themeIds: ['night-cinema','film-stock','paper-editorial'],
    uses: [
      use('roles','关键人物关系、时间变化需要区分',['od_edu_story_chapters','chapter','paragraph'],'利用演员、道具、空间和剧情推进来区分，不一定加图文。'),
      use('process','时间跨度与章节需要表达',['od_product_light_leak','chapter','od_product_warm_grain'],'用空镜、淡化或自然场景切换表达时间。'),
      use('opinion','最后一条叙事主题值得独立留白',['od_product_vignelli','od_editorial_type_frame'],'用人物反应或静默画面收束。'),
    ],
    avoid: ['在情绪高潮塞通用技术仪表盘和无关霓虹。','无根据地生成现实人物纪实证据；复制真实电影具体镜头、歌曲或资产。','视线反向、动作重复或前后布光不连续。'],
    qa: ['抽检相邻镜头的动作、视线、空间方向与人物状态。','情绪转折在画面与同期声里可感知，不仅依赖大字解释。','结尾有实际可感知的故事结果，而不是模板式片尾。'],
    references: [sources.mode,sources.camera],
  },
  {
    id: 'observational-documentary', titleZh: '纪录观察 · 真实与空间', titleEn: 'Observational documentary',
    summary: '现场作为叙事主体，以环境、人物动作与具体细节建立可信度。',
    tags: ['纪录片','现场','访谈','旅拍','观察','纪实'],
    audience: '期待真实地点、人物和生活观察的人',
    goal: '观看者能分辨真实发生的事件、受访者观点和作者的解释。',
    aspects: ['16:9','9:16'],
    pacing: { shotSeconds: [3,12], rhythm: '保持环境建立镜与自然行动过程；必要处让同期声提前入场或延迟退出。' },
    visualGrammar: ['场景远景→人物或活动中景→有信息价值的细节。','不为了“高级”把正常环境做成过度电影滤镜。','画面中日期、地点、身份信息只在有真实来源时出现。'],
    materialOrder: ['已有现场原片和同期声','已授权采访、地点、档案画面','朴素出处卡、地图式示意','严禁用生成素材伪装新闻现场；必要时明确重现或插画'],
    themeIds: ['film-stock','neutral','paper-editorial'],
    uses: [
      use('evidence','字幕解释画面中的地点或采访内容',['classic','rect','pointer'],'保留原始现场镜头加真实来源说明。'),
      use('roles','需要区分多个采访人物或时间段',['chapter','od_edu_semantic_stripes'],'只显示经确认的身份和位置。'),
      use('process','描述记录过程与事件时间线',['od_edu_story_chapters','od_edu_route'],'用真实日期的静态简洁章节卡。'),
    ],
    avoid: ['把人物断句剪成相反意思、用无关素材替代当事人行为。','生成环境、档案或采访后冒充现场。'],
    qa: ['关键画面在素材清单中可找到原文件或授权来源。','同步声没有明显错位；剪辑前后访谈含义保持不变。','情境重现有明确区分，地点和日期有证据。'],
    references: [sources.broll,sources.workflow,sources.camera],
  },
  {
    id: 'social-kinetic', titleZh: '网感快剪 · 语言与动势', titleEn: 'Social kinetic · Punchy but legible',
    summary: '快速切换服务句意、情绪和视觉断点，而非追求每秒特效数量。',
    tags: ['抖音','短视频','网感','快剪','Vibe','开头钩子','动效'],
    audience: '移动端快速滚动、需要第一眼发现看点的人',
    goal: '清晰抓住注意力而不牺牲事实、可读性和真人表达。',
    aspects: ['9:16','1:1','16:9'],
    pacing: { shotSeconds: [0.8,3], rhythm: '首个有效动作或冲突尽早出现，列举短快；证明、转折、反应应适度停住。字数和镜头复杂度决定停留。' },
    visualGrammar: ['同类画面切换保持构图锚点和色系，让差异成为重点。','短动势和局部大字交替，以真实人物回归作为节奏缓冲。','钩子处选择一个强信号；不断闪烁、叠模板会淹没内容。'],
    materialOrder: ['已拍真人和关键录屏','可直接说明名词的真实画面与素材','已有短动效与拟声','原创定制图文或经授权生成的补镜'],
    themeIds: ['high-energy','acid-stage','editorial-spectrum'],
    uses: [
      use('opinion','一句强反问或短结论',['short','od_edu_kinetic','keyword','od_caption_flip_stagger','od_caption_orbit'],'真人紧凑近景，延长一句清晰字幕。'),
      use('comparison','同类方案或镜头快速展示且有真实素材',['od_editorial_triptych','comparison','od_editorial_case_grid'],'同尺度真实素材硬切，不杜撰对比项。'),
      use('humor','反差打断或梗点',['varietyYellow','comic_radial','pop'],'保留当事表情和笑点后的自然短停。'),
      use('opinion','强反问或需要聚焦一个短词',['od_vibe_fisheye_keywords','od_vibe_focus_spotlight'],'避免遮盖真人表情。'),
    ],
    avoid: ['每个字加动效、每个切口加音效；画面或文字达不到阅读时间。','用大幅运动掩盖无内容的镜头；连续频闪刺激观众。'],
    qa: ['首屏可以直接说明主题；三秒内出现真实有效看点而非假标题。','全片正常速度看一次，重要字和关键视觉变化均可读。','静音和有声两遍均无视觉过载、口播抢节奏或声效盖字。'],
    references: [sources.oral,sources.workflow],
  },
  {
    id: 'product-launch', titleZh: '产品发布 · 功能叙事', titleEn: 'Product launch · Feature and payoff',
    summary: '以用户痛点、真实功能与解决后的结果构建发布片，视觉系统保持品牌一致性。',
    tags: ['产品','发布','品牌','介绍','SaaS','演示'],
    audience: '初次见到产品、需要判断它能解决什么问题的目标用户',
    goal: '揭示问题、演示关键能力、展示收益并给明确下一步。',
    aspects: ['16:9','9:16','1:1'],
    pacing: { shotSeconds: [1.5,5], rhythm: '开场用真实问题或结果，功能演示放慢到看清，片尾 CTA 简短稳定。' },
    visualGrammar: ['主色和字体稳定、留白较多；一条功能场景只保留一个视觉中心。','真实产品操作与宣传性示意分开；界面演示具体到输入、操作和结果。','以成果画面连接功能，不堆砌技术名词与大数字。'],
    materialOrder: ['真实产品录屏和实拍','有证据的测试结果和用户素材','已有代码动效/品牌元素','可编辑原创产品概念示意'],
    themeIds: ['studio-violet','ice-interface','modular-mint'],
    uses: [
      use('process','真实功能路线 2–4 步',['od_product_journey','od_edu_build','jack_flow'],'真实操作录屏覆盖关键步骤。'),
      use('evidence','上线界面、真实运行或新功能证据',['recording_focus','rect','comparison'],'缺真实素材则明确为设计概念，不承诺已经可用。'),
      use('opinion','品牌主张、版本或结尾 CTA',['od_product_liquid','version','od_product_logo_outro'],'简单一致的产品名加实际链接即可。'),
      use('process','有明确前后概念或真实素材归并步骤',['od_adu_semantic_portal','od_adu_card_assembly','od_vibe_prompt_composer'],'仅示意，随后要展示实际产品。'),
    ],
    avoid: ['把几何 logo 或模拟仪表盘标成真实品牌或运行记录。','用原型或计划中的功能欺骗观众；假指标或生成用户评价。'],
    qa: ['每项公开功能声明与实际版本/素材相符；计划功能明确区分。','品牌名、标识、CTA 与来源检查正确；画面不盖住关键状态。','普通观众能复述痛点、能力、收益和下一步。'],
    references: [sources.broll,sources.workflow,sources.mode],
  },
  {
    id: 'interview-conversation', titleZh: '访谈播客 · 细节与反应', titleEn: 'Interview · Nuance and reaction',
    summary: '保留真实语气与互动，必要时用证据卡或关键短句帮助理解。',
    tags: ['访谈','播客','金句','对话','反应','人物'],
    audience: '希望感受观点细节与人物反应的观众',
    goal: '保留问答上下文，让关键态度和关系变化听得清楚。',
    aspects: ['9:16','16:9'],
    pacing: { shotSeconds: [4,12], rhythm: '顺着说完一句、确有停顿或发生真实反应的时刻切；金句可收紧，情感段不挤压呼吸。' },
    visualGrammar: ['先保留说话者，此后切到确在同一时刻的听者反应。','对话字幕以说话角色和稳定排版区分，不把人物姓名用彩虹样式反复跳动。','独立金句也要保留所指对象及必要问题。'],
    materialOrder: ['完整原始访谈与分轨同期声','可同步的多机位','真实谈及内容的受权补镜','少量字幕和原创概念图文'],
    themeIds: ['neutral','film-stock','paper-editorial'],
    uses: [
      use('roles','区分多位说话者时',['classic','circle','rect'],'保留现场画面并准确标注说话者。'),
      use('opinion','核心金句与个人感受',['layeredSerif','keyword','paragraph'],'真人表情加可读字幕；不为视效牺牲语义。'),
      use('evidence','受访者所说对象有实际素材',['recording_focus','rect'],'让原话自足，无证据则按观点呈现。'),
    ],
    avoid: ['跨时段拼接听者反应，造成与原谈话不同的立场。','删除“不一定”“我认为”等限定词，或为了金句改变主体。'],
    qa: ['原始音频和剪后语义逐段核对，无断嘴与错误说话归属。','反应镜头与原时序一致，字幕不会遮挡面孔。','无额外动效时也能听懂完整故事，与真实内容一致。'],
    references: [sources.oral,sources.broll,sources.workflow],
  },
  {
    id: 'editorial-minimal', titleZh: '极简刊物 · 文字与留白', titleEn: 'Minimal editorial · Typography and space',
    summary: '以稳定网格、少量语义色、精确的字号关系和排版提升知识内容质感。',
    tags: ['极简','排版','刊物','高级感','干净','文字','杂志'],
    audience: '愿意阅读、注重清晰与秩序的人',
    goal: '用一个强构图支持一个信息焦点，让文字、图片和图形互相呼应。',
    aspects: ['16:9','9:16','1:1'],
    pacing: { shotSeconds: [3,7], rhythm: '排版变化跟随论证段落，阅读完成之后再切；重复意向保持位置锚点。' },
    visualGrammar: ['一种主标题字体，一种正文角色，最多一个主强调和一个辅助色。','主图占主要面积，文字靠固定网格对齐，来源与单位保持易读。','大字入场只做必要位移、透明度、遮罩，不占据整个论述。'],
    materialOrder: ['清晰且有说明价值的真实图片和事实文字','可复用排版模板','原创几何、图形','尽量不用装饰填满留白'],
    themeIds: ['paper-editorial','white-editorial','signal-grid'],
    uses: [
      use('opinion','极短主张或引出一个章节',['od_product_swiss','od_product_vignelli','od_editorial_type_frame'],'普通排版卡或不加额外标题。'),
      use('process','有固定结构的三段论或清单',['od_edu_rollup','od_editorial_folder_index','od_edu_story_chapters'],'静态编号与层级文字即可。'),
      use('comparison','页面并列阅读或观点对照',['od_editorial_accordion','comparison'],'两侧同尺度留白，避免把不存在的信息填入空位。'),
    ],
    avoid: ['密集小字号、无主次色块、连续字体切换。','装饰运动覆盖文字阅读窗口；夸张失真使数据或图形含义变化。'],
    qa: ['在手机实际画幅上查看首中尾三个阶段，文字清晰且不被边缘裁掉。','颜色、网格、字号与含义一致；每屏只存在一个主焦点。','主张、新证据、结论可被眼睛按照正确顺序扫描。'],
    references: [sources.mode,sources.workflow],
  },
  {
    id: 'comic-contrast', titleZh: '轻喜剧 · 逻辑反差', titleEn: 'Comic contrast · Timing and reactions',
    summary: '让观众先形成预期，再通过真实反差、动作或短字幕产生笑点。',
    tags: ['幽默','反转','段子','喜剧','搞笑','网感'],
    audience: '偏好轻松、好奇、快速理解梗点的观众',
    goal: '用最少的强化让反差成立，不增加额外解释消解笑点。',
    aspects: ['9:16','16:9','1:1'],
    pacing: { shotSeconds: [1,4.5], rhythm: '设置预期略留停顿，破预期的那一拍干净切换，反应后再回到正常节奏。' },
    visualGrammar: ['建立普通情境→反差或动作→反应→可选短字提示。','只有当真实情绪需要时才做轻推或漫画式强调。','视觉风格相对克制，强颜色只出现在实际梗点。'],
    materialOrder: ['真表情、动作和口误素材','可确认的反差录屏','原创简笔插画和动效','可授权短拟音，不用无关热门音乐'],
    themeIds: ['high-energy','editorial-spectrum','modular-mint'],
    uses: [
      use('humor','反转时机准确、适合轻量强化',['varietyYellow','comic_radial','pop'],'只保留原反应和一小段自然沉默。'),
      use('comparison','两种预期或状态的真实差距',['comparison','od_editorial_accordion'],'直接并置两段画面，不补造虚假反应。'),
      use('opinion','一句吐槽或点题短句',['short','od_edu_kinetic'],'用普通字幕和合适的语音停顿来收尾。'),
    ],
    avoid: ['笑点前提前展示结论、重复强调同一梗。','用假截图、假反应、断章取义或贬损来制造反差。'],
    qa: ['按原语速观看，观众在正确一拍才发现反差。','无额外字幕版本仍可辨认真实笑点。','去掉音效后仍成立；音效不遮台词。'],
    references: [sources.oral,sources.camera],
  },
  {
    id: 'motion-showcase', titleZh: '代码动效展示 · 多样式策展', titleEn: 'Motion design showcase · Curated samples',
    summary: '为已有设计资源组织主题、节拍、真实案例与适当的快速更换，展示变化而非重复。',
    tags: ['代码视频','动效库','模板','展示','设计','策展','Vibe Motion'],
    audience: '关心资源选择、设计质量或实际效果的创作者',
    goal: '展示同类型不同候选以及在实际视频中的具体用途。',
    aspects: ['9:16','16:9','1:1'],
    pacing: { shotSeconds: [0.8,3.5], rhythm: '先按同类样式做短组快速换，跨类留足章节过渡；从同一可信文本或素材出发便于对照。' },
    visualGrammar: ['每组展示保持主题、字数和内容锚点相同，通过样式变化突出可选择性。','案例名称、用途、真实预览状态明确分隔；只展示已渲染可用资源。','局部动效短而有节制，展示字幕时至少完整呈现关键字。'],
    materialOrder: ['已有真实模板渲染与项目录屏','可编辑内置动效','自主实现的对照动效','用户已授权的案例输入'],
    themeIds: ['telemetry','editorial-ember','studio-violet'],
    uses: [
      use('comparison','同类动画、不同版式的并置预览',['od_editorial_triptych','od_editorial_case_grid','comparison'],'按相同素材顺序快速切换真实渲染片段。'),
      use('process','展示资源如何从选择到上时间线',['od_editorial_folder_index','od_product_journey','recording_focus','proof_board'],'用真实软件操作和结果画面。'),
      use('opinion','说明某类效果的应用价值',['od_editorial_type_frame','od_edu_kinetic','short'],'回到简洁的标签和实际片段。'),
    ],
    avoid: ['把示意卡当实际模板成片；已调研未迁移的模板称为内置。','为了节奏剪掉动画结果或让字幕无法阅读。'],
    qa: ['任一展示效果均有真实输出或明确候选标记；不虚报可用数量。','每个实际资源均可以从 MCP 入口按当前参数查得，不虚构 ID。','对照组保持输入相同；源文件、时长与画面结果可核验。'],
    references: [sources.oral,sources.workflow,'https://github.com/vibe-motion/remotion-code-motion-explainer'],
  },
  {
    id: 'tech-vibe-motion', titleZh: '科技叙事 · 连续动效主画面', titleEn: 'Tech storytelling · Continuous Vibe Motion',
    summary: '科技博主以动态视觉叙事为主、真人辅助；保留连续场景骨架，让概念、实证与结论在同一空间演进。',
    tags: ['科技博主','科技口播','Vibe Motion','连续场景','动态背景','少真人出镜','代码动画','故事化'],
    audience: '希望快速理解技术、产品和观点的短视频观众',
    goal: '让每个语义段落的主画面承担解释，真人仅在观点、情感、可信度、必要演示时承担表达。',
    aspects: ['9:16','16:9','1:1'],
    pacing: { shotSeconds: [2,6], rhythm: '按意群建立一组连续场景，通常跨三至六句；局部元素按重音进入，不逐句重置背景或返回真人。难读证据停留足够长；只在章节换世界。' },
    visualGrammar: ['建立统一舞台：原创纹理或黑色细网格、品牌色与固定空间坐标；背景缓慢漂移或视差，不用每帧抖动。','每个场景设计持久对象ID、相邻画面锚点及运动方向；用共享元素位移、缩放、穿越、形态变换或前景遮挡交接，禁止把淡入淡出当作连续场景。','真人全屏建议约10–20%，依据内容调整；可以只用无出镜的原声旁白，必要时小摄像框、自然表情或真实操作。不是每句话都要带人脸。','图形/动效作为主画面；真实录屏、文档、截图作为可信度证据，嵌入连续舞台而不是模拟其结果。保留读图空间与统一字幕，不照搬参考片人物或品牌视觉。'],
    materialOrder: ['真实可核实的录屏、截图、项目素材','可编辑 Vibe Motion / OpenDesign 动效与图形','自制连续场景代码与必要授权补镜','真人关键观点、表情和必要演示'],
    themeIds: ['signal-grid','telemetry','white-editorial','editorial-spectrum'],
    uses: [
      use('opinion','钩子或关键观点转化成视觉焦点',['od_vibe_fisheye_keywords','od_vibe_focus_spotlight','od_editorial_type_frame'],'保持舞台，使用单一关键词与局部焦点变化。'),
      use('process','语义递进、工具流程、分散素材归整',['od_vibe_continuous_world','od_vibe_cascade_steps','od_adu_card_assembly','od_vibe_relation_topology','od_vibe_chapter_ruler','od_vibe_review_grid','od_vibe_halftone_chapter'],'用同一组图形和真实名称持续变形，不为每一步新建独立卡。'),
      use('causality','解释技术关系与状态演化',['od_vibe_relation_topology','od_adu_semantic_portal','od_edu_causal'],'同一节点或连线在前后状态中保持身份。'),
      use('evidence','展示真实软件、代码、产品运行状态',['recording_focus','proof_board','rect'],'把授权的真实证据嵌入舞台；缺素材标待补而非伪造。'),
      use('comparison','同一尺度对照不同状态',['comparison','od_vibe_semantic_reorder','od_editorial_accordion'],'令同一对象跨状态移动，真实对照无素材时明确示意。'),
    ],
    avoid: ['频繁在全屏真人、陌生卡片、全屏真人之间跳切；把背景动起来但语义仍碎片化。','重复复制参考作者的角色、美术、署名、素材或音轨；为了图形而虚构真实演示。'],
    qa: ['记录真人全屏时长和比例；真人不是主画面时应能单靠视觉与字幕理解内容。','连续舞台跨句保留至少一个有意义的共享锚点；转场前/中/后抽帧确认轨迹、纹理和对象没有突跳。','每个视觉事件对应真实语义，证据与示意明确区分，主体和字幕无冲突。','成片真机尺寸审片，既有好效果不无故丢弃；口播音轨和字幕不随视觉改版重置。'],
    references: ['https://www.douyin.com/video/7723461406372434906','https://github.com/vibe-motion/remotion-code-motion-explainer',sources.workflow],
  },
] as const satisfies readonly VideoStyleCard[];

export type VideoStyleId = typeof VIDEO_STYLE_CARDS[number]['id'];

export function getVideoStyleCard(id: string): VideoStyleCard | undefined {
  return VIDEO_STYLE_CARDS.find(card => card.id === id);
}

/** Format one selected card for progressive-disclosure Agent retrieval. */
export function renderVideoStyleCardMarkdown(card: VideoStyleCard): string {
  return [
    '# '+card.titleZh+' / '+card.titleEn,
    card.summary, '受众：'+card.audience, '目的：'+card.goal,
    '建议画幅：'+card.aspects.join('、')+'；普通镜头参考 '+card.pacing.shotSeconds.join('–')+' 秒（非硬约束）。',
    '节奏原则：'+card.pacing.rhythm,
    '## 视觉语法',...card.visualGrammar.map(x=>'- '+x),
    '## 素材优先序',...card.materialOrder.map((x,i)=>(i+1)+'. '+x),
    '## 主题候选（非强制）',card.themeIds.join(', '),
    '## 条件化资源候选（先查询 get_editing_resource 核实参数、素材与前置条件）',
    ...card.uses.map(x=>'- '+x.intent+'：'+x.when+'；候选：'+x.resourceIds.join(', ')+'；不适合时：'+x.fallback),
    '## 克制与禁忌',...card.avoid.map(x=>'- '+x),
    '## 可观察的验收',...card.qa.map(x=>'- '+x),
    '## 参考阅读（独立归纳，非移植）',...card.references.map(x=>'- '+x),
  ].join('\n');
}
