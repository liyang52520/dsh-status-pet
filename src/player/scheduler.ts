// 限期驱动的帧调度器 —— 全部计时器/帧由外部注入，所以它是**纯逻辑**，可以在 node 里
// 用假时钟直接测。
//
// 为什么需要它：旧时钟只要还有一块画布挂着，就每个 vsync 调一次所有 ticker。 而一条
// 动画的帧长是 100~550ms —— 实测 60 秒里真正需要重绘只有 83~200 次，却发生了 3600 次
// 唤醒（浪费 18~43×），`prefers-reduced-motion` 下更是**一次都不会变**却照样 60Hz 空转。
// 低配机上这就是「一直有东西在占着主线程」。
//
// 新契约只有一句话：**ticker 自己报出「我下次需要被调用是什么时候」**。
//
//   type TickFn = (now: number) => number      // 距下次需要的 ms；Infinity = 无事可做
//
// 调度器一次只叫醒**已经到期**的 ticker（不打扰还在睡的），再取所有到期时刻的最小值
// 决定下一次唤醒：很近（≤ eagerMs，默认一帧）就交回 requestFrame 以贴合 vsync，还早
// 就用 setTimer 睡过去。`maxSleepMs` 是防「漏唤醒」的安全网：即使所有 ticker 都说
// Infinity，也至少每秒醒一次核对。
//
// 谁负责唤醒？**改了自己输入的人**。状态变了、皮肤换了、reduced-motion 翻了、
// 走路被暂停了 —— 由那条路径调用 `Waker.wake()`，它把该 ticker 的到期时刻拉回「现在」，
// 于是最迟下一帧就开始干活。这也是唯一不能靠轮询兜住的东西，所以 `wake()` 必须被认真调用。

/** 一个 ticker：给定当前时刻，返回「距下次需要被调用的毫秒数」。
 *  `0` 表示越快越好，`Infinity` 表示在没有 `wake()` 的情况下再也不需要被调用。 */
export type TickFn = (now: number) => number;

/** `add()` 的返回值：一个**可调用的 disposer**（`off()` 保持旧写法可用），
 *  同时多一个 `wake()` —— 把自己的到期时刻拉回现在，重新参与调度。 */
export interface Waker {
  (): void;
  wake(): void;
}

/** 调度器唯一接触外界的四个口子。 真实现见 platform/clock.ts，测试里是假时钟。 */
export interface SchedulerPorts {
  now(): number;
  setTimer(fn: () => void, ms: number): number;
  clearTimer(id: number): void;
  requestFrame(fn: (now: number) => void): number;
  cancelFrame(id: number): void;
  /** 页面不可见时必须停止一切：后台标签页不该占 CPU。 */
  hidden(): boolean;
}

export interface SchedulerOptions {
  /** 到期时间在这么久以内，就走 requestFrame（贴合 vsync），否则用 setTimer。 */
  eagerMs?: number;
  /** 两次唤醒的最大间隔 —— 漏唤醒的安全网，不是节奏。 */
  maxSleepMs?: number;
}

export const DEFAULT_EAGER_MS = 16;
export const DEFAULT_MAX_SLEEP_MS = 1000;

/** 把 ticker 报出来的时长收进合法区间。 NaN / 负数 → 0（马上），Infinity → 保持空闲。 */
function normalizeDelay(value: number): number {
  if (value === Infinity) return Infinity;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value;
}

export class Scheduler {
  private readonly ports: SchedulerPorts;
  private readonly eagerMs: number;
  private readonly maxSleepMs: number;

  /** ticker → 它下次需要被调用的绝对时刻。 */
  private readonly ticks = new Map<TickFn, number>();

  private timerId = 0;
  private frameId = 0;
  private armed: 'none' | 'timer' | 'frame' = 'none';
  /** 正在一帧的回调里：此时绝不能再武装第二个 rAF（旧的 `raf === 0` 判据在回调里
   *  是假的 —— 那个 id 已经烧掉了）。 */
  private inFrame = false;

  constructor(ports: SchedulerPorts, options: SchedulerOptions = {}) {
    this.ports = ports;
    this.eagerMs = options.eagerMs ?? DEFAULT_EAGER_MS;
    this.maxSleepMs = Math.max(1, options.maxSleepMs ?? DEFAULT_MAX_SLEEP_MS);
  }

  /** 当前挂着的 ticker 数量（性能契约会读它：离屏画布不该在这里）。 */
  size(): number {
    return this.ticks.size;
  }

  /** 注册一个 ticker。 立刻到期 —— 新挂上的画布要马上出第一帧。 */
  add(tick: TickFn): Waker {
    this.ticks.set(tick, this.ports.now());
    if (!this.inFrame) this.arm();

    const dispose = (() => {
      if (!this.ticks.delete(tick)) return;
      if (!this.ticks.size) this.cancelArmed();
      else if (!this.inFrame) this.arm();
    }) as Waker;
    dispose.wake = () => this.wakeTick(tick);
    return dispose;
  }

  /** 把**一个** ticker 拉回现在。 输入变了就调它。 */
  wakeTick(tick: TickFn): void {
    if (!this.ticks.has(tick)) return;
    this.ticks.set(tick, this.ports.now());
    if (!this.inFrame) this.arm();
  }

  /** 把所有 ticker 拉回现在（可见性恢复、全局性变化）。 */
  wakeAll(): void {
    if (!this.ticks.size) return;
    const now = this.ports.now();
    for (const tick of this.ticks.keys()) this.ticks.set(tick, now);
    if (!this.inFrame) this.arm();
  }

  /** 页面转入后台：取消已武装的唤醒。 */
  suspend(): void {
    this.cancelArmed();
  }

  /** 页面回到前台：立刻重新参与调度。 */
  resume(): void {
    this.wakeAll();
  }

  // ── 内部 ──

  private cancelArmed(): void {
    if (this.armed === 'timer') {
      this.ports.clearTimer(this.timerId);
      this.timerId = 0;
    } else if (this.armed === 'frame') {
      this.ports.cancelFrame(this.frameId);
      this.frameId = 0;
    }
    this.armed = 'none';
  }

  /** 算出「所有 ticker 里最早到期的那一刻」，据此武装一次唤醒。 */
  private arm(): void {
    this.cancelArmed();
    if (!this.ticks.size || this.ports.hidden()) return;

    let next = Infinity;
    for (const at of this.ticks.values()) {
      if (at < next) next = at;
    }

    const wait = next - this.ports.now();
    if (wait <= this.eagerMs) {
      this.armed = 'frame';
      this.frameId = this.ports.requestFrame(this.onFrame);
      return;
    }
    this.armed = 'timer';
    this.timerId = this.ports.setTimer(this.onTimer, Math.min(wait, this.maxSleepMs));
  }

  private readonly onFrame = (now: number): void => {
    this.armed = 'none';
    this.frameId = 0;
    this.run(now);
  };

  private readonly onTimer = (): void => {
    this.armed = 'none';
    this.timerId = 0;
    this.run(this.ports.now());
  };

  /** 一次唤醒：只调用已经到期的 ticker，收下它们各自的「下次时间」，再武装下一次。 */
  private run(now: number): void {
    this.inFrame = true;
    let next = Infinity;
    try {
      for (const [tick, at] of this.ticks) {
        let due = at;
        if (due <= now) {
          let delay: number;
          try {
            delay = normalizeDelay(tick(now));
          } catch (err) {
            // 一个坏 ticker 不能把整台时钟带走（旧实现会直接停摆）。 它被判为空闲，
            // 直到有人 `wake()` 它；错误只报一次，不刷屏。
            delay = Infinity;
            this.reportTickError(tick, err);
          }
          due = delay === Infinity ? Infinity : now + delay;
          this.ticks.set(tick, due);
        }
        if (due < next) next = due;
      }
    } finally {
      this.inFrame = false;
    }
    this.arm();
  }

  private readonly reported = new WeakSet<TickFn>();

  private reportTickError(tick: TickFn, err: unknown): void {
    if (this.reported.has(tick)) return;
    this.reported.add(tick);
    try {
      if (typeof console !== 'undefined' && console.error) {
        console.error('[status-pet] a frame ticker threw; it is parked until woken', err);
      }
    } catch {
      // 没有 console：保持安静，但不能把时钟带走。
    }
  }
}
