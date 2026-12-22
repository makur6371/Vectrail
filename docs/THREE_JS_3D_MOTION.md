# Vectrail 真三维动效（Three.js 运行时）

登记日期：2026-12-17
状态：已实现并验证

## 一、背景

抖音收藏里 `[16]`「如何搓出高审美的 Vibe motion 视频」与 `[22]`「零基础 AI 做动画终极教程」指向的核心能力是
**真三维 + 程序化纹理**。而 Code Motion 当时的 `cyber_holo` / `macro_3d` 只是 CSS 透视仿三维，
无法产生真实景深、镜面高光与遮挡关系——这就是「技术对、审美平」的根因之一。

## 二、实现

### 1. 运行时注入

- `scripts/build-three-runtime.mjs`：用 esbuild 把 `three` 打成 IIFE，产出 `resources/motion/three.iife.js`（约 1.72MB）。
  已挂进 `npm run build`，随 `npm run build` 自动执行。
- `src/main/engine/threeRuntime.ts`：
  - `buildThreePreloadJs()` 在 Code Motion 离屏窗口的 preload 里注入 `THREE` 全局。
  - `THREE_SCENE_HELPER_JS` 提供 `window.__vectrailThree.createStage({...})`，返回
    `{ THREE, renderer, scene, camera, canvas, add(obj), render(t), dispose() }`。
  - `THREE_BEAT_HELPER_JS` 提供 `window.__vectrailThreeBeat`（pulse/energy/phase/bpm），把音乐节拍接进三维动画。

### 2. 为什么必须走 preload

Code Motion 场景页面以 `file://` 加载，ES module 的 `import` 会被 CORS 拦截（实测模块加载失败）。
preload 在任何页面脚本之前执行，因此注入的全局 `THREE` 对场景代码始终可用。
**写自定义三维场景时不要用 `import`，直接用全局 `THREE`。**

### 3. 确定性时间模型

Code Motion 是逐帧 seek 渲染的，场景必须是时间的纯函数：

    window.__vectrailSeek = (t) => {
      // 用 t 推导所有动画状态
      stage.render(t);
    };

禁止使用 `requestAnimationFrame` / `performance.now()` / `Date.now()` / CSS keyframes 驱动动画状态，
否则同一时间点渲染出的帧会不一致。

### 4. 文字贴三维体

DOM 文字无法投影到网格上。正确做法是用 canvas 纹理：把字符串画到 2D canvas，生成 `CanvasTexture`，
设 `colorSpace = SRGBColorSpace`，作为 `map` 贴到平面上。

## 三、新增模板

| 模板 | 说明 |
| --- | --- |
| `holo_3d` | 多面体核心 + 线框壳 + 环面纽结 + 粒子云，随鼓点脉动，带故障抖动 |
| `depth_cards_3d` | 卡片沿深度递进退后，焦点卡片前推并吃到主光，文字走 canvas 贴图 |
| `macro_3d` | **已从 CSS 仿三维改为真三维**：一排立体牌，焦点行清晰、其余沉入暗部 |

模板总数由 18 增至 20。Agent 侧新增技能 `real-3d-motion`（`src/shared/skillsRegistry.ts`），
通过 `list_skills` / `get_skill` 暴露，说明如何用注入的 `THREE` 写场景。

## 四、验证

- 离屏渲染窗口实测可跑 WebGL2，拿到真实 GPU（ANGLE / NVIDIA GeForce RTX 3060），非软件渲染。
- `render_code_motion(template="holo_3d")` 渲染耗时约 19s（3s @ 30fps）。
- 端到端：渲染 → 落时间线 → `get_frame` 合成确认三维场景与 2D 包装正确同框。
- `tests/three-motion-scenes.test.ts`：对所有三维模板做 **JS 语法解析守卫**
  （曾因少一个右括号导致整场景静默变白片，现已被测试拦住）、断言使用真实几何与真实灯光，
  并禁止 `rAF` / 墙钟读取。
- `npm test`：12 个测试文件 / 63 个用例全部通过。

## 五、后续可做

- 程序化纹理（TSL / canvas 噪声贴图）目前只有 `CanvasTexture` 手绘路径，尚未接 TSL 节点材质。
- 物理（重力/碰撞）未接入，可复用 Three.js + 物理库为「掉落字」「弹入卡片」类包装提供底层。
- 音频侧仍是固定 SFX 库 + BPM 踩点，「视转音」（音频事件驱动画面）尚未实现。
