// 限期驱动的帧调度：契约 + 逐帧 parity。
//
// 两台机器在同一个假时钟上跑：
//   · **旧策略** —— 每个 vsync 都调一次 reducer（就是被替换掉的那个 rAF 循环）；
//   · **新策略** —— ticker 报出「下次什么时候需要我」，调度器只在那一刻醒来。
//
// 假时钟刻意用**整数**毫秒（vsync = 16ms），这样边界/网格的比较是精确的。
// 导演（player/timeline.ts）已经不再是「每个循环掷骰子」：它按乐句 + 停顿推进，
// 所以新策略要与「每毫秒驱动一次」的作者时间线**逐帧完全相同**；旧循环则只保证
// 画出同一串帧（它只能在 vsync 网格上发现边界，时间会慢慢落后）。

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

// ── 逐帧 parity：新时钟画出来的必须和作者时间线一模一样 ──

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

function inputFor(animations: ResolvedAnimation[], state: string, now: number, reduced = false): TickInput {
  return { now, state, animations, minDwellMs: 150, reduced, policy: POLICY, mirror: null };
}

/** 把 Math.random 换成可复位的确定性序列：三趟播放的**掷骰子必须同源**。 */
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

/** 参照系：**按毫秒**驱动 reducer —— 作者写下的时间线，每一次边界都被精确命中。 */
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

/** 旧策略：每个 vsync 调一次 reducer（首个 vsync 才第一次调，和真实 rAF 一样）。 */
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

/** 三条断言：
 *
 *  ① 限期时钟与作者时间线**逐帧完全相同**（时刻也一样）：它的唤醒精确落在边界上。
 *  ② 旧循环画出的是**同一串帧**（种子相同 ⇒ 导演的掷骰子同源），只是被 vsync 网格
 *     拖慢；它永远不会比作者时间线更早。
 *  ③ 任何时刻屏幕上的东西，限期时钟都没有过时。
 */
function assertParity(animations: ResolvedAnimation[], state: string, until = 60 * SECOND): Run {
  const reference = referenceRun(animations, state, until);
  const scheduled = scheduledRun(animations, state, until);
  const legacy = legacyRun(animations, state, until);

  assert.equal(
    scheduled.events.length, reference.events.length,
    `the deadline clock redraws the same frames (${scheduled.events.length} vs ${reference.events.length})`,
  );
  for (let i = 0; i < reference.events.length; i++) {
    assert.equal(scheduled.events[i].sprite, reference.events[i].sprite, `redraw #${i}: the same frame`);
    // 剩余等待 ≤ 一帧时，调度器交回 rAF 网格（贴合 vsync），所以最多晚一格。
    assert.ok(
      scheduled.events[i].at >= reference.events[i].at
      && scheduled.events[i].at <= reference.events[i].at + VSYNC,
      `redraw #${i}: within one vsync of the authored instant (${scheduled.events[i].at} vs ${reference.events[i].at})`,
    );
  }

  assert.ok(
    Math.abs(legacy.events.length - reference.events.length) <= 2,
    `the every-frame loop draws the same number of frames (±2 at the window edge) (${legacy.events.length} vs ${reference.events.length})`,
  );
  const common = Math.min(reference.events.length, legacy.events.length);
  for (let i = 0; i < common; i++) {
    assert.equal(legacy.events[i].sprite, reference.events[i].sprite, `redraw #${i}: the old loop draws the same frame`);
    assert.ok(legacy.events[i].at >= reference.events[i].at, `redraw #${i}: the old loop is never EARLY`);
  }

  assert.equal(scheduled.samples.length, reference.samples.length);
  for (let i = 0; i < reference.samples.length; i++) {
    assert.equal(scheduled.samples[i], reference.samples[i], `frame mismatch at t=${i * VSYNC}ms (sample ${i})`);
  }
  return reference;
}

test('parity: 60s of a multi-frame animation is drawn identically, frame for frame', () => {
  const reference = assertParity([animation([100, 100, 200], 'a'), animation([200, 150], 'b')], 'shell');
  assert.ok(reference.events.length > 100, `sanity: something actually happened (${reference.events.length} redraws)`);
});

test('parity: a one-frame animation (the still states) is drawn identically', () => {
  const reference = assertParity([animation([500], 'still')], 'sleep', 30 * SECOND);
  assert.ok(reference.events.length <= 2, `a still pet barely redraws (${reference.events.length})`);
});

test('parity: a burst of short frames is drawn identically', () => {
  assertParity([animation([16, 33, 50, 66], 'fast'), animation([100], 'slow')], 'stream', 20 * SECOND);
});

test('parity: reduced motion (frame 0 for ever) still rolls on the authored schedule', () => {
  const animations = [animation([100, 100, 100], 'a'), animation([250], 'b')];
  const input = inputFor(animations, 'idle', 0, true);

  // 参照系：每毫秒驱动。 每一次换动作都必须被看见（上报的 action 会变）。
  const reference: number[] = [];
  withSeededRandom(() => {
    const p = createPlayback(0);
    for (let t = 0; t <= 30 * SECOND; t++) {
      if (t < VSYNC) continue;
      input.now = t;
      const r = stepPlayback(input, p, {} as TickResult);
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
      const x = stepPlayback(inputFor(animations, 'idle', now, true), p, r);
      if (!seen.length || seen[seen.length - 1] !== x.animationIndex) seen.push(x.animationIndex);
      return x.nextChangeMs;
    });
    h.run(30 * SECOND);
  });

  assert.deepEqual(seen, reference, 'the same rolls, in the same order — the reported action keeps its cadence');
  assert.ok(reference.length > 5, `it really rolls (${reference.length})`);
});

test('parity: a state change is noticed within one frame of the wake, and settles after 240 ms', () => {
  // 一个很长的乐句（2.54 s），这样换状态时一定不在中性帧上 —— 必须走退场。
  const a = [animation([800, 800], 'a')];
  const b = [animation([300], 'b')];

  withSeededRandom(() => {
    const h = harness();
    const p = createPlayback(0);
    const res = {} as TickResult;
    let stateName = 'idle';
    let set = a;
    let firstWriteTick = -1;
    let committed = -1;
    const off = h.scheduler.add((now) => {
      const r = stepPlayback(inputFor(set, stateName, now), p, res);
      if (stateName === 'write' && firstWriteTick < 0) firstWriteTick = now;
      if (r.state === 'write' && committed < 0) committed = now;
      return r.nextChangeMs;
    });
    h.run(999);
    assert.equal(firstWriteTick, -1, 'nothing has switched yet');
    // 换状态：改输入的人负责唤醒（pet-canvas 在 state effect 里调 handle.wake()）。
    stateName = 'write';
    set = b;
    off.wake();
    h.run(999 + 2 * VSYNC);
    assert.ok(
      firstWriteTick >= 1000 && firstWriteTick <= 1000 + VSYNC,
      `the new state is seen within one frame of the wake (got ${firstWriteTick})`,
    );
    assert.equal(committed, -1, 'the settle has to elapse first — the old state is still on screen');
    h.run(1600);
    // 240 ms settle → 1248 开始退场（从第 1 帧倒回第 0 帧，140 ms）→ 1388 提交。
    assert.ok(
      committed >= 1388 && committed <= 1388 + 2 * VSYNC,
      `it commits after the settle AND the 140 ms rewind (got ${committed})`,
    );
  });
});

test('reduced motion draws frame 0 for ever — and still rolls on schedule', () => {
  const animations = [animation([100, 100, 100], 'a'), animation([250], 'b')];
  const playback = createPlayback(0);
  const result = {} as TickResult;
  let rolls = 0;
  let previous = -1;
  for (let t = 0; t <= 60 * SECOND; t += VSYNC) {
    const r = stepPlayback(inputFor(animations, 'idle', t, true), playback, result);
    const playing = animations[r.animationIndex % animations.length];
    assert.equal(r.frame, playing.frames[0], 'reduced motion always draws the first frame of whatever is playing');
    if (r.animationIndex !== previous) { rolls++; previous = r.animationIndex; }
    // 换动作会**上报动作 id**（dock 用它挑台词的音区），所以限期必须保留它的节奏。
    assert.ok(Number.isFinite(r.nextChangeMs), 'the roll still has a deadline');
    assert.ok(r.nextChangeMs > 0 && r.nextChangeMs <= 10 * SECOND);
  }
  assert.ok(rolls > 5, `the rotation still rolls (${rolls} rolls)`);
});

test('nextChangeMs: a multi-frame animation asks for exactly the next key boundary', () => {
  const animations = [animation([100, 200, 300], 'a')];
  const playback = createPlayback(0);
  const result = {} as TickResult;

  // 乐句 keys [0,1,2,1,0] 的边界：100 / 300 / 645 / 805 / 1065。
  const checks: [number, number][] = [[0, 100], [50, 50], [100, 200], [299, 1], [300, 345], [599, 46]];
  for (const [now, expected] of checks) {
    const r = stepPlayback(inputFor(animations, 'idle', now), playback, result);
    assert.equal(Math.round(r.nextChangeMs), expected, `at ${now}ms`);
  }
});

test('nextChangeMs: a one-frame animation wakes at the phrase end, never later', () => {
  const animations = [animation([500], 'still')];
  const playback = createPlayback(0);
  const result = {} as TickResult;
  const first = stepPlayback(inputFor(animations, 'sleep', 0), playback, result).nextChangeMs;
  assert.equal(first, 680, 'the phrase total: 500 ms frame + 180 ms neutral beat');
  const again = stepPlayback(inputFor(animations, 'sleep', 100), playback, result).nextChangeMs;
  assert.equal(again, 580, 'the deadline is absolute, not re-based on every ask');
});

test('nextChangeMs: a zero-length frame still has a (short) phrase — never a spin', () => {
  const playback = createPlayback(0);
  const r = stepPlayback(inputFor([animation([0], 'zero')], 'idle', 0), playback, {} as TickResult);
  assert.equal(r.nextChangeMs, 196, '16 ms minimum frame + 180 ms neutral beat');
  assert.ok(r.nextChangeMs > 0, 'a positive deadline is what keeps the scheduler from busy-looping');
});

test('nextChangeMs: an empty animation table asks for no deadline at all', () => {
  const playback = createPlayback(0);
  const r = stepPlayback(inputFor([], 'idle', 0), playback, {} as TickResult);
  assert.equal(r.nextChangeMs, Infinity);
});

test('scheduler: one wake per real frame change — 60s costs much less than the vsync loop', () => {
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
  const vsyncs = 60 * SECOND / VSYNC;
  assert.ok(wakes < vsyncs / 5, `${wakes} wakes vs ${vsyncs} vsyncs`);
  assert.ok(wakes > 100, `and it is still animating (${wakes} wakes)`);
});
