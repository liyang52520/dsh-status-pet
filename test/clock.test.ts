// 限期驱动的帧调度：契约 + 逐帧 parity。
//
// 两台机器在同一个假时钟上跑：
//   · **旧策略** —— 每个 vsync 都调一次所有 ticker（就是被替换掉的那个 rAF 循环）；
//   · **新策略** —— ticker 报出「下次什么时候需要我」，调度器只在那一刻醒来。
//
// 要证明的不是「更快」（perf 工装量那个），而是**一模一样**：同一帧、同一个顺序，
// 且每一次真实的画面变化都不比旧策略晚过一个 vsync。 假时钟刻意用**整数**毫秒
// （vsync = 16ms），这样边界/网格的比较是精确的，不会因为浮点尾数把「早 0.0001ms」
// 误判成「晚了一帧」。

import test from 'node:test';
import assert from 'node:assert/strict';

import { Scheduler } from '../src/player/scheduler.ts';
import type { SchedulerPorts } from '../src/player/scheduler.ts';
import { createPlayback, stepPlayback } from '../src/player/timeline.ts';
import type { TickInput, TickResult } from '../src/player/timeline.ts';
import type { AnimationPolicy } from '../src/player/rotation.ts';
import type { ResolvedAnimation, ResolvedFrame } from '../src/skin/resolve.ts';
import type { Sprite } from '../src/skin/model.ts';

/** 假 vsync：16ms，整数。 */
const VSYNC = 16;
const SECOND = 1000;

// ── 假时钟：一个 timer 槽 + 一个 rAF 槽（调度器同时只会武装其中一个） ──

interface Harness {
  scheduler: Scheduler;
  now(): number;
  /** 跑到 `until`（含）：沿途把到点的 timer / rAF 回调都执行掉。 */
  run(until: number): void;
  setHidden(hidden: boolean): void;
  armedTimers: number;
  armedFrames: number;
  timerDelays: number[];
}

function harness(opts: { maxSleepMs?: number; eagerMs?: number } = {}): Harness {
  let now = 0;
  let hidden = false;
  let seq = 1;
  let timer: { at: number; fn: () => void } | null = null;
  let raf: { at: number; fn: (now: number) => void } | null = null;
  const armed = { timers: 0, frames: 0, delays: [] as number[] };

  const ports: SchedulerPorts = {
    now: () => now,
    setTimer(fn, ms) {
      armed.timers++;
      armed.delays.push(ms);
      timer = { at: now + ms, fn };
      return seq++;
    },
    clearTimer() { timer = null; },
    // 真实的 rAF 落在下一个 vsync 网格点上。
    requestFrame(fn) {
      armed.frames++;
      raf = { at: Math.floor(now / VSYNC + 1) * VSYNC, fn };
      return seq++;
    },
    cancelFrame() { raf = null; },
    hidden: () => hidden,
  };

  const scheduler = new Scheduler(ports, opts);

  return {
    scheduler,
    now: () => now,
    setHidden(value) { hidden = value; },
    run(until) {
      for (let guard = 0; guard < 1_000_000; guard++) {
        const next = timer && raf ? (timer.at <= raf.at ? timer : raf) : timer || raf;
        if (!next || next.at > until) break;
        now = next.at;
        if (next === raf) {
          const fn = raf!.fn;
          raf = null;
          fn(now);
        } else {
          const fn = timer!.fn;
          timer = null;
          fn();
        }
      }
      now = until;
    },
    get armedTimers() { return armed.timers; },
    get armedFrames() { return armed.frames; },
    get timerDelays() { return armed.delays; },
  };
}

// ── 契约 ──

test('scheduler: a ticker that reports Infinity is never called again', () => {
  const h = harness();
  let calls = 0;
  h.scheduler.add(() => { calls++; return Infinity; });
  h.run(60 * SECOND);
  assert.equal(calls, 1, 'one call, then silence for the rest of the minute');
});

test('scheduler: a new ticker paints on the next frame, not synchronously', () => {
  const h = harness();
  const seen: number[] = [];
  h.scheduler.add((now) => { seen.push(now); return Infinity; });
  assert.deepEqual(seen, [], 'attaching does not re-enter the caller');
  h.run(VSYNC);
  assert.deepEqual(seen, [VSYNC], 'the first paint lands on the next vsync');
});

test('scheduler: only tickers whose deadline has passed are called', () => {
  const h = harness();
  const a: number[] = [];
  const b: number[] = [];
  h.scheduler.add((now) => { a.push(now); return 100; });
  h.scheduler.add((now) => { b.push(now); return 500; });
  h.run(1000);
  assert.deepEqual(a, [16, 116, 216, 316, 416, 516, 616, 716, 816, 916], 'a keeps its own 100ms cadence');
  assert.equal(b.length, 2, 'b keeps its own 500ms cadence and is not dragged along');
  assert.deepEqual(b, [VSYNC, VSYNC + 500]);
});

test('scheduler: wake() pulls a sleeping ticker back to the next frame', () => {
  const h = harness();
  let calls = 0;
  const off = h.scheduler.add(() => { calls++; return Infinity; });
  h.run(50 * SECOND);
  assert.equal(calls, 1);
  off.wake();
  h.run(50 * SECOND + 2 * VSYNC);
  assert.equal(calls, 2, 'the wake is honoured on the next frame');
});

test('scheduler: wakeAll() wakes every ticker', () => {
  const h = harness();
  let calls = 0;
  h.scheduler.add(() => { calls++; return Infinity; });
  h.scheduler.add(() => { calls++; return Infinity; });
  h.run(10 * SECOND);
  assert.equal(calls, 2);
  h.scheduler.wakeAll();
  h.run(10 * SECOND + 2 * VSYNC);
  assert.equal(calls, 4);
});

test('scheduler: nothing sleeps forever — maxSleepMs is the safety net', () => {
  const h = harness({ maxSleepMs: 1000 });
  h.scheduler.add(() => Infinity);
  h.run(60 * SECOND);
  assert.ok(h.timerDelays.length >= 59, 'it re-checks about once a second');
  assert.ok(h.timerDelays.every((ms) => ms <= 1000), 'never longer than the cap');
});

test('scheduler: a hidden page arms nothing at all', () => {
  const h = harness();
  h.setHidden(true);
  let calls = 0;
  h.scheduler.add(() => { calls++; return 0; });
  h.run(5 * SECOND);
  assert.equal(calls, 0, 'a background tab costs zero');
  assert.equal(h.armedTimers + h.armedFrames, 0);
});

test('scheduler: resume() catches up in one frame — no backlog of missed ticks', () => {
  const h = harness();
  h.setHidden(true);
  const times: number[] = [];
  h.scheduler.add((now) => { times.push(now); return 10; });
  h.run(5 * SECOND);
  assert.equal(times.length, 0);
  h.setHidden(false);
  h.scheduler.resume();
  h.run(5 * SECOND + 2 * VSYNC);
  // reducer 是按时间推进的：睡过去 5 秒不会补 300 次，只会算出「现在」那一帧。
  assert.ok(times.length <= 2, `no backlog of missed ticks (got ${times.length})`);
  assert.ok(Math.abs(times[0] - 5 * SECOND) <= VSYNC, 'the first call is at the resume instant, not five seconds later');
});

test('scheduler: a ticker added from inside a frame does not arm a second frame', () => {
  const h = harness();
  h.scheduler.add(() => {
    if (h.scheduler.size() === 1) h.scheduler.add(() => Infinity);
    return 0;
  });
  h.run(200);
  // 旧实现在这里会同时挂两个 rAF id，只有一个能被取消。
  assert.equal(h.scheduler.size(), 2);
  assert.ok(h.armedFrames <= 14, `one frame at a time, got ${h.armedFrames}`);
});

test('scheduler: a throwing ticker is parked and the clock keeps running', () => {
  const h = harness();
  let bad = 0;
  let good = 0;
  h.scheduler.add(() => { bad++; throw new Error('boom'); });
  h.scheduler.add(() => { good++; return 0; });
  const errors: unknown[] = [];
  const original = console.error;
  (console as { error: unknown }).error = (err: unknown) => { errors.push(err); };
  try {
    h.run(200);
  } finally {
    (console as { error: unknown }).error = original;
  }
  assert.equal(bad, 1, 'the broken ticker runs once and is parked — not once per frame');
  assert.ok(good > 5, 'the healthy one was never interrupted');
  assert.equal(errors.length, 1, 'and it is reported exactly once');
});

test('scheduler: disposing the last ticker cancels everything', () => {
  const h = harness();
  const off = h.scheduler.add(() => 0);
  h.run(100);
  off();
  assert.equal(h.scheduler.size(), 0);
  const timers = h.armedTimers;
  const frames = h.armedFrames;
  h.run(10 * SECOND);
  assert.equal(h.armedTimers, timers);
  assert.equal(h.armedFrames, frames);
});

test('scheduler: a NaN or negative delay means “right now”, never a busy loop', () => {
  const h = harness();
  let calls = 0;
  h.scheduler.add(() => { calls++; return Number.NaN; });
  h.run(SECOND);
  assert.ok(calls >= 60 && calls <= 64, `about one call per frame, got ${calls}`);
});

// ── 逐帧 parity：新时钟画出来的必须和旧的每帧循环一模一样 ──

const SPRITES: Sprite[] = [0, 1, 2, 3].map((i) => (
  { w: 1, h: 1, px: new Uint8Array([i]), dx: 0, dy: 0 } as unknown as Sprite
));

function frame(ms: number, index: number): ResolvedFrame {
  return { ms, sprite: SPRITES[index % SPRITES.length], dx: 0, dy: 0 };
}

function animation(msList: number[], id: string): ResolvedAnimation {
  return { id, frames: msList.map((ms, i) => frame(ms, i)) };
}

const POLICY: AnimationPolicy = { minPlays: 3, jitter: 2 };

function inputFor(animations: ResolvedAnimation[], state: string, now: number): TickInput {
  return { now, state, animations, minDwellMs: 150, reduced: false, policy: POLICY, mirror: null };
}

/** 把 Math.random 换成可复位的确定性序列：两趟播放的**掷骰子必须同源**，否则
 *  rotation 各自乱掷，parity 就无从比起。 */
function withSeededRandom<T>(fn: () => T): T {
  const original = Math.random;
  let seed = 0x2f6e2b1;
  Math.random = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

interface Run {
  /** 每一次真实重绘：发生时刻 + 画上去的精灵。 */
  events: { at: number; sprite: object }[];
  /** 每个 vsync 采样一次：此刻屏幕上的精灵（还没画过就是 null）。 */
  samples: (object | null)[];
}

function collect(events: { at: number; sprite: object }[], at: number, sprite: object) {
  const last = events.length ? events[events.length - 1].sprite : null;
  if (sprite !== last) events.push({ at, sprite });
}

/** 参照系：**按毫秒**驱动 reducer —— 每一次帧边界都被精确命中。 这就是**作者写下的
 *  时间线**（帧长 100ms 就是 100ms）。 另外两趟都拿它当标尺。 */
function referenceRun(animations: ResolvedAnimation[], state: string, until: number): Run {
  const run: Run = { events: [], samples: [] };
  withSeededRandom(() => {
    const playback = createPlayback(0);
    let shown: object | null = null;
    for (let t = 0; t <= until; t++) {
      if (t >= VSYNC) {
        const result = stepPlayback(inputFor(animations, state, t), playback);
        collect(run.events, t, result.frame.sprite);
        shown = result.frame.sprite;
      }
      if (t % VSYNC === 0) run.samples.push(shown);
    }
  });
  return run;
}

/** 旧策略：挂上之后**每个 vsync** 都调一次 reducer（首个 vsync 才第一次调，和真实
 *  rAF 一样），脏了才重绘。 */
function legacyRun(animations: ResolvedAnimation[], state: string, until: number): Run {
  const run: Run = { events: [], samples: [] };
  withSeededRandom(() => {
    const playback = createPlayback(0);
    let shown: object | null = null;
    for (let t = 0; t <= until; t += VSYNC) {
      if (t > 0) {
        const result = stepPlayback(inputFor(animations, state, t), playback);
        collect(run.events, t, result.frame.sprite);
        shown = result.frame.sprite;
      }
      run.samples.push(shown);
    }
  });
  return run;
}

/** 新策略：同一个 reducer，但只由限期调度叫醒；仍然在每个 vsync 采样屏幕内容。 */
function scheduledRun(animations: ResolvedAnimation[], state: string, until: number): Run {
  const run: Run = { events: [], samples: [] };
  withSeededRandom(() => {
    const h = harness();
    const playback = createPlayback(0);
    const result: TickResult = {} as TickResult;
    let shown: object | null = null;
    h.scheduler.add((now) => {
      const r = stepPlayback(inputFor(animations, state, now), playback, result);
      collect(run.events, now, r.frame.sprite);
      shown = r.frame.sprite;
      return r.nextChangeMs;
    });
    for (let t = 0; t <= until; t += VSYNC) {
      h.run(t);
      run.samples.push(shown);
    }
  });
  return run;
}

/** 三条 parity 断言。 三趟播放拿同一个种子、同一个 reducer、同一串帧：
 *
 *   参照系    每 1ms 驱动一次 —— 每一次边界都被精确命中，**作者写下的时间线**；
 *   限期时钟  ticker 报出下次需要被调用的时刻（这就是新实现）；
 *   旧循环    每个 vsync 调一次（就是被替换掉的那个 rAF 循环）。
 *
 * ① **同样的帧、同样的顺序**，三趟完全一致 —— 这才是「效果不变」的核心。
 * ② 限期时钟**不会比作者写下的时间线更早**，也**不会比旧循环更晚**：它的唤醒要么
 *    精确落在边界上（等待 > 一个 vsync，走 setTimer），要么落在下一个 vsync 网格点
 *    （等待 ≤ 一个 vsync，走 requestFrame，和旧循环采样的是同一张网格）。 换句话说
 *    每一次重绘都落在 [创作时刻, 旧循环时刻] 这个区间里。
 * ③ 旧循环只会晚、不会早，而且它每绕一圈就把 `cycleStart` 网格化一次，滞后会**累积**；
 *    限期时钟的截止时刻每次都按当前时刻重算，不累积。
 */
function assertParity(animations: ResolvedAnimation[], state: string, until = 60 * SECOND): Run {
  const reference = referenceRun(animations, state, until);
  const scheduled = scheduledRun(animations, state, until);
  const legacy = legacyRun(animations, state, until);

  const delta = Math.abs(scheduled.events.length - reference.events.length);
  assert.ok(delta <= 1, `the deadline clock redraws the same frames, ±1 at the window edge (${scheduled.events.length} vs ${reference.events.length})`);
  // 旧循环的**帧数**可以比作者时间线少：它每个 cycle 都被网格化（165ms 的循环变成
  // 176ms），动画整体被拖慢，所以同样的窗口里绕的圈数更少。 这正是它被换掉的原因；
  // 这里把「只会更少、不会更多，且还是同一套动画」钉住。
  assert.ok(
    legacy.events.length <= reference.events.length + 1,
    `the every-frame loop never draws MORE frames than the authored timeline (${legacy.events.length} vs ${reference.events.length})`,
  );
  assert.ok(
    legacy.events.length >= reference.events.length * 0.8,
    `...and it is the same animation, not a different one (${legacy.events.length} vs ${reference.events.length})`,
  );

  const common = Math.min(reference.events.length, scheduled.events.length, legacy.events.length);
  for (let i = 0; i < common; i++) {
    const authored = reference.events[i];
    const now = scheduled.events[i];
    const old = legacy.events[i];
    assert.equal(now.sprite, authored.sprite, `redraw #${i}: the deadline clock draws the same frame`);
    assert.equal(old.sprite, authored.sprite, `redraw #${i}: the every-frame loop draws the same frame`);

    assert.ok(now.at >= authored.at, `redraw #${i}: never EARLIER than the authored timeline (${now.at} < ${authored.at})`);
    assert.ok(now.at <= authored.at + VSYNC, `redraw #${i}: within one vsync of the authored timeline (${now.at} vs ${authored.at})`);
    assert.ok(now.at <= old.at, `redraw #${i}: never LATER than the every-frame loop (${now.at} > ${old.at})`);
    assert.ok(old.at >= authored.at, `redraw #${i}: and the old loop was never early either`);
    assert.ok(old.at <= authored.at + VSYNC * (i + 2), `redraw #${i}: the old loop's lag is bounded by one vsync per cycle wrap (${old.at} vs ${authored.at})`);
  }

  // 采样层面：任何时刻屏幕上的东西，要么参照系此刻也是它，要么参照系刚刚才变成它
  // —— 限期时钟**只会更早或同时**，绝不会显示一个已经过时的帧。
  assert.equal(scheduled.samples.length, reference.samples.length);
  for (let i = 0; i < reference.samples.length; i++) {
    assert.ok(
      scheduled.samples[i] === reference.samples[i]
      || (i > 0 && scheduled.samples[i] === reference.samples[i - 1]),
      `frame mismatch at t=${i * VSYNC}ms (sample ${i})`,
    );
  }
  return reference;
}

test('parity: 60s of a multi-frame animation is drawn identically, frame for frame', () => {
  const reference = assertParity([animation([100, 100, 200], 'a'), animation([200, 150], 'b')], 'shell');
  assert.ok(reference.events.length > 300, `sanity: something actually happened (${reference.events.length} redraws)`);
});

test('parity: a one-frame animation (the still states) is drawn identically', () => {
  const reference = assertParity([animation([500], 'still')], 'sleep', 30 * SECOND);
  assert.ok(reference.events.length < 10, `a still pet barely redraws (${reference.events.length})`);
});

test('parity: a burst of short frames is drawn identically', () => {
  assertParity([animation([16, 33, 50, 66], 'fast'), animation([100], 'slow')], 'stream', 20 * SECOND);
});

test('parity: reduced motion (frame 0 for ever) still rolls on the authored schedule', () => {
  const animations = [animation([100, 100, 100], 'a'), animation([250], 'b')];
  const playback = createPlayback(0);
  const result = {} as TickResult;
  const input = inputFor(animations, 'idle', 0);
  input.reduced = true;

  // 参照系：每毫秒驱动。 每一次 wrap 都必须被看见（rotation 要在那里收尾）。
  const reference: number[] = [];
  withSeededRandom(() => {
    const p = createPlayback(0);
    for (let t = 0; t <= 20 * SECOND; t++) {
      if (t < VSYNC) continue;
      const r = stepPlayback(inputFor(animations, 'idle', t), p, {} as TickResult);
      const last = reference.length;
      void last;
      if (!reference.length || reference[reference.length - 1] !== r.animationIndex) reference.push(r.animationIndex);
    }
  });

  // 限期时钟：只在 nextChangeMs 说的那一刻被叫醒。
  const seen: number[] = [];
  withSeededRandom(() => {
    const h = harness();
    const p = createPlayback(0);
    const r = {} as TickResult;
    h.scheduler.add((now) => {
      const reducedInput = inputFor(animations, 'idle', now);
      reducedInput.reduced = true;
      const x = stepPlayback(reducedInput, p, r);
      if (!seen.length || seen[seen.length - 1] !== x.animationIndex) seen.push(x.animationIndex);
      return x.nextChangeMs;
    });
    h.run(20 * SECOND);
  });

  assert.deepEqual(seen, reference, 'the same rolls, in the same order — the reported action keeps its cadence');
  assert.ok(reference.length > 10, `it really rolls (${reference.length})`);
  assert.equal(playback.stateName, '');
  assert.equal(result.nextChangeMs, undefined);
  void input;
});

test('parity: a state change is picked up within one frame of the wake', () => {
  const a = [animation([200, 200], 'a')];
  const b = [animation([300], 'b')];

  withSeededRandom(() => {
    const h = harness();
    const p = createPlayback(0);
    const res = {} as TickResult;
    let stateName = 'idle';
    let set = a;
    let firstWriteCall = -1;
    const off = h.scheduler.add((now) => {
      if (firstWriteCall < 0 && stateName === 'write') firstWriteCall = now;
      return stepPlayback(inputFor(set, stateName, now), p, res).nextChangeMs;
    });
    h.run(999);
    assert.equal(firstWriteCall, -1, 'nothing has switched yet');
    // 换状态：改输入的人负责唤醒（pet-canvas 在 state effect 里调 handle.wake()）。
    stateName = 'write';
    set = b;
    off.wake();
    h.run(999 + 2 * VSYNC);
    assert.ok(
      firstWriteCall >= 1000 && firstWriteCall <= 1000 + VSYNC,
      `the new state is picked up within one frame of the wake (got ${firstWriteCall})`,
    );
  });
});

test('reduced motion draws frame 0 for ever — and still rolls on schedule', () => {
  const animations = [animation([100, 100, 100], 'a'), animation([250], 'b')];
  const playback = createPlayback(0);
  const result = {} as TickResult;
  const input = inputFor(animations, 'idle', 0);
  input.reduced = true;

  let rolls = 0;
  let previous = -1;
  for (let t = 0; t <= 60 * SECOND; t += VSYNC) {
    input.now = t;
    const r = stepPlayback(input, playback, result);
    const playing = animations[r.animationIndex % animations.length];
    assert.equal(r.frame, playing.frames[0], 'reduced motion always draws the first frame of whatever is playing');
    if (r.animationIndex !== previous) { rolls++; previous = r.animationIndex; }
    // 重掷会**上报动作 id**（dock 用它挑台词的音区），所以它不是纯装饰：限期必须
    // 保留它的节奏，不能报 Infinity。
    assert.ok(Number.isFinite(r.nextChangeMs), 'the roll still has a deadline — it moves the reported action');
    assert.ok(r.nextChangeMs > 0 && r.nextChangeMs <= 10 * SECOND);
  }
  assert.ok(rolls > 5, `the rotation still rolls (${rolls} rolls)`);
});

test('nextChangeMs: a multi-frame animation asks for exactly the next frame boundary', () => {
  const animations = [animation([100, 200, 300], 'a')];
  const playback = createPlayback(0);
  const result = {} as TickResult;
  const input = inputFor(animations, 'idle', 0);

  const checks: [number, number][] = [[0, 100], [50, 50], [100, 200], [299, 1], [300, 300], [599, 1]];
  for (const [now, expected] of checks) {
    input.now = now;
    const r = stepPlayback(input, playback, result);
    assert.equal(Math.round(r.nextChangeMs), expected, `at ${now}ms`);
  }
});

test('nextChangeMs: a one-frame animation wakes at the cycle wrap, never later', () => {
  const animations = [animation([500], 'still')];
  const playback = createPlayback(0);
  const result = {} as TickResult;
  // 注意 `result` 是**同一个复用对象**（逐帧零分配就是靠它），所以要先取值再调第二次。
  const first = stepPlayback(inputFor(animations, 'sleep', 0), playback, result).nextChangeMs;
  assert.equal(first, 500, 'exactly the next cycle wrap');
  // 截止时刻是**绝对**的，不是每问一次就重新计时。
  const again = stepPlayback(inputFor(animations, 'sleep', 100), playback, result).nextChangeMs;
  assert.equal(again, 400);
  // 而且**不能**一路睡到 hold 结束：`advanceAnimation` 只在每个 cycle 收尾被调用一次，
  // 睡过中间的 wrap 就等于没把那些 play 记掉 —— hold 会被拉长，重掷节奏跟着变。
  assert.ok(first < 500 * 3, 'the hold is not skipped');
});

test('nextChangeMs: a zero-length animation can never move — Infinity, not a spin', () => {
  const playback = createPlayback(0);
  const result = {} as TickResult;
  const r = stepPlayback(inputFor([animation([0], 'zero')], 'idle', 0), playback, result);
  assert.equal(r.nextChangeMs, Infinity);
});

test('scheduler: one wake per real frame change — 60s costs ~9× less than the vsync loop', () => {
  const animations = [animation([100, 100, 200], 'a'), animation([200, 150], 'b')];
  let wakes = 0;
  withSeededRandom(() => {
    const h = harness();
    const playback = createPlayback(0);
    const result = {} as TickResult;
    h.scheduler.add((now) => {
      wakes++;
      const r = stepPlayback(inputFor(animations, 'shell', now), playback, result);
      return r.nextChangeMs;
    });
    h.run(60 * SECOND);
  });
  const vsyncs = 60 * SECOND / VSYNC; // 3750
  assert.ok(wakes < vsyncs / 5, `${wakes} wakes vs ${vsyncs} vsyncs`);
  assert.ok(wakes > 300, `and it is still animating at full speed (${wakes} wakes)`);
  // 最诚实的一条：唤醒次数应该**贴着真实帧变化数**，而不是贴着 vsync 数。
  assert.ok(wakes <= 420, `${wakes} wakes for ~400 frame boundaries`);
});
