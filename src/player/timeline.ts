// The tick reducer: elapsed wall-clock time → which frame to draw.
//
// This is the heart of the player, pulled out of the rAF callback and written
// as a pure function over a mutable `Playback` state.  It is DOM-free and
// canvas-free, so it can be unit-tested with a hand-driven clock.
//
//   stepPlayback()   call when the scheduler says so — returns the frame to
//                     draw, advances the playback state in place, and reports
//                     **when it next needs to be called** (`nextChangeMs`)
//
// A STATE CHANGE starts a new rotation immediately, the dwell rule lets a
// flapping state (think/stream/tool) keep its phase, and on every cycle wrap
// the rotation holds or re-rolls the current animation per the policy.
//
// `nextChangeMs` is what the deadline-driven clock (player/scheduler.ts) runs on:
// the reducer knows the frame table, so it can say exactly how long the picture
// is good for instead of being asked 60 times a second.  It is the **earliest
// instant the drawing could change**, computed conservatively:
//
//   * a multi-frame animation → the next frame boundary;
//   * a one-frame animation (or any animation under reduced motion, which always
//     draws frame 0) → the picture cannot move inside a cycle, so the earliest
//     thing that can change it is the *roll* at the cycle's end;
//   * reduced motion + a roll → Infinity would be wrong here: the rotation still
//     rolls, and a roll *reports the action id* (the dock picks the line's tone
//     from it), so it is a real side effect and must keep its cadence.
//
// **The deadline is the next cycle wrap, never the end of a hold.**  Sleeping
// straight through the remaining plays looks free — the picture provably does not
// change — but `advanceAnimation` only decrements `playsRemaining` when a wrap is
// actually OBSERVED, so skipping the intermediate wraps stretches the hold ~2×
// and drags the roll cadence (and the reported action) with it.  That was measured
// while building this, not theorised; see `nextChangeMsOf` below.
//
// `stepPlayback` may write into a caller-provided `out` object: the surface calls
// it every tick, and a fresh `{frame, animationIndex, cycleStart, nextChangeMs}`
// per tick per canvas is pure garbage-collection pressure on the machines this
// plugin has to stay smooth on.

import type { AnimationPolicy, AnimationRotation } from './rotation.ts';
import { advanceAnimation, startAnimation } from './rotation.ts';
import type { ResolvedAnimation, ResolvedFrame } from '../skin/resolve.ts';
import { cycleMsOf as cycleMs, frameStartsOf } from '../skin/resolve.ts';

export interface PlaybackState {
  stateName: string;
  /** When the current state was first seen. */
  stateSince: number;
  /** When the current play-through began. */
  cycleStart: number;
  rotation: AnimationRotation;
}

export function createPlayback(now: number): PlaybackState {
  return {
    stateName: '',
    stateSince: Number.NEGATIVE_INFINITY,
    cycleStart: now,
    rotation: { index: 0, playsRemaining: 0 },
  };
}

export interface TickInput {
  now: number;
  /** The state being played (a state or reaction name). */
  state: string;
  /** The animations of that state — never empty (the idle fallback is the
   *  caller's business). */
  animations: ResolvedAnimation[];
  minDwellMs: number;
  reduced: boolean;
  policy: AnimationPolicy;
  /** A follower may mirror the leader's animation and phase instead of rolling
   *  its own.  null means "play freely". */
  mirror?: { animationIndex: number; cycleStart: number } | null;
}

export interface TickResult {
  frame: ResolvedFrame;
  /** The index of the animation being played (0-based, into `animations`). */
  animationIndex: number;
  /** The wall-clock instant the current play-through started. */
  cycleStart: number;
  /** 距 `input.now` 多久以后画面**可能**变（交给限期调度的下一次唤醒时间）。
   *  `Infinity` = 在输入变化之前再也不需要被调用。 */
  nextChangeMs: number;
}

/** `elapsed` 落在第几帧上。 与旧的 `frameAt` 逐帧扫描完全同构（`remaining < ms`），
 *  只是把「第几帧」也交出来给边界计算用。 */
function locateFrame(animation: ResolvedAnimation, elapsed: number): number {
  const frames = animation.frames;
  let remaining = elapsed;
  for (let i = 0; i < frames.length; i++) {
    if (remaining < frames[i].ms) return i;
    remaining -= frames[i].ms;
  }
  return frames.length ? frames.length - 1 : 0;
}

/** 从 `elapsed`（当前 cycle 内已过去的 ms）到「下一次**必须**被调用」的毫秒数。
 *
 *  **不要试图跳过整个 hold。** 试过：单帧动画（或 reduced-motion，两者一个 cycle 内
 *  画面都不变）看起来可以一路睡到 hold 结束再重掷，但 `advanceAnimation` 是**每次
 *  cycle 收尾时被调用一次**才递减 `playsRemaining` 的 —— 睡过中间的 wrap，就等于没
 *  有把那些 play 记掉，hold 会被拉长一半，重掷的节奏（也就是 dock 挑台词音区用的
 *  动作上报）跟着一起被拉长。 那是一个真实的行为变化。
 *
 *  所以睡前统一在**下一个 cycle 收尾**：多帧动画本来就是下一帧边界（零额外唤醒），
 *  只有「一个 cycle 内画面不动」的那种才按 cycle 唤醒一次（1.2~3.4s 一次，对比旧
 *  实现的 60 次/秒）。 */
function nextChangeMsOf(animation: ResolvedAnimation, elapsed: number, reduced: boolean): number {
  const total = cycleMs(animation);
  if (!(total > 0)) return Infinity;
  if (reduced || animation.frames.length <= 1) return total - elapsed;
  const starts = frameStartsOf(animation);
  const index = locateFrame(animation, elapsed);
  const boundary = index + 1 < starts.length ? starts[index + 1] : total;
  const delay = boundary - elapsed;
  // 边界在当前时刻之后的极小数（浮点）上可能为 0：回 0 表示「下一帧就要」，不是负睡。
  return delay > 0 ? delay : 0;
}

/** Advance the playhead by one tick.  Mutates `p` and returns what to draw.
 *  `out` 传入时复用同一个结果对象（逐帧零分配）。 */
export function stepPlayback(input: TickInput, p: PlaybackState, out?: TickResult): TickResult {
  const { now, state, animations, minDwellMs, reduced, policy, mirror } = input;
  const result = out || ({} as TickResult);

  // ── mirror the leader ──
  if (mirror) {
    const index = ((mirror.animationIndex % animations.length) + animations.length) % animations.length;
    const animation = animations[index];
    let elapsed = now - mirror.cycleStart;
    const total = cycleMs(animation);
    if (total > 0 && elapsed >= total) elapsed %= total;
    result.frame = reduced || !animation.frames.length
      ? animation.frames[0]
      : animation.frames[locateFrame(animation, elapsed)];
    result.animationIndex = index;
    result.cycleStart = mirror.cycleStart;
    // 镜像方不掷骰子（rotation 不属于它），所以没有 hold 可以跳过。
    result.nextChangeMs = nextChangeMsOf(animation, elapsed, reduced);
    return result;
  }

  // ── state change ──
  if (state !== p.stateName) {
    const dwell = now - p.stateSince;
    p.stateName = state;
    p.stateSince = now;
    if (dwell >= minDwellMs) {
      p.cycleStart = now;
      p.rotation = startAnimation(animations.length, policy);
    } else if (p.rotation.index >= animations.length) {
      p.rotation = startAnimation(animations.length, policy);
    }
  }

  // ── cycle wrap → hold or re-roll ──
  let animationIndex = p.rotation.index;
  let animation = animations[animationIndex % animations.length];
  let elapsed = now - p.cycleStart;

  if (elapsed >= cycleMs(animation)) {
    p.cycleStart = now;
    p.rotation = advanceAnimation(p.rotation, animations.length, policy);
    animationIndex = p.rotation.index;
    animation = animations[animationIndex % animations.length];
    elapsed = 0;
  }

  const total = cycleMs(animation);
  if (total > 0 && elapsed >= total) elapsed %= total;

  result.frame = reduced || !animation.frames.length
    ? animation.frames[0]
    : animation.frames[locateFrame(animation, elapsed)];
  result.animationIndex = animationIndex;
  result.cycleStart = p.cycleStart;
  result.nextChangeMs = nextChangeMsOf(animation, elapsed, reduced);
  return result;
}
