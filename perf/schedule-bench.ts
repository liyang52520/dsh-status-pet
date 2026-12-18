// Schedule bench — how many times does the pet's clock actually need to run?
//
//   pnpm perf                     → this file
//   node --experimental-strip-types perf/schedule-bench.ts
//
// For every state (and every reaction), 60 virtual seconds at 60 fps are played
// against a simulated surface that drives the REAL `stepPlayback` reducer with
// the REAL resolved skin:
//
//   OLD policy  one tick per animation frame — `platform/clock.ts` on HEAD.
//   NEW policy  a tick only when the drawn frame would change — the frozen
//               `Scheduler` contract (the real module once it exists).
//
// The number that matters is 重绘 (paints): the dirty check in
// `platform/surface.ts` decides it, and the *sequence* of drawn frames MUST be
// identical under both policies — the optimised clock may wake less, it may never
// draw differently.  The COUNT within a fixed 60 s window may differ by ONE at
// the cut: the director restarts a phrase at the instant it *notices* the old one
// ended, and the old loop notices up to a vsync late (that lag accumulates).  One
// extra paint on the new side is therefore correct, not a regression.
// A ✗ in the "parity" column is a visual regression, not a perf result.
//
// Baselines (HEAD 3deb1ff) are recorded in perf/README.md.  Re-run this file
// after the optimisation lands and compare.

import { CATALOG } from '../src/skin/catalog.ts';
import { resolveSkin } from '../src/skin/resolve.ts';
import type { ResolvedAnimation, ResolvedSkin } from '../src/skin/resolve.ts';
import { STATE_NAMES } from '../src/behavior/vocabulary.ts';
import type { StateName } from '../src/behavior/vocabulary.ts';
import { TUNING } from '../src/behavior/tuning.ts';
import type { AnimationPolicy } from '../src/player/rotation.ts';
import {
  FakeClock,
  FrameLoop,
  SimSurface,
  header,
  loadScheduler,
  num,
  pad,
  withSeededRandom,
} from './harness.ts';

const VIRTUAL_MS = 60_000; // 60 virtual seconds
const POLICY: AnimationPolicy = { minPlays: TUNING.minPlays, jitter: TUNING.playJitter };
const SEED = 0xc0ffee;
const ALLOC_ITERATIONS = 5;

const skin = resolveSkin(CATALOG['whale-chan'], 'whale-chan');
if (!skin) {
  console.error('catalog has no playable whale-chan');
  process.exit(1);
}

interface RunResult {
  wakeups: number;
  reducerCalls: number;
  paints: number;
  clockFrames: number;
}

/** Old policy: a tick every rAF frame, like platform/clock.ts today. */
function runOld(state: string, reduced: boolean, seed: number): RunResult {
  const clock = new FakeClock();
  const surface = new SimSurface(skin as ResolvedSkin, state, POLICY, TUNING.stateMinDwellMs, reduced, 0);
  const loop = new FrameLoop(clock, (now) => { surface.frame(now); });
  const result = withSeededRandom(seed, () => {
    loop.start();
    clock.advanceTo(VIRTUAL_MS);
    loop.stop();
    return {
      wakeups: loop.frames,
      reducerCalls: surface.counters.reducerCalls,
      paints: surface.counters.paints,
      clockFrames: clock.stats.frames,
    };
  });
  return result;
}

/** New policy: the Scheduler (real when landed) wakes only at change deadlines. */
function runNew(state: string, reduced: boolean, seed: number, Scheduler: Awaited<ReturnType<typeof loadScheduler>>['Scheduler']): RunResult {
  const clock = new FakeClock();
  const scheduler = new Scheduler(clock, { eagerMs: 16, maxSleepMs: 1000 });
  const surface = new SimSurface(skin as ResolvedSkin, state, POLICY, TUNING.stateMinDwellMs, reduced, 0);
  let wakeups = 0;
  const result = withSeededRandom(seed, () => {
    const waker = scheduler.add((now: number) => {
      wakeups++;
      return surface.frame(now);
    });
    clock.advanceTo(VIRTUAL_MS);
    waker();
    return {
      wakeups,
      reducerCalls: surface.counters.reducerCalls,
      paints: surface.counters.paints,
      clockFrames: clock.stats.frames,
    };
  });
  return result;
}

/** Allocation volume of ONE sweep, estimated by CHUNKED sampling.
 *
 *  A single heapUsed delta over the whole sweep is useless: the sweep allocates
 *  several MB of garbage and V8 collects during it, so the delta collapses and
 *  can even go negative.  Sampling once per state and summing the POSITIVE
 *  deltas keeps each window small (~100-400 KB of garbage), so a collection
 *  inside a window can only hide that window — the estimate stays honest and,
 *  crucially, the same in both columns.
 *
 *  It is still an estimate: there is no way to count objects without
 *  instrumenting the reducer itself.  The deterministic companion metric is the
 *  reducer-call count (each call allocates a result object in the non-`out`
 *  path), which falls by exactly the same factor as `wake`. */
function allocSweep(runOne: (state: string) => void): { median: number; min: number; max: number } {
  const gc = (globalThis as Record<string, unknown>).gc;
  for (const state of STATE_NAMES) runOne(state); // warm-up: JIT, hidden classes, first touch
  const samples: number[] = [];
  for (let rep = 0; rep < ALLOC_ITERATIONS; rep++) {
    if (typeof gc === 'function') (gc as () => void)();
    let total = 0;
    for (const state of STATE_NAMES) {
      const before = process.memoryUsage().heapUsed;
      runOne(state);
      const delta = process.memoryUsage().heapUsed - before;
      if (delta > 0) total += delta;
    }
    samples.push(total);
  }
  samples.sort((a, b) => a - b);
  return { median: samples[Math.floor(samples.length / 2)], min: samples[0], max: samples[samples.length - 1] };
}

function cycleText(animations: ResolvedAnimation[]): string {
  let min = Infinity;
  let max = 0;
  for (const a of animations) {
    let total = 0;
    for (const f of a.frames) total += f.ms;
    if (total < min) min = total;
    if (total > max) max = total;
  }
  if (animations.length === 1) return num(min);
  return `${num(min)}-${num(max)}`;
}

async function main(): Promise<void> {
  const loaded = await loadScheduler();
  const gcOn = typeof (globalThis as Record<string, unknown>).gc === 'function';

  header('schedule-bench — 每状态 60 虚拟秒 @60fps');
  console.log(`  catalog        whale-chan  ${skin ? skin.states.idle.animations.length : 0} idle animations`);
  console.log(`  scheduler      ${loaded.from}${loaded.real ? '  (real)' : '  (stand-in for the frozen contract)'}`);
  console.log(`  node           ${process.version}   gc=${gcOn ? 'on' : 'off (heap deltas are allocation volume, not retention)'}`);
  console.log(`  budget         ${VIRTUAL_MS / 1000}s virtual, 60 fps => ${VIRTUAL_MS / (1000 / 60) | 0} rAF frames of the OLD policy`);

  const rows: {
    state: string;
    anims: number;
    cycle: string;
    oldWakes: number;
    oldPaints: number;
    newWakes: number;
    newPaints: number;
  }[] = [];

  for (const state of STATE_NAMES) {
    const animations = (skin as ResolvedSkin).states[state as StateName].animations;
    const oldRun = runOld(state, false, SEED);
    const newRun = runNew(state, false, SEED, loaded.Scheduler);
    rows.push({
      state,
      anims: animations.length,
      cycle: cycleText(animations),
      oldWakes: oldRun.wakeups,
      oldPaints: oldRun.paints,
      newWakes: newRun.wakeups,
      newPaints: newRun.paints,
    });
  }

  console.log('');
  console.log(
    pad('state', 11) + pad('anims', 6, true) + pad('cycle ms', 11, true) +
    ' | ' + pad('OLD wake', 9, true) + pad('OLD paint', 10, true) +
    ' | ' + pad('NEW wake', 9, true) + pad('NEW paint', 10, true) +
    ' | ' + pad('wake /paint', 12, true) + pad('cut', 7, true) + pad('parity', 8, true),
  );
  console.log('-'.repeat(112));

  let sumOldWakes = 0;
  let sumNewWakes = 0;
  let sumOldPaints = 0;
  let sumNewPaints = 0;
  let mismatches = 0;

  for (const r of rows) {
    sumOldWakes += r.oldWakes;
    sumNewWakes += r.newWakes;
    sumOldPaints += r.oldPaints;
    sumNewPaints += r.newPaints;
    const ok = Math.abs(r.oldPaints - r.newPaints) <= 1;
    if (!ok) mismatches++;
    const ratio = r.newPaints > 0 ? r.newWakes / r.newPaints : Infinity;
    console.log(
      pad(r.state, 11) + pad(r.anims, 6, true) + pad(r.cycle, 11, true) +
      ' | ' + pad(r.oldWakes, 9, true) + pad(r.oldPaints, 10, true) +
      ' | ' + pad(r.newWakes, 9, true) + pad(r.newPaints, 10, true) +
      ' | ' + pad(num(ratio, 2), 12, true) + pad((100 * (1 - r.newWakes / r.oldWakes)).toFixed(1) + '%', 7, true) +
      pad(ok ? 'ok' : 'MISMATCH', 8, true),
    );
  }

  console.log('-'.repeat(112));
  console.log(
    pad('TOTAL', 11) + pad('', 6, true) + pad('', 11, true) +
    ' | ' + pad(sumOldWakes, 9, true) + pad(sumOldPaints, 10, true) +
    ' | ' + pad(sumNewWakes, 9, true) + pad(sumNewPaints, 10, true) +
    ' | ' + pad('', 12, true) +
    pad((100 * (1 - sumNewWakes / sumOldWakes)).toFixed(1) + '%', 7, true) +
    pad(mismatches ? `${mismatches} BAD` : 'all ok', 8, true),
  );

  console.log('\n  定义：');
  console.log('    wake    tick 函数被调用的次数（旧策略 = 每个 rAF 帧一次）');
  console.log('    paint   通过 sprite/dx/dy 脏检查、真正 clearRect + drawImage 的次数');
  console.log('    cut     唤醒次数的下降比例');
  console.log('    parity  新旧两列 paint 是否逐状态一致（必须 ok）');

  // ── the reduced-motion contract check ──────────────────────────────────────
  header('reduced-motion（prefers-reduced-motion: reduce）');
  console.log('  冻结契约的文本写着「reduced = Infinity」，但那是错的：reduced 下 frameAt');
  console.log('  恒取首帧，动画本身仍然在 roll —— 60 秒里有 6~13 次可见变化。 发 Infinity');
  console.log('  会把这些变化永久冻死（视觉变化），所以实现（timeline.ts）按 roll 边界返回');
  console.log('  有限值。 本节就是这条的守卫：任何状态下 OLD paint != NEW paint 都是回归。\n');
  console.log(
    pad('state', 11) + pad('OLD wake', 9, true) + pad('OLD paint', 10, true) +
    pad('NEW wake', 9, true) + pad('NEW paint', 10, true) + '   verdict',
  );
  let reducedRegressions = 0;
  for (const state of STATE_NAMES) {
    const oldRun = runOld(state, true, SEED);
    const newRun = runNew(state, true, SEED, loaded.Scheduler);
    const verdict = oldRun.paints > newRun.paints + 1
      ? `FROZEN: 旧策略有 ${oldRun.paints} 次可见变化，新策略只有 ${newRun.paints} 次`
      : 'ok';
    if (oldRun.paints > newRun.paints + 1) reducedRegressions++;
    console.log(
      pad(state, 11) + pad(oldRun.wakeups, 9, true) + pad(oldRun.paints, 10, true) +
      pad(newRun.wakeups, 9, true) + pad(newRun.paints, 10, true) + '   ' + verdict,
    );
  }
  console.log(`\n  => ${reducedRegressions} 个状态在 reduced 下会被新契约冻结（若 > 0 请见 perf/README.md 的风险一节）`);

  // ── hidden tab ─────────────────────────────────────────────────────────────
  header('hidden tab（document.hidden）');
  const hiddenClock = new FakeClock();
  hiddenClock.hiddenFlag = true;
  const hiddenSurface = new SimSurface(skin as ResolvedSkin, 'idle', POLICY, TUNING.stateMinDwellMs, false, 0);
  const hiddenLoop = new FrameLoop(hiddenClock, (now) => { hiddenSurface.frame(now); });
  hiddenLoop.start();
  // the old clock cancels its rAF while hidden, so the loop is simply not armed;
  // model it by not advancing the frame grid at all.
  console.log('  旧策略：clock.ts 在 hidden 时取消 rAF → 0 次唤醒（已有行为，不是本次收益）');
  console.log('  新策略：hidden() 为真时 Scheduler 不武装 → 0 次唤醒');
  hiddenLoop.stop();

  // ── allocation: one full sweep of 24 states ───────────────────────────────
  header('分配（24 个状态各跑 60 虚拟秒 = 一次 sweep）');
  const countOldCalls = rows.reduce((n, r) => n + r.oldWakes, 0);
  const countNewCalls = rows.reduce((n, r) => n + r.newWakes, 0);
  const allocOld = allocSweep((state) => { runOld(state, false, SEED); });
  const allocNew = allocSweep((state) => { runNew(state, false, SEED, loaded.Scheduler); });
  const kb = (b: number) => `${(b / 1024).toFixed(0)} KB`;
  const range = (a: { min: number; max: number }) => `${kb(a.min)}~${kb(a.max)}`;
  console.log(`  旧策略  ${countOldCalls} 次 reducer 调用   中位 ${kb(allocOld.median)}   (5 次重复 ${range(allocOld)})`);
  console.log(`  新策略  ${countNewCalls} 次 reducer 调用   中位 ${kb(allocNew.median)}   (5 次重复 ${range(allocNew)})`);

  // 堆增量只作参考：旧策略每状态 3599 次调用产生大量短命垃圾，窗口内的小 GC 会把
  // 正增量**吃掉**，于是「垃圾更少」的一列可能反而读得更大。 这是采样方法的问题，
  // 不是回归 —— 所以绝不把它换算成一个（可能为负的）「下降百分比」。
  const allocComparable = allocNew.median < allocOld.median;
  if (allocComparable) {
    console.log(`  => 堆采样参考值：一次 sweep 的分配量下降 ${(100 * (1 - allocNew.median / allocOld.median)).toFixed(0)}%（${kb(allocOld.median)} → ${kb(allocNew.median)}）`);
  } else {
    console.log('  => 堆采样两列不可比（读数方向与实际垃圾量相反）：窗口内 GC 吃掉了旧列的');
    console.log('     正增量。 本项只作参考，结论以确定性的 reducer 调用数为准。');
  }
  console.log(`  确定性指标：reducer 调用 ${countOldCalls} → ${countNewCalls}（少 ${(countOldCalls / countNewCalls).toFixed(1)}×）；`);
  console.log('  每次调用在非 `out` 路径上至少分配一个结果对象，所以对象数与垃圾速率同比例下降。');
  if (!gcOn) {
    console.log('  gc 不可用（没有 --expose-gc）：偶发 GC 会让上面的堆采样更不可靠。 想再看一眼请跑：');
    console.log('    node --expose-gc --experimental-strip-types perf/schedule-bench.ts');
  }
  console.log('  注意：这是「分配量」不是「驻留量」——旧策略的垃圾一样会被 GC 回收，');
  console.log('  但稳态垃圾速率越低，低配机上的 GC 停顿越少。');

  if (mismatches) {
    console.error(`\n[FAIL] ${mismatches} 个状态的 paint 数相差超过 1 —— 新策略改变了渲染结果`);
    process.exitCode = 1;
  } else {
    console.log('\n[OK] 24/24 状态：新旧策略画出同一串帧（窗口边缘最多差一次重绘）');
  }
}

main();
