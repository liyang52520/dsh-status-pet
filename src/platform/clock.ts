// 共享帧时钟 —— 只是 `player/scheduler.ts` 的一层薄适配：把真实的
// performance / rAF / setTimeout / visibilitychange 接上去。
//
// 所有「什么时候该醒」的判断都在那个纯类里（可在 node 里用假时钟测），这里只有
// 「真实世界长什么样」。 旧实现是一个每帧唤醒所有 ticker 的 rAF 循环；现在是限期驱动：
// 一个 ticker 报出「我下次什么时候需要被调用」，时钟只在那时醒来。 稳态唤醒次数因此
// 从 60/秒 掉到与真实帧变化同量级（实测 idle/shell/think/write/sleep 在 60 秒里只需要
// 83~200 次，而不是 3600 次）。

import { Scheduler } from '../player/scheduler.ts';
import type { TickFn, Waker } from '../player/scheduler.ts';

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function requestFrame(fn: (now: number) => void): number {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(fn) as unknown as number;
  }
  // 没有 rAF 的宿主（老环境、被裁剪的测试壳）：退化成 60Hz 定时器，
  // 时间戳自己造 —— 调用方只认「一个毫秒数」。
  return setTimeout(() => fn(now()), 16) as unknown as number;
}

function cancelFrame(id: number): void {
  if (!id) return;
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
  else clearTimeout(id);
}

const scheduler = new Scheduler({
  now,
  setTimer: (fn, ms) => setTimeout(fn, ms) as unknown as number,
  clearTimer: (id) => clearTimeout(id),
  requestFrame,
  cancelFrame,
  hidden: () => typeof document !== 'undefined' && !!document.hidden,
});

let watchingVisibility = false;

function onVisibility(): void {
  // 隐藏：取消已武装的唤醒（后台标签页零开销）。 可见：把所有人拉回现在，立刻补上
  // 这一段时间里该发生的帧变化（reducer 是按时间推进的，睡过去多少秒都不丢帧）。
  if (document.hidden) scheduler.suspend();
  else scheduler.resume();
}

/** 注册一个限期驱动的帧回调。
 *
 *  `tick(now)` 返回「距下次需要被调用还有多少毫秒」；`Infinity` 表示在有人 `wake()`
 *  之前再也不需要被调用（例如 `prefers-reduced-motion` 下画面永不变）。
 *  返回值是可调用的 disposer（`off()`），并带一个 `wake()`。 */
export function addTicker(tick: TickFn): Waker {
  if (!watchingVisibility && typeof document !== 'undefined'
    && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibility);
    watchingVisibility = true;
  }
  return scheduler.add(tick);
}

/** 所有 ticker 拉回现在（全局性变化，例如主题/reduced-motion）。 */
export function wakeAllTickers(): void {
  scheduler.wakeAll();
}

/** 现在有多少块表面挂在这个时钟上。 性能契约读它：离屏画布**不该**在这里。 */
export function tickerCount(): number {
  return scheduler.size();
}
