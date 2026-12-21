# AGENTS.md — Status Pet（鲸鱼娘）

DSH 客户端插件：作曲家 dock 最左边一只像素鲸鱼娘，**只演动画**（全身一张画，无文字）。
她的「台词」写在点击弹窗的液晶字幕上，随状态、真实上下文（`{file}` `{cmd}` `{secs}`…）、
事件、话题和心情变化。弹窗是个拓麻歌子：A 抚摸 / B 状态 / C 游戏（C 是主角为她本人的跑酷，
最高分持久化）。她还会在液晶地面上**走**（`behavior/roam.ts` 决策 + `platform/roam.ts` 位移）。
设置页换皮肤、改「每个状态播这套皮肤的哪些动作」。

| 层 | 位置 | 画什么 |
|---|---|---|
| Resident | dock 最左 | 128 px 全身像按 `RESIDENT_ZOOM = 1/8` → **20 CSS px 盒子**；盒子只透画布中间 `RESIDENT_CROP = 3/5`（画布实际 33.33 px），用 `smooth` 而非 `pixelated` |
| Peek | 点击弹窗 | 同一张画按 `LCD_ZOOM = 1/4` → 32 CSS px；游戏页自绘等大 canvas（`GAME.h` 高） |
| Workshop | 设置 → 宠物 | 皮肤卡；状态/动作两视图，缩略图 `LIVE_ZOOM = 1/2` → 80 CSS px |

## 命令

```bash
pnpm typecheck   # tsc --noEmit（src 与 test）
pnpm test        # node --experimental-strip-types --test test/*.test.ts（20 文件 / 247 例 / ~7s）
pnpm check       # 上面两个
pnpm build       # tsdown → client.js（~500 kB，gzip ~135 kB）+ client.artwork.js（~38 MB，差分打包帧，不压缩）
pnpm perf        # perf/ 工装（node + 注入时钟，跑真实 src/），不是门禁
```

改 `src/` → build → 刷新 DSH Web GUI。改 `package.json` / `cordis.patch.yml` → 重装 bundle。
测试是纯 node，**没有浏览器、没有测试框架、没有额外依赖**；能在 node 里验的必须进 `test/`。

## 目录

```
src/
  index.ts artwork.ts plugin.ts   入口：模块注册 / 素材 chunk / 插槽与对外面
  behavior/  纯域：facts(状态机) vocabulary discourse(话语引擎) line-pools
             context(台词变量) tool-catalog roam(走路策略) tuning
  labels/    en.ts zh.ts + lines/{en,zh}.ts（各 3192 条）+ index.ts(NS/LABELS)
  skin/      geometry pixels model library overrides storage tones registry
             documents resolve session walk validate catalog(37 MB 冻结素材，差分打包)
  player/    phrase(乐句) rotation timeline(纯 reducer) scheduler(限期时钟) sync(take 频道)
  platform/  deps clock visibility raster bitmap surface roam game theme
  view/      pet-canvas line line-scroll reduce-motion reaction seat
             dock/{pill,popup,record,anchor,sky,sky-clock} settings/*
  game/      engine(全部规则) hero(主角取帧) art(布景 ASCII) sky(天空布局与相位)
test/        20 个 *.test.ts，见 §测试地图
perf/        性能工装（不进构建、不写 src/）
tools/       reextract-artwork.mjs（从 preview/*.gif 重提 catalog；不进构建/测试）
```

依赖方向单向：`behavior ← skin ← player ← platform ← view ← 入口`。
**behavior / labels / skin / player 必须能在 Node 里 import**（无 DOM）；只有 `platform/`
碰 `window`/`canvas`/`rAF`，且 `platform/deps.ts` 是宿主依赖的唯一注入口。

## 运行方式

- 入口 `window.__ModuleLoader__.load({ id, factory })`，`factory` 里注入 deps、把
  `./client.artwork.js` 排到**首帧之后**（`requestIdleCallback` + rAF/`setTimeout` 兜底），
  返回 `{ inject: ['slots','locale'], skinTools, apply }`。
- chunk 未到时 registry 为空、画布空白；加载失败重试一次后 `console.warn`，**不许静默**
  （`.catch(() => {})` 是禁止的写法）。落地后 `installCatalog` 换 registry、重解析、广播，
  所有画布下一帧拿到像素。
- 插槽：`conversation.composer.dock`（id `status-pet`，order **−1000**，固定最左）；
  `settings.section`（order 30）。

## 硬约束（改之前先读）

这些都有测试钉住，不是风格偏好：

1. **单一来源的几何。** `FACE = {128, canvasH:160, baseY:16, padX:16, maxOffset:16}`；
   canvas 尺寸只能从 `skin/geometry.ts` 取，组件不许重写。`maxOffset === padX` 由测试重算。
2. **状态栏盒子恒为 `160 × 1/8 = 20` CSS px**，不随素材变。窗口是中间 3/5：角色本人
   （含手持物，±48 以内）一刀不切；实测 107 个动作里 **70 个**被切道具边，最狠 **16 px**
   （≈3.3 CSS px；60 帧采样比旧 4 帧多露出了动作中段，被切动作由 51 个增至 69 个，
   再加摔倒趴地变成 70 个，最狠一刀不变）。
   `test/artwork.test.ts` 钉住 `clipped ≤ 70`、`worst ≤ 16`、`widest > half`。
3. **弹窗是正方形 147 × 147。** 高度从 `GAME.h` 长出来，宽度由字幕框撑开；`POPUP_METRICS`
   （`platform/theme.ts`）是唯一出处，CSS 由它拼、`popupSize()` 复算，`test/game.test.ts`
   断言 `w === h` 且 `stageH === GAME.h`。**改 `GAME.h` 必须重解 `lineW`**（现在是 120）。
4. **面板不许因翻页/换行变尺寸**：舞台定高，信息页与游戏页都用 `visibility` 藏宠物而不是卸载
   （卸载会重绑 surface、动画从头来）。
5. **素材只有一张脸。** 每帧一个 `Drawing`（`art` 必填，就是整个 128 px 角色），
   `dx`/`dy` 是普通 sprite px（冻结目录 6295 帧全为 0）；`validateArtwork` 拒绝 `art` 里
   出现 `rows`/`prop` 以外的键。帧数 ≤ 60、`ms ∈ [50, 5000]`、每个状态 ≤ 64 个动作。
6. **弹窗只被 `createPortal` 卡住。** `POPUP_OK = !!createPortal && React.useState`，
   **绝不**依赖 primitives 的某个导出（0.2.2-alpha.2 删 `useAnchoredPosition` 就是这样把点击
   打死的）。定位与外点关闭是本插件自己的 `view/dock/anchor.ts`。`test/deps.test.ts` 钉住。
7. **选择器必须引用稳定。** `useChat` 是 store 订阅：只选 store 自己的子对象或原始值，
   不选 `legacy.partial`（每个 token 换身份），不订阅 `legacy.turnTimings`。派生值按输入
   身份 memo，否则流式时 dock 每 token 重渲染。
8. **改输入的人负责 `wake()`。** 限期时钟只认 deadline；状态 ref、皮肤事件、roam hold、
   `ResizeObserver` 改了输入就必须调 surface/驱动的 `wake()`，否则它会睡到本来该醒的时刻。
9. **文案契约。** zh/en 键集必须一致（3192 条台词 + UI 字典）；池 ↔ 字典双射；每条台词在
   **所有变量为空**时仍读得通（`VARS_FALLBACK` 补通用名词）；变量必须被渲染器认识。
   命令/URL 过 `redactSecrets`（`--token=`、`Bearer`、`api_key=`）；**截断不是隐私措施**。
10. **不要把台词绑到动作 id 上。** 池按状态分，动作只通过 `skin/tones.ts` 的五个音区收窄
    （107 个动作：calm 29 / bright 38 / busy 15 / formal 10 / worry 15）。
11. **旋转的台词不许进 live region。** 唯一的 `role="status"` 是 dock 里常驻的视觉隐藏节点，
    只说状态真话；弹窗 `aria-modal`、打开即聚焦、Esc 回焦到 pill。
12. **游戏的两条不变量由 `GAME` 推导，不靠手感**：间距（落地后还来得及再跳）与
    `passMargin`（每种仙人掌在 `speed0` 和 `speedMax` 下，"在障碍上方的时间 − 穿过去的时间"
    ≥ 150 ms）。改 `gravity`/`jumpV`/`speed*`/`gap*`/障碍盒都会让 `test/game.test.ts` 变红，
    这是设计。`GAME.playerW/H` 必须与 `heroFor()` 量出的盒子差 ≤ 1 px。
   回旋也有自己的不变量：只在下落越过半程后能按一次，顶点不得高于原地跳，落地才恢复；
   星星按 `STAR_ART` 量盒、摆在 `starTop()`，**站着够不到**；星星加分只进 `score`，
   速度与障碍权重只用跑程分（`distance × scorePerPx`），连击不能偷偷加速。
13. **布景尺寸从 ASCII 量出来**（`CACTUS_SIZE`/`STAR_SIZE`/`CLOUD_MAX_W`/`DIGIT_*`/`SUN_SIZE`/`MOON_SIZE`/`HILL_*_SIZE`），
    不许另写一份；同一类障碍的所有剪影共用一个碰撞盒（变化只在剪影）。
    `GAME.floor = GAME.h − 3`，`CLOUD_BAND` 下沿 = 她站着时的头顶 − 6。 天空那块
    （`game/sky.ts`）的布局用的就是这条云带和这条地平线；太阳/月亮按本机时间走弧
    （06:00–18:00 太阳、其余月亮），一天里每一分钟都得让开右上角的分数。

## 代码约定

- **相对导入必须带 `.ts`**（`allowImportingTsExtensions` + `verbatimModuleSyntax`），类型用
  `import type`。测试靠 Node 的 type stripping 跑，所以**不许用 `enum` / `namespace`**。
- `test/` 与 `src/` 一起过 `tsc --noEmit`；`perf/` 不在 `tsconfig` 的 `include` 里，也不进构建。
- 纯层（behavior/labels/skin/player/game）不许 import `platform/`、`view/`，也不许碰
  `window`/`document`/`Math.random`/`Date.now`——随机源与时刻一律作参数注入，这是它们能在
  node 里被测的唯一原因。
- 组件里的 hook 必须**无条件调用**：slot 少给一个 prop 时用形状一致的兜底对象（`seat.ts`
  的 `NO_SESSION`/`NO_STATUS`/`NO_CHAT`），让契约变更退化成"一只装饰宠物"，不是空白插槽。
- `skinTools`（`plugin.ts`）是对外的公开面，只放真的有人用的东西：名字、几何、存储、
  活体衣柜、两个 UI 组件。不加别名、不加 no-op 桩——测试直接 import 模块。
- 构建产物 `client.js` / `client.artwork.js` 写在包根，已被 `.gitignore`；`index.js` 是宿主
  那一半（空 `apply`），不要往里塞客户端代码。

## 皮肤与素材模型

```
Drawing = { rows: string[]; prop?: { x, y, rows } }
Frame   = { ms?, dx?, dy?, art: Drawing }
Action  = { id, name, origin?, frameMs, frames: Frame[] }
Artwork = { palette: string[]; actions: Action[]; states: { [state]: string[] } }
```

- 像素是两字符一格：`..` 透明，其余是调色板下标（0 号固定透明，1–255 是颜色，上限 256 槽）。
- 内置素材**冻结**：`src/skin/catalog.ts`（1 个皮肤、107 个动作、6295 帧：104 个 60 帧的 10 s
  动作 + 1 个 29 帧的 4.91 s 动作 + 手烘的 8 帧跑姿 `yuandi-zuozhuan-benpao` + 手烘的
  18 帧摔倒趴地 `yuandi-shuai-dao-pa-di`）就是源头。动作帧
  在文件里按**序列打包**（`skin/pixels.ts` 的 `packedFrames`）：第 0 帧是绝对 base64 游程编码，
  后续帧是逐行 span 差分的 base64；运行时仍是普通 `Frame[]`/`Drawing`：`rows` getter 需要时
  才展开，`spriteFor` 沿每个动作的共享游标直接解码成 `Uint8Array`。
- 播放**按源 GIF 原速**：每个 GIF 的帧延迟总和就是时长（10 s；垂头叹气 4.91 s），默认按 6 fps
  采样（half of 源 12 fps）→ 60 帧 × 167 ms（短动作 29 帧 × 169 ms）；`frameMs` 由源时长算出。
  调色板、动作 id、状态表与跑姿沿用冻结版本。重新提取：
  `node --experimental-strip-types tools/reextract-artwork.mjs <previewDir> [fps=6]`。
- 内置动作的帧按源 GIF 原速 6 fps 均匀采样（60 帧/10 s；短动作 29 帧）；
  `yuandi-zuozhuan-benpao` 是游戏跑姿，保留原来手工重烘 / 脚底对齐的 8 帧，不参与重采样；
  `yuandi-shuai-dao-pa-di` 是游戏死亡动画，取同一源 GIF 的源帧 53..70（绊倒 → 脸朝下 →
  闭眼趴稳），保留源速 83 ms/帧、脚底和跑姿对齐到同一行，也不参与重采样；
  游戏里跳跃取 `beixiayitiao-zhamao` 的第 15 帧（源 30 帧）保持原来的离地姿势。
- 乐句是**正向放一遍**（0→…→N−1，不再倒放）：源 GIF 首尾无缝，乐句后的停顿/换场停在帧 0；
  状态中途切换的退场按 `outroMaxSteps=12` 等距抽样倒回帧 0（不会因为 60 帧拖 8 秒）。
- 读取链：`documentOf(name)`（catalog + 用户 assignment 差异，按 store 修订 memo）→
  `resolveSkin()`（按 Artwork 身份 memo）→ `session.activeSkin()/bestSkin()`（同一份解析，
  两层直播层画的是同一个东西）→ `platform/surface.ts`。
- `applyDiff` 只接受已知状态与已知动作 id，空列表 = 跟随 idle；`idle` 永远有回退，不会白屏。

## 弹窗与游戏

- 页面：`pet`（宠物页，允许走路）/ `status`（真话 + 在演的动作名）/ `game`。
  三键 A/B/C 固定顺序；面板整体也是一个抚摸按钮，键要 `stopPropagation`。
- 字幕框**定宽**（`POPUP_LINE_W`，`min(120px, 50vw)`），长句在框内滚一趟
  （`view/line-scroll.ts`：34 px/s、两端各停 12%、周期夹在 3–20 s）。位移终点是 CSS 表达式
  `translateX(min(0px, calc(var(--status-pet-line-w) - 100%)))`，**不是 JS 算的数**。
  减少动态时退化成省略号，同一个框。
- 游戏：规则全在 `game/engine.ts`（无 DOM/时钟/`Math.random`，随机源与时刻入参）；主角从
  **当前皮肤的动作库**取（跑姿整组 2–8 帧，起跳/滞空也继续演跑姿、不切另一套跳姿；
  死亡动画整组 18 帧；量包围盒后裁到盒子。 碰撞盒取跑和参考跳帧的并集，死亡趴姿比站着宽
  但不参与碰撞），`platform/game.ts`
  在逻辑像素上水平镜像（素材朝左，她朝右跑），backing store ×4、透明底、整数像素。
  一颗键管开局/跳/回旋/重开（Space / ↑ / W / 点屏）；起跳后下落越过半程再按一次是
  弱一档的「回旋」，一次起跳只有一次，顶点不越过原地跳。 障碍上方按
  `GAME.starChance` 挂星星，吃到连击从 1 到 5（每颗 5×连击，漏一颗清零），分数 =
  跑程分 + 星星加分；**焦点在输入框里时一个键都不吃**。
  只有 `run` 阶段每帧唤醒；`ready` 按 `GAME.readyFrameMs`（70 ms）慢拍换跑姿，只动
  视觉里程（`readyTravel`）不推进世界；`over` 先按死亡动画自己的 `frameMs`（83 ms）把
  "绊倒 → 趴地"演完，之后才用 `Infinity` 睡到下一次按键。 翻走
  即销毁，回来是新一局。 开局等待时她就在原地跑，按下开始把相位交给 `runPoseOffset`，
  不冻在第一帧、也不因为开局跳一下。
  节奏来自 `firstSpawnPx 70`、`gapBase 80 + speed×0.62 + [0,28]`（开局约 1.4 s 一株，
  最高速约 1.1 s 一株，两条跳跃不变量仍由 `test/game.test.ts` 复算）；速度
  `speedGain 3` 到 2000 跑程分才封顶，`obstacleWeights` 让开局以单株为主、跑远了
  双株/三株才多起来。
- 走路：`behavior/roam.ts` 是 `rest → walk → rest` 纯策略（目标 ≥ `minTravelPx`，会转身，
  按到达或截止结束，`dt` 夹 `maxStepMs`）；`platform/roam.ts` 只写整数 px 的 `translateX`
  （+ `scaleX(-1)` 转身），量一次宽度、`ResizeObserver` 重量，`hold`/减少动态时**冻结在原地**。
  没有可走的动作就**不走**（宁可站着也不滑行）。字幕始终归 dock。
- **天空**（`view/dock/sky.ts`）：舞台里一直铺着一层布景 —— 太阳/月亮、两道山脊、云
  （位置与节奏在 `game/sky.ts`，图是 `game/art.ts` 的像素行经 `platform/sky.ts` 烘成的
  SVG data URI）。 它是一条 DOM 层，**不是**一条 ticker：位移只碰 `transform`、呼吸只碰
  `opacity`，全程在合成器上，主线程一帧都不碰；`prefers-reduced-motion` 里整层
  `animation:none`，停在 `left/top` 那个静止构图。 **三页共用这一层**：游戏页不再自己画云
  （引擎的 `clouds` 已经删掉），翻页时 DOM 不动、动画不重来 —— 云接着飘，不是重置后再动。
  只有信息页把它压到 14% 给字让路（`.info:not(.game)`）。
   **太阳/月亮按电脑的本地钟走**：06:00–18:00 是太阳，其余 12 小时是月亮（`skyOrbAtMinutes`）；
   两者共用同一道弧 —— 从左缘升起到中点最高、右缘落下（`SKY_ARC`），右半边压到分数带以下。
   挂载后每分钟按 `Date.now()` 重算一次位置（`SKY_ORB_REFRESH_MS`，卸载时清掉定时器，
   不是逐帧表）；`skyMinutesAt` 读的是 `getHours()` 那套本地时间，不是 UTC。
   **云会真的挡住太阳/月亮**：每朵云另有一份同相位的「云影」（`view/dock/sky.ts`）——
   `silhouetteUrl` 的实心剪影当 mask，底是 `SCREEN_BG`（和液晶同一条渐变，按整块屏的
   `SCREEN_H` 铺，`background-position` 用 `SCREEN_PAD_Y + cloud.y` 对齐），盖在 orb 上
   把那一格涂回干净的屏色，然后再由那朵半透明的墨云压上去。 不能用 `mix-blend-mode`
   （CSS 没有 `destination-out` 这个值），也不能拿 0.431 alpha 的云墨当 mask。
   弹窗关着时这一层整个卸载，**没有后台时钟**；第一次打开的时刻记进 `sky.since`，再开用
   `now - since` 折成负 `animation-delay`（`game/sky.ts` 的 `skyPhaseDelay`），所以云/山/
   太阳/月亮接的是"如果一直飘着"该到的相位，而不是第一帧（`view/dock/sky-clock.ts`）。

## 文案与话语引擎

- 文本分两种：**status**（真话：tooltip / `aria-label` / live region，24 个状态名 + `toolNamed`）
  和 **line**（voice：只在弹窗字幕显示）。dock 拥有 line 并把它当 prop 交给弹窗，一份轮换。
- 台词五层（每语言 3192 条）：状态池 2105、桥接 527（101 个 `from>to`）、填充词 200、
  事件 240（10 种事实/UI 边沿）、话题 120（3 种）。结构在 `behavior/line-pools.ts`，词条在
  `labels/lines/{zh,en}.ts`。
- `stepDiscourse` 是纯函数、表与随机源可注入。优先级固定：**事件 → 状态切换（桥接）→
  话题边沿 → 填充词 → 序列续句 → 状态池**。序列（2–4 句）必须说完；填充词**不打断**序列记忆。
- 节奏：基础 7–9.5 s，同一状态里逐级 ×1.5/×2/×2.5、封顶 ×3（→ 21–28.5 s）；成串最多 3 拍、
  25% 概率紧跟一拍；减少动态时停止轮换。**没有空白拍**。
- 两种边沿走**两个独立序号**（`view/line.ts` 的 `freshEdges`），共用会重放旧边沿。
- 改文案：两个语言文件同改 + 在 `line-pools.ts` 挂 id（+ 必要时 `tones.ts` 打音区），
  然后 `pnpm test`。词条缺对应、池里不可达、占位符渲染不了都会红。

## 存储

`localStorage['status-pet:skin']`，schema 1，就这些：

```json
{ "v": 1, "skin": "whale-chan",
  "assignments": { "whale-chan": { "tool": ["xie-daima"] } },
  "game": { "best": 42 },
  "sky": { "since": 1730000000000 } }
```

写入是**合并 patch**，同步落盘，解析按原始文本 memo（下游缓存按对象身份）。旧文档里的
`dockText` / `dockLineWidth` / `care` 已无意义：不读、不删、无害。最高分只在破纪录时写
（`sanitizeBest`：整数 0..99999，否则当没记过）。 `sky.since` 是天空第一次出现那一刻的
epoch ms —— 不是设置，也不是在后台计数：弹窗关着时动画整个卸载，再开时只拿它算相位
（`view/dock/sky-clock.ts`；坏值/未来时间当作没记过）。素材永不入存储，只存 id。

## 性能机制（改播放/渲染前必读）

- **限期时钟**（`player/scheduler.ts` + `platform/clock.ts`）：ticker 返回"下次何时需要我"，
  `Infinity` = 睡到 `wake()`；≤ 16 ms 用 rAF 贴 vsync，更远用一个 `setTimeout`；
  `maxSleepMs = 1000` 是漏唤醒安全网。隐藏页不武装任何东西，恢复后**一帧内**补齐；
  抛错的 ticker 报一次然后被停用。实测 24 状态 × 60 虚拟秒（60 帧原速素材/正向乐句）：
  唤醒 **86376 → 9005（−89.6%）**，绘制帧逐帧一致（`test/clock.test.ts`、`test/perf-parity.test.ts`）。
- **可见性闸**：一个 `IntersectionObserver` 管所有画布，离屏（320 px 预热边距）直接脱离时钟，
  不是"进来了再早退"。
- **Surface**：皮肤每次变更解析一次（不是每帧）；脏检查看 sprite 身份与 `dx/dy`；
  `clearRect` 只清前后两块的并集；一次 `drawImage`。`getContext('2d')` 处处设防（拿不到就
  空白，不抛）。预览画布挂载时 backing store 是 **1×1**，首帧绘制时才分配（`deferBacking`，
  挂载时定死，不跟 `lead/follow` 变）。
- **位图 LRU** 8 MiB 预算，重建约 20 µs，所以淘汰免费。
- **减少动态**只有一个共享查询（`view/reduce-motion.ts`），翻转时 `wakeAllTickers()`。
- **take 频道**：dock 发布 `{动作 id, 帧号}`，弹窗镜像；`STALE_MS = 2000`，跟随方
  `LEAD_CHECK_MS = 200`。复用的对象，同步消费，不分配。
- 1:1 像素板是**一块 canvas + CSS 网格线**（`--status-pet-grid-n`），不是 16384 个 div。
- 设置页两栏共用一个旋钮 `--status-pet-scroll-h`（44vh/360px；窄容器 38vh/300px）。

## 测试地图

`pnpm test` 是唯一门禁（纯 node）。分组：

| 文件 | 守什么 |
|---|---|
| `facts` | 22 个状态都可达、优先级、DSH 未文档化形状的守卫、事实边沿顺序 |
| `labels` `lines` `pools` | 双语对称、池↔字典双射、无不可达、占位符可渲染、变量全空仍成句、脱敏 |
| `discourse` | 无空白拍、抽取 id 属于池、近期窗口、序列跨填充词续完、事件优先、心情、减少动态 |
| `artwork` | `validateArtwork` 全目录、音区全覆盖、无孤儿动作、解析全性与 memo、Resident 裁切量级 |
| `skin` | 像素编解码、几何钉、assignment 清洗、库规则、存储身份与拒写 |
| `player` `scroll` | 乐句正向放一遍原速帧、纯 reducer、`planScroll` 终点与 CSS 表达式一致 |
| `clock` `perf-parity` | 与旧每帧循环逐帧一致、只有到期才叫醒、隐藏页不武装、端到端像素 |
| `surface` `bitmap` | 脏矩形等价全清、1×1 延迟分配、LRU 预算与命中 |
| `selection` | 300 个 token 不动 dock 的订阅、facts/tools 身份复用 |
| `roam` | 不越界（含 NaN/Infinity/60 种子）、会转身会到站、帧率无关、时钟跳变不瞬移 |
| `game` `game-driver` | 跳得起/落得下、两条不变量、回旋顶点与一次限制、星星碰撞/连击/加分、间距与生成节奏、难度权重与速度曲线、碰撞内缩、帧率无关、同种子同局、最高分只增；驱动层真的画了人/分数/星星、ready 原地跑换帧、撞死后演完摔倒趴地再睡、布景比例、一键三用 |
| `sky` | 太阳/月亮/山的盒子从 ASCII 量、太阳/月亮的弧按本地钟（06:00–18:00 太阳，其余月亮）走且 1440 分钟都不压分数、云在 `CLOUD_BAND` 里、山脊可平铺并踩在 `GAME.floor` 上、SVG 宽高与两种墨、云的实心剪影 mask 与屏同底色的云影（`SCREEN_BG`/`SCREEN_H`，一整天不压分数）、天空的 CSS 关键帧只碰 transform/opacity 且减少动态时全关、鸟已撤掉；相位锚点只存一次，重开时用 elapsed 补算负 delay |
| `anchor` `deps` | 上下翻转/夹取/NaN 不进 style、portal 面板算"里面"；`POPUP_OK` 只认 `createPortal` |

浏览器才验得到的：真实 `IntersectionObserver`、真实合成器、dock 行高与设置页布局有没有动。

## 常见改动

**加皮肤**：`skin/catalog.ts` 加 `Artwork` → `registry.ts` 的 `BUILTIN_SKINS` →
两个语言文件加 `settings.skin.<name>` → `skin/tones.ts` 给每个动作打音区 → `pnpm check`。

**加状态**：先找到**真实信号**（没有信号的会先被 `facts.test.ts` 判死）→
`vocabulary.ts`（`PetState`/`STATES`/`STATE_NAMES`）→ `facts.ts` 的 `deriveState` 分支
（工具类再加 `tool-catalog.ts` 一行）→ 两个语言文件加台词并在 `line-pools.ts` 挂 id →
`catalog.ts` 状态表给动作（每个动作至少属于一个状态、每个状态至少有一个动作）→
`settings.hint.<state>` 与状态标签 → `pnpm check`。

## 手工验收（node 测不到的部分）

1. dock 最左、只有动画无文字；行高不变，悬停有 tooltip、聚焦有焦点环。
2. 点击 → 绿色液晶 + 字幕 + 三键；面板 147×147，翻页不改变尺寸；A 抚摸出爱心且字幕同步；
   B 显示真话与「在演：<动作名>」；Esc/外点关闭并回焦。
3. C 游戏：一打开她就在**原地跑**（还没按开局，不能自动开始）；按下后脚步接上继续跑；
   开局一秒内第一株仙人掌就进来，之后约 1.2–1.5 s 一株；
   跳得过高矮仙人掌（起跳/滞空仍演奔跑动画，不切另一套跳姿）；下落越过半程再按能回旋一次；
   接近顶点能吃到星星，左上角出现星 + 连击数，
   漏一颗消失，分数加 5/10/…/25；撞死后她绊倒、脸朝下趴到地上（约 1.5 s 演完停在趴姿），
   分数与最高分可见；重开正常；
   重载后最高分还在；游戏页开着时在输入框打字不会让她跳。
4. 发一条消息：think → reasoning → preparing → 工具态（shell/read/search/write）→ stream →
   done → sleep；单步超过 45 s 自动转 `slow`。
5. 设置页：皮肤卡 → 状态/动作；24 行状态栏在**自己的滚动框**里滚，页面不跳；动作视图只读。
6. 改分配 → dock 与弹窗立刻换动作；重载后保留。
7. 台词：read 报文件名、shell 报命令、search 报模式、slow 报秒数；7–9.5 s 换一句且不复读；
   长句在框内滚一趟；状态切换会先接上一句（桥接）；序列会说完；同状态久了变稀（最多 ×3）。
8. 走路：打开弹窗 0.7–2.2 s 后她会走第一段（之后每 3.5–9.5 s 歇一次），会转身，面板不跟着动；
   中途摸她/翻 B 就停在原地，之后从原地继续；睡着不走；减少动态下永远居中。
9. 天空：弹窗里能看到太阳/月亮、两道山脊、缓缓飘过的云；**白天（06:00–18:00）是太阳、
   其余时间是月亮**，位置按电脑本地钟沿同一条弧从左走到右（改系统时间或等过整点看它换）；
   一整天都不压右上角分数；云飘过太阳/月亮时，**那一块会被云盖掉**（看得出是被云的
   剪影咬掉，不是整轮一起变淡）。 **翻到游戏页，同一片天接着动**（云不重置、不消失）；
   信息页它们淡到几乎看不见；系统开「减少动态」时整片天**静止**（位置仍按时间对）；
   面板仍是 147×147，翻页不变。 关掉弹窗过一会儿再开（或刷新页面再开），
   云/山/太阳/月亮从它"如果一直飘着"的相位接着走，不是回到第一帧。
