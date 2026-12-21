// 一个动作的「乐句」：按源 GIF 的原速把一整套帧正向演一遍。
//
// 素材的每一帧都是**整帧像素 + 时长**，不是可以插值的骨骼（见 AGENTS.md 的素材
// 结论）。 源 GIF 本身就是首尾相接的循环（第 N−1 帧接回第 0 帧是它自己的无缝接缝），
// 所以一个乐句就是：
//
//   0 → 1 → … → N−1
//
// 不再倒放回去（倒放会让动作看起来诡异，而且把原速 10 s 的循环拖成 18 s）。
// 乐句结束后由导演进入 `rest`，画面停在第 0 帧——那正是源 GIF 的循环起点——再开始
// 下一遍或下一个动作；跨动作/状态切换仍然经过第 0 帧，不会硬切。
//
// 乐句的时长只由帧本身决定，算一次就缓存（动作对象是不可变的）。 采样是纯函数，
// 导演（player/timeline.ts）只问「此刻是第几个 key」和「下一次变是什么时候」。

import type { ResolvedAnimation } from '../skin/resolve.ts';

/** 每帧至少演这么久：素材里没有 0 ms 帧，但手搭动画可能有。 */
const MIN_FRAME_MS = 16;

export interface PhraseShape {
  /** 每个 key 画动作的第几帧。 从 0 正向到 `count−1`，每个 key 恰好一帧。 */
  keys: readonly number[];
  /** 每 key 的时长（ms），就是素材帧自己的时长（原速）。 */
  durs: readonly number[];
  /** 每 key 的累计起点，`starts[0] === 0`。 */
  starts: readonly number[];
  /** 整段乐句的时长（ms）。 */
  total: number;
}

/** 缓存键是动画对象本身：解析一次动作就得到一个不可变的 `ResolvedAnimation`。 */
const SHAPES = new WeakMap<ResolvedAnimation, PhraseShape>();

export function phraseOf(animation: ResolvedAnimation): PhraseShape {
  const cached = SHAPES.get(animation);
  if (cached) return cached;
  const shape = buildPhrase(animation);
  SHAPES.set(animation, shape);
  return shape;
}

function buildPhrase(animation: ResolvedAnimation): PhraseShape {
  const frames = animation.frames;
  const count = frames.length;
  if (!count) {
    return { keys: [0], durs: [MIN_FRAME_MS], starts: [0], total: MIN_FRAME_MS };
  }

  const keys: number[] = [];
  const durs: number[] = [];

  // 正向放一遍：0 .. count−1，每一帧都按素材自己的时长原速播放。
  for (let i = 0; i < count; i++) {
    keys.push(i);
    durs.push(Math.max(MIN_FRAME_MS, frames[i].ms || 0));
  }

  const starts: number[] = new Array(durs.length);
  let at = 0;
  for (let i = 0; i < durs.length; i++) {
    starts[i] = at;
    at += durs[i];
  }

  return { keys, durs, starts, total: at };
}

/** `elapsed` 落在第几个 key。 半开区间 [start, next start)。 */
export function keyIndexAt(shape: PhraseShape, elapsed: number): number {
  const starts = shape.starts;
  if (elapsed <= 0 || starts.length <= 1) return 0;
  if (elapsed >= shape.total) return starts.length - 1;
  // 一段乐句 n 个 key（内置素材 n=60），线性扫描比二分更快也更简单。
  let i = 0;
  while (i + 1 < starts.length && starts[i + 1] <= elapsed) i++;
  return i;
}

/** 从 `elapsed` 到下一个 key 边界的毫秒数（乐句结束就是最后一个边界）。 */
export function nextKeyDelayMs(shape: PhraseShape, elapsed: number): number {
  if (!(shape.total > 0)) return 0;
  const index = keyIndexAt(shape, elapsed);
  const boundary = index + 1 < shape.starts.length ? shape.starts[index + 1] : shape.total;
  const delay = boundary - elapsed;
  return delay > 0 ? delay : 0;
}
