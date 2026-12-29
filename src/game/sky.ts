// 舞台上方的那片天：太阳/月亮、远山、云各按自己的节奏走。
//
// 这里是**纯数据**：谁在第几行、多大、走多慢、多淡。 画法在两层里：
//
//   · `platform/sky.ts` 把同样的像素行烘成 SVG data URI，`view/dock/sky.ts` 拿它
//     铺成 DOM —— 宠物页的天空是**合成器**在动（transform / opacity），主线程一帧
//     都不碰；
//   · 游戏页现在换成整张 super_mario 关卡（自带云/山/灌木），这层天空在游戏页
//     整层收起来（theme.ts）；它只服务宠物页与信息页。
//
// 一处布局，两处使用。 所以它不许 import `platform/`、`view/`，也不许读时刻/随机 ——
// 位置和节奏全是这里的常量（或调用方喂进来的"现在"），`test/sky.test.ts` 直接量。
//
// 太阳/月亮的位置看**电脑上的本地钟**：白天 06:00–18:00 是太阳，夜里换成月亮，
// 各自沿同一条弧从左边升起、正午（午夜）到顶、右边落下（`skyOrbAtMinutes`）。
// 弧在右半边压到分数带以下 —— `test/sky.test.ts` 对 1440 分钟逐个量过：不压数字。

import { STAGE_VIEW } from './stage.ts';
import {
  CLOUD_ART,
  HILL_FAR_ART,
  HILL_FAR_SIZE,
  HILL_NEAR_ART,
  HILL_NEAR_SIZE,
  MOON_SIZE,
  SUN_SIZE,
} from './art.ts';
import type { SceneryArt } from './art.ts';

/** 像素画的放大倍数。 舞台显示尺寸是游戏窗的 1/3（约 187×155 CSS px），
 *  太阳/云/山还是原来那批 ASCII 像素行，按整数 2 倍放大（`pixelated` 一格还是
 *  实心方块），相对舞台的大小和旧构图一致。 */
export const SKY_ART_SCALE = 2;

/** 云飘的那条带子（舞台显示 px）。 云整朵都得待在这条带子里 —— 下沿不能低过
 *  她的头顶（LCD_ZOOM = 1/2，她站在地面上，头顶大约在 y = STAGE_VIEW.floor - 64 ≈ 88）。 */
export const SKY_CLOUD_BAND: readonly [number, number] = [4, 78];

/** 太阳/月亮共用的弧，单位是舞台显示 px。
 *
 *  06:00 在 `left` 从低处升起 → 12:00 到 `top`（正中）→ 18:00 在右缘落回
 *  `low`；夜里 18:00 起月亮走同一条弧（00:00 到顶，06:00 落下）。
 *  弧高按 187×155 舞台排：整条弧都在地面以上、也高过她的头顶，不贴顶边。 */
export const SKY_ARC = { left: 6, top: 6, low: 58 } as const;

/** 本地时间的白天分界（一天内的分钟数，左闭右开）。 */
export const SKY_DAY_START_MIN = 6 * 60;
export const SKY_DAY_END_MIN = 18 * 60;

/** 位置按分钟重算的频率。 弧的 12 小时只走 99 px，一分钟看一次已经足够；
 *  弹窗开着时只有这一个很轻的定时器，关掉即卸载。 */
export const SKY_ORB_REFRESH_MS = 60_000;

/** 太阳/月亮呼吸的周期。 主题里的 CSS 动画和挂载时补算相位共用同一个数。 */
export const SKY_ORB_MS = 7000;

export type SkyOrbBody = 'sun' | 'moon';

/** 某一刻天上挂着什么、在舞台的哪个整数像素上。 */
export interface SkyOrb {
  body: SkyOrbBody;
  /** 身体左上角（舞台逻辑 px，整数）。 */
  x: number;
  y: number;
  /** 自己那一趟弧的进度：0 = 升起，0.5 = 最高点，1 = 落下。 */
  progress: number;
}

/** 把 epoch ms 投成本地时间的"一天第几分钟"（0..1440）。 读的是电脑的本地钟
 *  （`getHours` 那套），不是 UTC —— 用户说的"现在几点"是屏幕右下角那个钟。 */
export function skyMinutesAt(now: number): number {
  const date = new Date(now);
  if (!Number.isFinite(date.getTime())) return 12 * 60;
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60
    + date.getMilliseconds() / 60_000;
}

/** 给定"一天中的分钟数"，算出此刻挂太阳还是月亮、在弧上的哪个整数像素。
 *
 *  太阳：06:00 → 18:00。 月亮：18:00 → 次日 06:00（同样 12 小时）。 两个身体
 *  同宽（都是 13 px），所以它们各自离左右边 `SKY_ARC.left`，走到中点时正好居中。
 *  越界的分钟数会折回一天里；不是有限数的当正午处理，至少不会算出 NaN 坐标。 */
export function skyOrbAtMinutes(minutes: number): SkyOrb {
  const dayLength = 1440;
  const minuteOfDay = Number.isFinite(minutes)
    ? ((minutes % dayLength) + dayLength) % dayLength
    : 12 * 60;
  const day = minuteOfDay >= SKY_DAY_START_MIN && minuteOfDay < SKY_DAY_END_MIN;
  const body: SkyOrbBody = day ? 'sun' : 'moon';
  const daySpan = SKY_DAY_END_MIN - SKY_DAY_START_MIN;
  const span = day ? daySpan : dayLength - daySpan;
  const start = day ? SKY_DAY_START_MIN : SKY_DAY_END_MIN;
  const progress = ((minuteOfDay - start + dayLength) % dayLength) / span;
  const size = body === 'moon' ? MOON_SIZE : SUN_SIZE;
  const orbW = size.w * SKY_ART_SCALE;
  const x = Math.round(SKY_ARC.left + (STAGE_VIEW.w - SKY_ARC.left * 2 - orbW) * progress);
  const q = progress * 2 - 1;
  const y = Math.round(SKY_ARC.top + (SKY_ARC.low - SKY_ARC.top) * q * q);
  return { body, x, y, progress };
}

/** `skyOrbAtMinutes(skyMinutesAt(now))` 的便捷写法：view 只关心"现在"。 */
export function skyOrbAt(now: number): SkyOrb {
  return skyOrbAtMinutes(skyMinutesAt(now));
}

/** 把"已经过了 elapsedMs"折成一个 CSS `animation-delay`。
 *
 *  负 delay 让动画直接从周期中段起跑；`baseDelayMs` 是作者给的错相（云用负 delay
 *  让它们一开始就分在各自航道上）。 `elapsedMs = 0` 原样返回它，之后每过一毫秒
 *  就往前走一毫秒 —— 所以隔一会儿再打开，看到的是"如果一直飘着"该在的位置，
 *  而不是又从第一帧开始。 返回值始终落在 `(-periodMs, 0]`，放得再久也不会把
 *  一个巨大的时间戳写进样式。
 *
 *  这是纯算术：不读 `Date.now`（时刻由调用方给），也不认识 DOM。 天空没有后台
 *  时钟 —— 弹窗一关，整层 DOM 就卸载了；相位是挂载时一次减法算回来的。 */
export function skyPhaseDelay(periodMs: number, elapsedMs: number, baseDelayMs = 0): number {
  if (!(periodMs > 0) || !Number.isFinite(periodMs)) return 0;
  const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  const base = Number.isFinite(baseDelayMs) ? baseDelayMs : 0;
  let phase = (-base + elapsed) % periodMs;
  if (phase < 0) phase += periodMs;
  return phase === 0 ? 0 : -phase;
}

/** 一道山脊：`rows` 是那条可平铺的 ASCII，`y` 是它贴到舞台上的顶行，
 *  `ms` 是横向走过**一整块**（`rows[0].length * SKY_ART_SCALE` px）要多久。 */
export interface SkyHill {
  rows: SceneryArt;
  y: number;
  ms: number;
  opacity: number;
}

/** 一朵云：`left` 是它在**静止**（减少动态）时的横坐标，也是循环的相位的锚 ——
 *  跑起来的时候它从 `STAGE_VIEW.w + 2` 出发、飘到自己的左边完全出去为止。 */
export interface SkyCloud {
  rows: SceneryArt;
  left: number;
  y: number;
  ms: number;
  delay: number;
  opacity: number;
}

/** 两道山脊：远的更慢更淡，近的更快更实。 下沿都踩在 `STAGE_VIEW.floor` 上 —— 它们
 *  是从那条地平线后面长出来的，不是浮在半空里。
 *
 *  `ms` 是横移**一整块**（远 48×2=96 px / 近 32×2=64 px）的周期：远山 ≈ 4.8 px/s、
 *  近山 8 px/s，和旧舞台同速（只在合成器上动 `transform`，主线程零成本）。 */
export const SKY_HILLS: readonly SkyHill[] = [
  {
    rows: HILL_FAR_ART,
    y: STAGE_VIEW.floor - HILL_FAR_SIZE.h * SKY_ART_SCALE,
    ms: 20000,
    opacity: 0.55,
  },
  {
    rows: HILL_NEAR_ART,
    y: STAGE_VIEW.floor - HILL_NEAR_SIZE.h * SKY_ART_SCALE,
    ms: 8000,
    opacity: 0.75,
  },
];

/** 四条航道，四条速度。 每一条的云都必须整朵装在 `SKY_CLOUD_BAND` 里（`y` 是顶行，
 *  下沿不能低过云带下沿）—— 云是背景，飘到脸上就分不清谁在前。 */
export const SKY_CLOUDS: readonly SkyCloud[] = [
  { rows: CLOUD_ART[5], left: 50, y: 8, ms: 52000, delay: -8000, opacity: 0.52 },
  { rows: CLOUD_ART[3], left: 110, y: 22, ms: 38000, delay: -15000, opacity: 0.68 },
  { rows: CLOUD_ART[2], left: 25, y: 38, ms: 30000, delay: -6000, opacity: 0.82 },
  { rows: CLOUD_ART[7], left: 145, y: 46, ms: 22000, delay: -11000, opacity: 0.92 },
];
