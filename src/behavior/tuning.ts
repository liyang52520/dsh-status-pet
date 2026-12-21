// The pet's rhythm knobs.  One flat object, no persistence and no Config: a
// loader plugin can only declare a Cordis `Config` when its build bundles
// `@deepseek-ai/schemastery`, which ships no client artifact, so these stay
// compile-time constants by necessity — and they are all the tuning there is.

export const TUNING = {
  /** false renders a purely decorative pet (the state machine short-circuits). */
  reactToStatus: true,
  /** How long after the last activity the pet falls asleep. */
  sleepAfterMs: 60_000,
  /**
   * 新状态至少稳定这么久才值得提交（导演会与 `stateSettleMs` 取大 —— 见
   * player/timeline.ts 的 `settleMsOf`）。 `think` / `stream` / `tool` 会随着
   * 工具参数逐 token 到达而来回跳，这条就是「别为一次一闪而过的状态换动作」的下限。
   * 目前 `stateSettleMs`（240）高于它，所以真正的节奏由那个参数决定。
   */
  stateMinDwellMs: 150,
  /**
   * 一个动作连演多少遍（乐句）才换下一个。 一遍就是一次完整的 ping-pong
   * 表演（见 player/phrase.ts），20 帧后约 5.1–8.0 s —— 一遍本身就是完整表演，
   * 所以至少演 1 遍，再按 `playJitter` 随机多演 1 遍（50%），一个动作约 5–16 s。
   * 比旧的逐循环重掷从容，又不会把一个动作拖到十几秒。
   */
  minPlays: 1,
  /** 最多再随机多演几遍，节奏才不机械。 */
  playJitter: 1,
  /** 一段乐句把最高点（正序最后一帧）多停多久，占该帧时长的比例。 */
  phrasePeakHold: 0.15,
  /** 回程每一帧的时长占正序该帧的比例：回去比去的时候稍慢，像收势。 */
  phraseReturnRate: 0.8,
  /** 乐句最后落回中性帧后，再停留多久（ms）才进入「两拍之间」的停顿。 */
  phraseNeutralMs: 180,
  /** 两个动作之间的中性停顿（ms，含端点）。 她站在那儿呼吸，而不是立刻切。 */
  phraseRestMs: [320, 1000] as const,
  /**
   * 状态切换的稳定期（ms）：新状态必须先稳定这么久才值得为它换动作，否则
   * think / stream / tool 这种在流式输出中来回跳的状态会把她甩成抽搐。
   * 紧急状态（等你回答 / 出错 / 被摸）不受这条约束。
   */
  stateSettleMs: 240,
  /** 普通状态切换前，退场时每一帧的时长（ms）。 从当前姿势逐帧倒回中性帧。 */
  outroStepMs: 140,
  /** 紧急状态退场更快，但仍有退场动作，不做硬切。 */
  urgentOutroStepMs: 80,
  /** 近期不重复的动作数：在这个窗口里的动作不会再被抽到（有别的可选时）。 */
  actionRecentWindow: 8,
  /** 同一音区的场景持续几个动作（含端点）。 场景把相邻动作串成一个主题。 */
  sceneActions: [3, 5] as const,
  /**
   * How long one speech line is held before the player draws the state's next
   * one.  Deliberately its own knob: an animation cycle is 2.8–4.4 s and text
   * that fast cannot be read.  A state CHANGE and a change of the facts
   * signature (a new tool, unread flipping) bypass the dwell.
   */
  lineDwellMs: 7000,
  /** Up to this many extra ms on a line, drawn at random. */
  lineJitterMs: 2500,
  /**
   * How long ONE tool call may run before "waiting" becomes the honest story.
   * Past this the pet stops narrating the work (`shell`/`read`/…) and starts
   * narrating the wait (`slow`) — the category still reaches the line as
   * `{tool}`/`{secs}`, so nothing is lost.  45 s is deliberately well past an
   * ordinary command, so `slow` stays meaningful instead of constant.
   */
  slowToolMs: 45_000,
  /**
   * 同一个状态一直不换时，话要**越来越稀**：第 n 次"同一状态里又开口"的停顿 =
   * 基础停顿 × (1 + lineIdleStretch × n)，封顶 `lineIdleMax` 倍。
   *
   * 为什么需要它：开场那几句按 7–9.5 s 的节奏是好的（有活干、有变化），但一个长
   * 工具跑上几分钟，状态一直不变，这个节奏就变成"每 7 秒念一句"的噪音。 变的是
   * **状态不变时的密度**，不是全局节奏 —— 状态/事实一变，stretch 立刻归零。
   */
  lineIdleStretch: 0.5,
  /** 上面那个拉伸的上限（倍）。 3 倍 ≈ 21–28.5 s 一句，之后不再变稀。 */
  lineIdleMax: 3,
  /**
   * 近期窗口：这么多条之内不重复说同一句。 独立抽签会复读（40 条的池子约 5 分钟
   * 绕回来），窗口把"随机"变成"洗牌"。
   */
  lineRecentWindow: 24,
  /** 一串最多几拍。 一串之内短打扮着长停顿，像人在追着一件事说。 */
  lineMaxBeat: 3,
  /** 这一拍之后有多大概率紧接着补一句（而不是等满停顿）。 */
  lineBurstChance: 0.25,
  /** 追赶时的停顿（ms）。 */
  lineBurstMs: [1200, 2600] as const,
  /** 手上有活时，有多大概率夹一句填充词（"嗯…"）。 */
  lineContinuerChance: 0.22,
  /** 填充词的停顿（ms）——比实句短，像随口应一声。 */
  lineContinuerMs: [2500, 5000] as const,
  /** 事件反应的停顿（ms）——反应要快，否则不像"听见了"。 */
  lineEventMs: [1500, 3000] as const,
  /** 本轮目标数到这个数，话题层改说"这已经是第几个了"。 */
  topicManyAt: 4,
} as const;
