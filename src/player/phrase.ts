// 一个动作的「乐句」：怎样把作者写下的 N 帧循环（内置素材是 20 帧），演成一次
// 有起承转合的表演。
//
// 素材的每一帧都是**整帧像素 + 时长**，不是可以插值的骨骼（见 AGENTS.md 的素材
// 结论）。 直接把 0→1→…→N−1→0 循环会在最后一帧硬切回中性姿势，道具和手势凭空消失；
// 跨动作硬切也一样。 所以播放器不混合像素，而是**只在中性帧上换东西**：
//
//   0 → 1 → … → N−1 → … → 1 → 0
//
// 正序把动作演完（最高点稍微多停一会儿），回程用稍慢的时长收势，最后落在第 0 帧
// ——作者给每个动作画的近似中性站姿。 乐句开始和结束都停在这一帧，于是动作之间
// 可以安全地换、状态可以安全地切，不会有帧 N−1 直接跳到帧 0 的突兀。
//
// 乐句的时长只由帧本身决定，算一次就缓存（动作对象是不可变的）。 采样是纯函数，
// 导演（player/timeline.ts）只问「此刻是第几个 key」和「下一次变是什么时候」。

import { TUNING } from '../behavior/tuning.ts';
import type { ResolvedAnimation } from '../skin/resolve.ts';

/** 每帧至少演这么久：素材里没有 0 ms 帧，但手搭动画可能有。 */
const MIN_FRAME_MS = 16;

export interface PhraseShape {
  /** 每个 key 画动作的第几帧。 首尾都是 0（中性），中间是完整的一次往返。 */
  keys: readonly number[];
  /** 每 key 的时长（ms）。 */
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

  // 正序：0 .. count-1。 最高点（作者写的最后一帧）多停一小会儿，让手势到位。
  for (let i = 0; i < count; i++) {
    keys.push(i);
    let ms = Math.max(MIN_FRAME_MS, frames[i].ms || 0);
    if (i === count - 1 && count > 1) ms += Math.round(ms * TUNING.phrasePeakHold);
    durs.push(ms);
  }

  // 回程：count-2 .. 0。 时长按比例缩短，收势比出势轻快一点。
  for (let i = count - 2; i >= 0; i--) {
    keys.push(i);
    durs.push(Math.max(MIN_FRAME_MS, Math.round(Math.max(MIN_FRAME_MS, frames[i].ms || 0) * TUNING.phraseReturnRate)));
  }

  // 最后落回中性帧后多停一拍，才进入「两个动作之间」的停顿。
  durs[durs.length - 1] += TUNING.phraseNeutralMs;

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
  // 一段乐句最多 2*n−1 个 key（素材 n=20 → 39 个），线性扫描比二分更快也更简单。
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
