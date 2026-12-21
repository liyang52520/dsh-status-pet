// 把『像素行』烘成一张 **SVG data URI** —— 给 DOM 那层天空用（`view/dock/sky.ts`）。
//
// 为什么不直接用 canvas：弹窗里的天是**一直**在动的（云飘、太阳呼吸）。 用
// canvas 就得挂一条 ticker、每帧重画 —— 那是主线程每帧的活。 用 DOM + CSS 的话，位移
// 交给 `transform`、呼吸交给 `opacity`，整件事都在**合成器**上跑，主线程一帧都不碰；
// 而元素里那张图只栅格化一次。
//
// 烘的东西和游戏画布上那批像素**同一个来源**：`game/art.ts` 的 ASCII 行（`#` 实墨、
// `+` 软墨）。 这里只是把行压缩成横向连续段 → `<path>`：一个 48×9 的山脊是一百来个
// 矩形，比"一格一个 <rect>"小一个数量级。
//
// 纯字符串运算，不碰 DOM —— `test/sky.test.ts` 在 node 里直接验。

import { INK_RGB, SOFT_ALPHA } from '../game/art.ts';

/** 墨色。 和 platform/game.ts 的 `INK`、theme.ts 液晶的 rgba 是同一个数。 */
const INK = 'rgb(' + INK_RGB[0] + ',' + INK_RGB[1] + ',' + INK_RGB[2] + ')';

/** 一道 ASCII 里画 `ch` 的那些像素 → 一条 `<path>` 的 `d`（每段是一个 1×1 的矩形）。 */
export function runsPath(rows: readonly string[], ch: string): string {
  let d = '';
  const width = rows.length ? rows[0].length : 0;
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    let x = 0;
    while (x < width) {
      if (row[x] !== ch) {
        x++;
        continue;
      }
      const start = x;
      while (x < width && row[x] === ch) x++;
      d += 'M' + start + ' ' + y + 'h' + (x - start) + 'v1h' + (start - x) + 'z';
    }
  }
  return d;
}

const cache = new WeakMap<readonly string[], string>();
const silhouettes = new WeakMap<readonly string[], string>();

/** 一张 ASCII → `data:image/svg+xml,…`。 边长**从像素行量**（width/height 就是这个
 *  画面的逻辑尺寸），`shape-rendering:crispEdges` 保住像素边。 同一张图只烘一次
 *  （WeakMap 按那个数组的身份记 —— 素材是冻结常量，身份稳定）。 */
export function sceneryUrl(rows: readonly string[]): string {
  const hit = cache.get(rows);
  if (hit !== undefined) return hit;
  const w = rows.length ? rows[0].length : 0;
  const h = rows.length;
  let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h
    + '" viewBox="0 0 ' + w + ' ' + h + '" shape-rendering="crispEdges">';
  const soft = runsPath(rows, '+');
  if (soft) {
    svg += '<path fill="' + INK + '" fill-opacity="' + (SOFT_ALPHA / 255).toFixed(3)
      + '" d="' + soft + '"/>';
  }
  const solid = runsPath(rows, '#');
  if (solid) svg += '<path fill="' + INK + '" d="' + solid + '"/>';
  svg += '</svg>';
  const url = 'data:image/svg+xml,' + encodeURIComponent(svg);
  cache.set(rows, url);
  return url;
}

/** 同一批像素行的**实心剪影**（非透明格全按实墨；`+`/`#` 的区别被抹平）。
 *
 *  它不是给人看的云，而是 `view/dock/sky.ts` 里那片"云影"的 mask：云从太阳/月亮
 *  前面过的时候，用它圈出要盖回屏底色的那几格。 云自己的 `+` 墨只有 0.431 的
 *  alpha，直接拿来当 mask 只能挡四成，太阳还透得出来 —— 所以剪影要求每一格都是
 *  实心不透明。 和 `sceneryUrl` 一样按数组身份缓存，只烘一次。 */
export function silhouetteUrl(rows: readonly string[]): string {
  const hit = silhouettes.get(rows);
  if (hit !== undefined) return hit;
  const url = sceneryUrl(rows.map((row) => row.replace(/[^.]/g, '#')));
  silhouettes.set(rows, url);
  return url;
}
