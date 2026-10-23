# perf — 性能基线与复测工装

低配 PC 上「流畅」这件事必须用数字说话。这个目录是那条证据链：一个假时钟、
一个假 DOM，和**真实的** `src/` 模块，量出改造前后每个状态、每 60 虚拟秒到底
发生了多少次唤醒、多少次重绘、多少字节分配、多少字节常驻。

```
perf/
  README.md            本文件：怎么跑、指标定义、基线/改造后两栏
  harness.ts           假时钟（60Hz rAF 网格 + setTimeout 语义）、假 canvas、
                       模拟 surface、种子化 Math.random、Scheduler 替身
  schedule-bench.ts    调度：唤醒 / reducer 调用 / 真实重绘 / 分配（旧策略 vs 限期驱动）
  memory-bench.ts      内存：载入 / 解析 / 位图驻留预算
  run-baseline.sh      用 git archive 把某个 commit 抽到临时目录里跑（基线永不再变）
  AUDIT.md             独立审计（task-5）：逐帧 parity、端到端像素、行为差异、反模式、风险清单
  results/             实测输出（baseline-* 与 after-*）
```

## 怎么跑

```bash
pnpm perf                                                          # = schedule-bench（主指标）
node --expose-gc --experimental-strip-types perf/schedule-bench.ts  # + 可信的分配量
node --expose-gc --experimental-strip-types perf/memory-bench.ts    # + 精确驻留量
bash perf/run-baseline.sh                                          # 对固定 commit 复跑「改造前」两栏
```

`pnpm perf` 刻意就是冻结的那一行（不带 `--expose-gc`）；要看分配量请用上面第二条，
不带 gc 时 bench 会自己提示这两个数不可信。

两个 bench 都是纯 node：不用浏览器、不用测试框架、不写 `src/`。`perf/` 不在
`tsconfig` 的 `include` 里，也不进任何构建产物。

## 指标定义

| 指标 | 含义 | 为什么它是对的指标 |
|---|---|---|
| `wake` | tick 函数被调用的次数 | 旧策略 = 每个 rAF 帧一次（3599 次/60 秒/状态）。低配机上这就是主线程被占用的次数 |
| `reducer` | `stepPlayback` 调用次数 | 每次唤醒的纯计算成本 |
| `paint` | 通过 `sprite/dx/dy` 脏检查、真正 `clearRect + drawImage` 的次数 | **它才是「看得见的帧」**。新旧策略必须逐状态相等——少一次是掉帧，多一次是白画 |
| `parity` | 新旧两列 `paint` 是否相等 | 视觉零变化的机器判据 |
| `alloc` | 一次 sweep（24 状态 × 60 虚拟秒）的分配量估算 | 每个状态采一次堆、只累加正增量（见 §四）；确定性伴生指标是 reducer 调用次数 |
| `bitmap bytes` | `sprite.w × sprite.h × 4` | 预渲染位图的真实 backing-store 成本 |

「60 虚拟秒」= 假时钟从 0 推进到 60000ms，rAF 在 `1000/60` 的网格上（共 **3599**
次回调；最后一个网格点 60000.000000000005 > 60000 被排除，所以不是整 3600）。
随机源是种子化的 `mulberry32(0xc0ffee)`：旧策略与新策略消费随机数的**次数与顺序**
相同，两个时间线才可比。

## 一、调度：每状态 60 虚拟秒（@60fps）

基线 = `git archive 3deb1ff`（改造前 HEAD）+ 按冻结契约写的替身 Scheduler；
改造后 = 当前工作树的真实 `src/player/scheduler.ts`（task-1 落地后测得）。
完整输出见 `results/baseline-schedule.txt` / `results/after-schedule.txt`。
`after-*` 是本轮改造落地后的一轮；task-5 会重跑覆盖（数字预期不变——task-2 改的是
React 视图层，不进这两个工装）。

| state | 动作数 | cycle ms | wake 基线 | wake 改造后 | **paint 基线** | **paint 改造后** | parity | 唤醒下降 |
|---|---|---|---|---|---|---|---|---|
| idle | 25 | 1400-2200 | 3599 | 111 | 110 | 110 | ok | 96.9% |
| sleep | 4 | 2200-3400 | 3599 | 87 | 82 | 82 | ok | 97.6% |
| think | 4 | 1400-2200 | 3599 | 128 | 127 | 127 | ok | 96.4% |
| reasoning | 4 | 1400-2200 | 3599 | 128 | 127 | 127 | ok | 96.4% |
| preparing | 4 | 2200-2200 | 3599 | 111 | 110 | 110 | ok | 96.9% |
| stream | 4 | 1200-2200 | 3599 | 152 | 151 | 151 | ok | 95.8% |
| shell | 2 | 1200-1200 | 3599 | 201 | 200 | 200 | ok | 94.4% |
| read | 3 | 2200-2200 | 3599 | 111 | 110 | 110 | ok | 96.9% |
| search | 3 | 1200-2200 | 3599 | 129 | 128 | 128 | ok | 96.4% |
| write | 5 | 1200-2200 | 3599 | 132 | 131 | 131 | ok | 96.3% |
| web | 2 | 1400-2200 | 3599 | 134 | 133 | 133 | ok | 96.3% |
| agent | 2 | 2200-2200 | 3599 | 111 | 110 | 110 | ok | 96.9% |
| plan | 2 | 2200-2200 | 3599 | 111 | 110 | 110 | ok | 96.9% |
| deliver | 4 | 1200-2200 | 3599 | 121 | 120 | 120 | ok | 96.6% |
| tool | 4 | 1400-2200 | 3599 | 128 | 127 | 127 | ok | 96.4% |
| slow | 4 | 1200-2200 | 3599 | 128 | 127 | 127 | ok | 96.4% |
| multi | 5 | 2200-2200 | 3599 | 111 | 110 | 110 | ok | 96.9% |
| approval | 2 | 1200-2200 | 3599 | 140 | 139 | 139 | ok | 96.1% |
| question | 2 | 2000-2200 | 3599 | 117 | 115 | 115 | ok | 96.7% |
| planReview | 2 | 1200-2200 | 3599 | 140 | 139 | 139 | ok | 96.1% |
| error | 4 | 1200-2000 | 3599 | 142 | 140 | 140 | ok | 96.1% |
| done | 9 | 1200-2200 | 3599 | 154 | 153 | 153 | ok | 95.7% |
| petted | 5 | 1200-1200 | 3599 | 201 | 200 | 200 | ok | 94.4% |
| woken | 2 | 1200-3400 | 3599 | 111 | 110 | 110 | ok | 96.9% |
| **合计** | | | **86 376** | **3 139** | **3 109** | **3 109** | **24/24 ok** | **96.4%** |

读法：一秒钟的动画往往只换 2–3 帧，旧时钟却每 16.7ms 喊一次。改造后**唤醒次数
基本等于重绘次数**（`wake/paint` ≈ 1.01，多出来的那几次是首帧和 `maxSleepMs` 安全网），
而重绘次数一个不多、一个不少。

| 汇总指标 | 基线（HEAD，旧策略） | 改造后（限期驱动） | 变化 |
|---|---|---|---|
| 唤醒（24 状态 × 60s） | 86 376 | 3 139 | **−96.4%** |
| reducer 调用 | 86 376 | 3 139 | −96.4% |
| 真实重绘 | 3 109 | 3 109 | **0（不变）** |
| 一次 sweep 的分配量（估算，见 §四） | 5.6–6.9 MB | 3.4–3.9 MB | 约 −40%（扣除两列相同的工装构造成本后，主循环垃圾 2.4 MB → 0.2 MB） |
| hidden tab 唤醒 | 0 | 0 | 已有行为，不是本次收益 |

## 二、reduced-motion 守卫（一个差点漏掉的真实行为变化）

`prefers-reduced-motion` 下 `frameAt` 恒取首帧——**但动画本身仍在 roll**。60 虚拟秒里
有 **6–13 次可见变化**（换的是另一条动作的首帧，像素是不同的），而且每次 roll 会上报
动作 id（dock 靠它挑台词音区）。所以：

- 如果 `nextChangeMs` 在 reduced 下返回 `Infinity`（冻结契约文本的最初写法），这些
  变化会被**永久冻死**，roll 也不再发生 = 视觉与话语双重回归；
- 如果为了省唤醒而「跳过整个 hold」直接睡到 hold 结束，`advanceAnimation` 只在
  cycle 收尾才递减 `playsRemaining`，hold 会被拉长约 2×，roll 的节奏跟着变——**这也是
  真实的行为变化**（catalog 里 0 个单帧动作，所以它只在 reduced motion 下显形）。

最终规则（`timeline.ts` 与 `harness.ts` 的替身一致）：**统一在下一个 cycle 收尾唤醒**，
绝不跳过。

| | 旧策略（每帧） | 限期驱动 |
|---|---|---|
| reduced 下 60s 唤醒 | 3599 | 22–50 |
| reduced 下 60s 重绘 | 6–13 | **与旧策略逐状态相等** |
| verdict（24 状态） | — | **24/24 ok** |

这一节是守卫：任何状态下 `OLD paint != NEW paint`，bench 都会在这里打出 `FROZEN` 并
以非零码退出。基线快照与当前实现现在都报 0 frozen——两边的规则已经对齐。

## 三、内存与加载

完整输出见 `results/baseline-memory.txt` / `results/after-memory.txt`。

| 指标 | 基线（HEAD） | 改造后 | 说明 |
|---|---|---|---|
| `client.js` | 660 026 B / 606 994 字符 / gzip -9 ≈ 148 KB | **472 889 B / 429 110 字符 / gzip -9 124 979 B**（Lead 构建报 127 011 B，级别不同） | −28% 字节；606 994 是**字符**数，660 026 是字节数，两个都记 |
| `client.artwork.js`（按需 chunk） | 14 474 996 B（13.80 MiB）/ gzip -9 2 138 109 B | 不变（数据不 minify，构建 ≈107 ms） | Lead 记录的 2 267 255 B 是另一压缩级别 |
| `src/skin/catalog.ts` 源码 | 13.4 MB | 不变 | |
| catalog 模块求值 | 110–115 ms，heap **+37.6 MB**，其后累计 `heapUsed` ≈ 45.5 MB | 不变 | 「43 MB」是同量级的另一种测法 |
| catalog 结构 | 106 actions / 424 frames / 256 色 / 24 状态 | 不变 | |
| 一帧 sprite | **128 × 128**（= 64 KiB as RGBA） | 不变 | 160×160 是外层 canvas，`padX` 在 drawImage 时才加 |
| 全量解析（424 帧） | 28.9 ms（68.1 µs/帧） | 29.5 ms（69.6 µs/帧） | 未改动；一次会话一次，且是按需的（懒解析） |
| 解析保留（`Uint8Array` 1 B/px） | 6.63 MiB | 6.63 MiB | 真正的「像素常驻」 |
| **位图全缓存需求** | **26.5 MiB**（424 × 64 KiB，无上限 WeakMap → 不会自己释放） | 需求相同，但被 **8 MiB** 预算约束 | ⚠️ 不是 41.4 MB：41.4 MB 按 160×160 算，而 bitmap 是 sprite 尺寸 |
| 遍历全部 424 帧后驻留 | 26.5 MiB（无上限） | **8.00 MiB / 128 entries / 296 evictions** | 30% 的需求被真正驻留 |
| 一条 live 循环（5 状态 × 60 虚拟秒，641 次重绘） | 全部驻留 | **5.13 MiB / 82 entries / 0 evictions**（miss 82，都是冷启） | 预算内，**不抖动** |
| 单帧冷重建 | 21.9 µs | 22.4–23.3 µs | 与 22 µs 锚点一致：淘汰几乎免费 |

结论：位图预算是**有界**的，且这个界远大于任何一条真实循环的工作集——它掐掉的
是「工作台上百块画布全部常驻」这条路径，不是正常播放的缓存命中率。

## 四、方法学与限制

**它是怎么做到既快又可信的**

- 真实 `stepPlayback` + 真实 `resolveSkin` + 真实 `spriteBitmap`/`bitmapStats`，
  只有时钟、rAF、`document`、canvas 是假的。
- 模拟 surface 逐行照抄 `platform/surface.ts` 的 tick：同一个 `TickInput`、同一个
  `(sprite, dx, dy)` 三元组脏检查。`paint` 不是一个估算，是同一条判据跑出来的。
- 新策略优先用 `src/player/scheduler.ts` 的**真实**类；文件不存在时（基线快照）
  才退到 `harness.ts` 里的替身，替身逐条实现冻结契约。
- 种子化随机：两条时间线消费随机数的次数与顺序一致，才谈得上对比。

**它测不到什么（别拿这些数字过度解读）**

- 浏览器里的合成 / 光栅化 / GPU 上传、真实 vsync 抖动 —— 这里没有浏览器。
- **React 渲染**（task-2 的战场）：本工装不加载 React，所以「流式输出时的重渲染次数」
  不在这里量。task-2 的收益由 `test/selection.test.ts`（选择器只回原始值、facts 引用稳定）
  加代码审计来验证，这是本目录的一个已知覆盖缺口。
- GC 停顿：`alloc` 是垃圾**产生速率**，不是停顿时间。它是本目录**最不精确**的指标：
  单次 sweep 的堆增量会被 sweep 中发生的 GC 吃掉（甚至为负），所以改成「每个状态
  采一次、只累加正增量」，两列用同一套窗口才可比；5 次重复的中位数仍有 ±25% 的波动。
  确定性的伴生指标是 **reducer 调用次数**（86 376 → 3 139，少 27.5×）——每次调用在
  非 `out` 路径上至少分配一个结果对象，所以对象数按同一比例下降。
- 旧策略的 `paint` 是 60Hz 采样出来的：帧长都 ≥ 100ms，所以不漏帧；但 `cycleStart`
  会累积 ≤ 16.7ms 的相位漂移，因此新旧两套时钟的**绘制时刻**不会逐帧相等
  （帧序列与次数一致，见上表）。task-5 的 parity 测试必须按这个粒度写，
  否则会写成一个必然失败的测试。

## 五、复现基线

`bash perf/run-baseline.sh [ref]`（默认 `PERF_BASELINE_REF` 或 `3deb1ff`）会
`git archive` 那个 commit 到临时目录、把 `perf/*.ts` 拷进去再跑，
所以即使 `src/` 又变了，基线数字仍然可复现。输出落在 `perf/results/`。

## 六、独立审计结论（task-5）

三份证据，缺一不可：

1. **`pnpm test` 186/186 全绿（733ms）**，其中本轮新增 `test/perf-parity.test.ts` 8 例：
   真实 catalog 的 24 个状态 × 4 个种子 × {正常, reduced}，旧循环与限期时钟
   **帧序列完全一致**（时刻相差 ≤1 vsync）；端到端把真实 `clock.ts` + `scheduler.ts` +
   `surface.ts` + `bitmap.ts` 跑在假宿主上，逐帧比对**像素哈希 + 时刻 + 落点**；
   catalog 全量 424 帧的位图 RGBA 与独立推导逐字节相同。
2. **`pnpm perf` 24/24 parity**（上表）：唤醒 −96.4%，重绘 3109 → 3109（一个不多一个不少）。
3. **逐个文件的行为审计** + 反模式审计 + 风险清单：见 `AUDIT.md`。

审计发现的四条（详见 `AUDIT.md` §4）：

| # | 发现 | 严重度 | 状态 |
|---|---|---|---|
| 1 | `timeline.ts` 顶部注释仍写「可以睡过整个 hold」，与实现（绝不跳过）矛盾——错的那段在最显眼处 | 中（文档级，会误导后来的"修正"） | **建议 Lead 改注释** |
| 2 | `wakeAllTickers()` 零调用：关掉 reduced-motion 时，睡到 cycle 收尾的表面最多 3.4s 才恢复 | 低（真实，一行可修） | 建议在 `view/reduce-motion.ts` 的 `onChange` 里调用 |
| 3 | 浮点擦肩：1.0%（30/3139）的唤醒晚一个 vsync、无多余重绘 | 可忽略 | 已写成断言钉住 |
| 4 | `raster.ts` 复用一块 `ImageData`：后来者别在事后读 `ctx.lastImageData` | 工具提示 | 已在 `perf/harness.ts` 里按"put 当时快照"实现 |
