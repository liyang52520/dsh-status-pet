// 天空的相位锚点：只记一个时刻，不在后台跑任何东西。
//
// 弹窗一关，`view/dock/sky.ts` 的整层 DOM 就卸载了（整个弹窗都没了），CSS 动画也停；
// 弹窗关着时没有任何定时器、rAF 或隐藏的动画在跑。 但再点开时天不该从第一帧重新
// 开始：第一次打开那一刻的 epoch 毫秒写进状态文档的 `sky.since`，之后每次挂载用
// `now - since` 算出"如果它一直飘着，现在该到哪一相位"，折成 animation-delay
// （`game/sky.ts` 的 `skyPhaseDelay`）。 一次减法，够了。
//
// 这层只碰 localStorage 和数字；不 import React / DOM。

import { readStored, writeStored } from '../../skin/storage.ts';

/** 只认有限的、已经发生的 epoch 毫秒 —— 脏值/未来的时间不能把相位算成 NaN 或
 *  让动画倒着走。 不合法就当作"从没记过"。 */
export function sanitizeSkyAnchor(value: unknown, now: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= now
    ? value
    : null;
}

/** 一次挂载要用的相位。 `fresh` 说存储里还没有锚点（调用方在 effect 里写盘）；
 *  `elapsed` 直接喂给 `skyPhaseDelay`。 */
export interface SkyClock {
  anchor: number;
  now: number;
  elapsed: number;
  fresh: boolean;
}

/** 存储写不进去（quota / 隐私模式）时，至少在这一次页面生命里继续用同一个锚点。 */
let remembered: number | null = null;

/** 挂载时调用一次，把"现在"折成距离锚点的时间。 相同的 anchor 永远给相同的相位 ——
 *  重渲染不会重新起表。 */
export function skyClock(now: number): SkyClock {
  const stored = sanitizeSkyAnchor(readStored().sky?.since, now);
  // A remembered anchor from before the system clock moved backwards is no more
  // usable than the stored one: start a fresh anchor instead of freezing at 0.
  const fallback = remembered === null ? null : sanitizeSkyAnchor(remembered, now);
  const anchor = stored ?? fallback ?? now;
  remembered = anchor;
  return {
    anchor,
    now,
    elapsed: now > anchor ? now - anchor : 0,
    fresh: stored === null,
  };
}

/** 第一次挂载后写锚点。 不覆盖已经有的（另一个标签页可能刚刚先写了一步）。 */
export function rememberSkyAnchor(anchor: number, now: number): void {
  if (sanitizeSkyAnchor(readStored().sky?.since, now) !== null) return;
  writeStored({ sky: { since: anchor } });
}
