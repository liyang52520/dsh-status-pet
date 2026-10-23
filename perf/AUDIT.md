# 独立审计（task-5）— 性能改造的行为不变性

审计人：perf-verify（独立于三名实现者）。范围：本轮全部 `src/` 改动 + `tsdown.config.ts`。
方法：**读 diff + 端到端测量 + 全量像素比对**，不依赖实现者自己的测试结论。

```
pnpm typecheck   ✅ 0 error
pnpm test        ✅ 186/186，733ms（本轮新增 8 例：test/perf-parity.test.ts）
pnpm perf        ✅ 24/24 parity，退出码 0
pnpm build       → 由 Lead 执行（我按要求不写 client.js）
```

原始数据：`perf/results/{baseline,after}-{schedule,memory}.txt`。

---

## 1. 逐帧 parity（真实 catalog，不是合成动画）

`test/perf-parity.test.ts` 把**旧循环（每 vsync 调一次）**与**限期时钟**放在同一台假
时钟（浮点 60Hz 网格，`1000/60`）上，对**真实 catalog 的 24 个状态 × 4 个种子 ×
{正常, reduced}** 跑 60 虚拟秒，逐帧比对：

| 断言 | 结果 |
|---|---|
| 帧序列（sprite 身份 + dx/dy）完全一致 | **24/24 状态 × 4 种子 × 2 模式全部一致** |
| 每帧出现时刻相差 ≤ 1 vsync | 一致（正常模式下多为 1 ULP 级浮点差；reduced 下最多 1 个网格步） |
| 唤醒次数 ≤ 重绘次数 + 10% | ✅（实测 +1%~+6%，见 §4.3 浮点擦肩） |
| 唤醒次数 < 旧策略的 1/10 | ✅ 全部状态 |
| 长 cycle（idle/sleep）限期时钟的**圈数 ≥ 旧循环** | ✅ 全部状态 |
| reduced 下可见变化与旧策略逐帧一致，且 > 1 次 | ✅（每状态 6–13 次） |

「浮点擦肩」：限期时钟的到期时刻是 `now + (total - elapsed)`，浮点上可能比真正的
cycle 收尾早一个 ULP。那一次 tick 看不到 wrap（画面不变），`nextChangeMs` 回一个
亚毫秒值，调度器退回 rAF 网格，在下一个网格点收尾。实测 **30/3139 次唤醒（1.0%）**，
代价 ≤ 16.7ms 延迟、零多余重绘。已写成断言（< 10%）钉住，见 §4.3。

## 2. 端到端：真实 surface 画出的**像素**

比「模拟 surface 是否忠实」更硬的一层：把真实的 `platform/clock.ts` +
`player/scheduler.ts` + `platform/surface.ts` + `platform/bitmap.ts` 跑在假宿主
（rAF/setTimeout/performance/document 全注入）上，用真实 catalog 跑 60 虚拟秒，
逐帧比对 **像素哈希 + 时刻 + 落点**与参考驱动：

| 状态 | 重绘帧数 | 像素 | 时刻 | 落点 (x,y) |
|---|---|---|---|---|
| idle | 110 | 逐帧相同 | 逐帧相同（≤1e-6 ms） | 逐帧相同 |
| shell | 200 | 同上 | 同上 | 同上 |
| sleep | 82 | 同上 | 同上 | 同上 |

另外，**catalog 全量 424 帧**的位图 RGBA 与一份独立推导（`sprite.px` + palette）逐字节
相同 —— 覆盖 `platform/raster.ts` 本轮改成「复用一块 ImageData」的那条路径。

## 3. 逐文件行为审计（重点：改前会做、改后不会做）

| 文件 | 改了什么 | 行为差异判定 |
|---|---|---|
| `player/scheduler.ts`（新） | 限期调度 | 新增，无旧行为 |
| `player/timeline.ts` | `out` 复用、`nextChangeMs`、`locateFrame` 取代 `frameAt` | 帧选择逐字节等价（§1/§2 实证）。`nextChangeMs` 是新信息，不改变画面。**顶部注释有一处与实现矛盾，见 §4.1** |
| `player/sync.ts` | `leadTake` 返回模块级复用对象 | 唯一调用方是 `surface.ts` 的 tick，同步消费后不再持有（已核对全部调用点）。行为不变 |
| `player/rotation.ts` | 仅注释 | 无 |
| `skin/resolve.ts` | `starts` 帧起点表；`animationOf` 由 `.map` 改循环 | 输出等价（同一 totalMs / 同一 sprite 身份）。`frameStartsOf` 惰性补写 `starts/totalMs`，幂等 |
| `platform/clock.ts` | 每帧 rAF 循环 → `Scheduler` 薄适配 | 唤醒时机是本次改造的目的；`tickerCount()` 语义不变；隐藏/恢复语义不变（恢复只补一 tick，reducer 按时间推进，不丢帧）。**reduced-motion 翻转不再有人唤醒，见 §4.2** |
| `platform/surface.ts` | `nextChangeMs`、状态表缓存、**脏矩形** clearRect、1×1 延迟分配、`SurfaceHandle.wake()`、follow 封顶 200ms | 画面等价（§2 像素实证）。新行为：预览画布挂载时 backing store 是 1×1，首次真要画时分配 —— CSS 盒子不变、未画时不可见，故无视觉差异 |
| `platform/roam.ts` | tick 返回到期时间；ResizeObserver 里 `wake()`；返回 `RoamHandle` | 暂停语义不变（hold 原地冻结、reduced 回正中）；只改唤醒节奏。`hold` 翻转由 popup 的 wake 通知，另有 400ms 兜底 |
| `platform/bitmap.ts` | 无上限 WeakMap → 8 MiB 字节预算 LRU + `release()` + `bitmapStats()` | 位图内容不变（重建是确定性的），只是可能被淘汰后重建。淘汰列表与预算内驻留实测见 README |
| `platform/raster.ts` | 复用一块 ImageData；按 sprite 尺寸裁剪 `putImageData` | 像素逐字节不变（424 帧全量验证）。注意 `release()`/复用带来的「引用即活缓冲」特性，见 §4.4 |
| `platform/visibility.ts` | 仅注释（热路径本来就无分配） | 无 |
| `platform/theme.ts` | `contain:strict`（resident）/`contain:layout paint`（行、缩略图格子） | 已核对：被 contain 的元素里没有任何绝对定位后代会改变包含块（`.status-pet-combo-pop` 的父是 `.status-pet-combo`，不是被 contain 的 `.status-pet-row`）；resident 的尺寸由 pill.ts 内联写死 20px，`contain:size` 不会塌缩 |
| `plugin.ts` | artwork chunk 改为首帧后/空闲时加载 | 新行为：宠物**更久保持空白**（rIC 路径最坏 2.5s，rAF 路径最坏 1s，无 rAF 立即）。这是刻意的取舍，不是回归，但要写进交付说明 |
| `tsdown.config.ts` | client.js minify，artwork 不 minify | 仅产物体积 |
| `view/pet-canvas.ts` | 状态变化时 `wake()`；预览画布延迟 backing | 状态变化仍然是**立即**生效的（wake 就是为此）。行为不变 |
| `view/seat.ts` | 选择器只回原始值；派生 facts/tools/pending 做内容签名 memo；`now` 只在有带时间的运行调用时参与派生 | 事实内容不变。`facts.now` 的全部消费点只有两处，且都被 `typeof first.time === 'number'` 守着（`facts.ts:108`、`context.ts:192`），与 `needsNow` 的条件完全相同 —— 独立核对通过 |
| `view/dock/popup.ts` | roam 句柄 ref + 暂停翻转时 `wake()` | 行为不变（唤醒路径不做布局读） |

## 4. 发现

### 4.1 `timeline.ts` 顶部注释与实现矛盾（**建议修**，中等风险）

文件头仍然写着：

> a one-frame animation (or any animation under reduced motion …) → … **and we may sleep
> through the whole hold**, because `advanceAnimation` provably keeps the same animation
> while it still owes plays

而实现（以及 `nextChangeMsOf` 上方那段注释）明确**不跳过 hold**，理由正是「睡过中间的
wrap 会让 `playsRemaining` 少递减、hold 被拉长约 2×，动作上报/台词音区节奏跟着变」——
这是本轮实测抓到的真 bug。两段注释现在互相打架，而**错的那段在文件最显眼的位置**。
下一次有人「按文档修正实现」就会把这个 bug 带回来，且它只在 reduced-motion 下显形
（catalog 里 0 个单帧动作）。建议：删掉那半句，改成「按下一个 cycle 收尾唤醒，绝不跳过 hold」。

### 4.2 reduced-motion 翻转不再唤醒时钟（**建议修**，低风险但真实）

`view/reduce-motion.ts` 的 `onChange` 只写 `REDUCED.current`，没有任何唤醒；而
`platform/clock.ts` 导出的 `wakeAllTickers()` **全仓库零调用**。

后果：用户把「减少动态」**关掉**时，已经睡到 cycle 收尾的表面最多要等**一个 cycle
（1.2–3.4s）**才会重新动起来（打开时最多等一个帧边界 ≤550ms）。改造前是下一帧就生效。
建议：在 `onChange` 里调用 `wakeAllTickers()`（导出就是为这个准备的，一行）。

### 4.3 浮点擦肩：1.0% 的唤醒晚一个 vsync（可接受，已量化）

见 §1。若想顺手消掉：`nextChangeMsOf` 里 `return delay > 0 ? delay : 0` 可以改成
返回 `delay + 1e-6`（或让 `stepPlayback` 用 `elapsed >= total - 1e-9` 判 wrap）。
收益：唤醒再少约 1%，且不再有 ≤16.7ms 的边界延迟。**不是缺陷**，不改也行。

### 4.4 工具提示：`raster.ts` 复用一块 ImageData（无缺陷，给后来者）

`blitFast` 现在复用同一个 `ImageData`，所以任何「记下 `ctx.lastImageData` 之后再读」
的测试/探针读到的是**最近一次构建**的像素，而不是那张画布的像素。我自己第一版
recorder 就被它骗过一次（出现过一次假的"像素不一致"）。`test/surface.test.ts` 用的是
fillRect 假上下文（不经过这条路），所以没踩到；`test/perf-parity.test.ts` 改成在
`putImageData` 当时就把哈希快照下来。以后写位图相关的断言请照此办理。

## 5. 反模式审计（「没有发现」也是结论）

| 项 | 结论 | 证据 |
|---|---|---|
| **每帧分配**（正常路径） | 无（稳态零分配） | surface 复用 `tickInput`/`tickResult`；`publish`/`leadTake` 复用模块级对象；clock 的 ticker 迭代是快照数组（只在集合变化时重建）；scheduler 的到期判断不建数组。**残留**：`platform/roam.ts` 的 tick 每帧新建一个 `{now, span, random}` 入参对象（仅走路时约 60/s，弹窗打开期间），可忽略 |
| **布局抖动** | 无 | 全仓库同步布局读只有两处：`platform/roam.ts` 的 `remeasure()`（挂载 + ResizeObserver）与 `view/line-scroll.ts` 的 `planScroll` 测量（按「台词 + 几何」记号，即每 7–9.5s 一次）。都不在任何每帧路径上 |
| **未加 contain 的大面积重绘** | 已处理 | resident `contain:strict`；库行/选择器行/缩略图格子 `contain:layout paint`；已核对没有绝对定位后代被牵连 |
| **无上限缓存** | 位图已上预算；其余按 catalog 有界 | `bitmap.ts` 8 MiB 硬预算（实测遍历全 catalog 驻留 8.00 MiB / 128 entries）；`SPRITES`/`RESOLVED`/`USAGE`/`COLOUR_LUT` 是 WeakMap 且键是冻结 catalog（上限 106 动作 / 424 帧 ≈ 6.6 MiB Uint8Array，这是「解析后的像素」本身的成本，不是缓存膨胀）；`BLANKS` 是 Map 但键来自皮肤名（实际 1 个） |
| **rAF 空转** | 无 | 全仓库只剩 `platform/clock.ts` 一处 rAF（+ plugin 的延迟加载）；调度器只在「最早到期 ≤ 16ms」时武装 rAF，否则 setTimer；离屏画布整个从时钟摘除；隐藏标签页不武装。稳态唤醒 ≈ 真实重绘（86 376 → 3 139） |
| **store 订阅粒度** | 合格 | `useChat` 选 `legacy.runningCalls`（store 自己的子对象）与「最后一个 block 的 kind」**原始值**，从不选 `legacy.partial`；`useSession`/`useSessionStatus` 全回原始值；`useLine` 的依赖列表全是原始值 + ref（已逐项核对） |
| **每帧字符串拼接 / CJK** | 无 | tick 路径不拼字符串；`apply()` 的 transform 串只在像素变化时构建；`lineKey`/`renderLine` 按「拍」而不是按帧运行 |

## 6. 风险清单（node 测不到的三条 + 观察方法）

1. **真实 IntersectionObserver / 滚动生命周期与延迟 backing store。**
   `contain` 与 1×1→160×160 的分配都发生在浏览器里。风险点：快速滚动工作台时，
   一次进入预热带的 200+ 块画布会在同一帧里集中 `prepare()`（各自分配 100KB），
   可能是一次内存尖峰/长任务。
   观察：DevTools Performance 录一段「打开设置 → 状态页 → 快速滚到底」，看 long task
   与 JS heap 曲线；对比 `tickerCount()`（控制台可调用）在滚动前后是否回到"只有可见的几块"。
2. **合成层与脏矩形：** `contain:strict` 会改变层树，`clearRect` 只清脏矩形也不再整幅清屏。
   node 里没有合成器，两者都看不见。
   观察：DevTools → Rendering → *Paint flashing*，看状态栏/弹窗的重绘区域是否只在宠物那块
   （而不是整条 dock）；Layers 面板确认 `contain:strict` 没有把她提升到意外的合成层；
   另需肉眼确认弹窗在走路（transform 每像素一次写）时不闪。
3. **可见性恢复与后台节流：** `visibilitychange` 的真实时序（浏览器可能节流 rAF、
   或在后台仍给少量帧）我们无法在 node 复现。风险点：`resume()` 只补一 tick，
   若宿主在 hidden 状态下仍触发 rAF/定时器，可能形成「睡—醒—睡」的边缘抖动。
   观察：把 GUI 切到后台跑几分钟再切回来，看宠物是否立刻恢复、台词是否连续、走路是否
   从原地继续；在控制台打 `tickerCount()` 确认隐藏期间是 0。

## 7. 覆盖缺口（据实说明）

- **React 渲染本身**（task-2 的战场）不在 perf 工装里：工装不加载 React。
  它的收益由 `test/selection.test.ts`（300 个流式 token 不改变选择器输出、facts 引用稳定）
  + 本审计 §3/§5 的代码核对来支撑，**没有端到端的渲染计数**。
- `test/surface.test.ts` 的假 canvas 走的是 `fillRect` 回退路径；浏览器实际走的
  `putImageData` 快路径由本审计的全量 424 帧像素比对 + 端到端像素哈希覆盖。
- AGENTS.md 的手动清单（第 1–16 条）仍然只能人工过一遍，自动化覆盖不到「行高/布局有没有变」。
