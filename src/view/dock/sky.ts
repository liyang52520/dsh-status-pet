// 弹窗液晶里那层**天**：太阳/月亮 + 两道山脊 + 几朵云。
//
// 它们全都是 `game/art.ts` 的像素行烘成的 SVG（`platform/sky.ts`），和游戏画布上的云
// 用的是同一批素材。 动的是 CSS：`transform`（云横着走、山脊慢移）和 `opacity`
// （太阳/月亮呼吸）—— 两样都待在合成器上，**主线程一帧都不动**。 减少动态时
// `@media (prefers-reduced-motion: reduce)` 把 animation 关掉，它们就停在 `left/top`
// 那个静止构图上（`left` 不是随便写的：它就是"停着也好看"的位置）。
//
// 太阳/月亮还会按**电脑的本地钟**沿弧走：白天（06:00–18:00）是太阳，夜里换成月亮。
// 位置每分钟用 `Date.now()` 重算一次（`skyOrbAt`）—— 12 小时才走 99 px，分钟级
// 更新已经足够；其余时间这一层还是零主线程成本。 弧的几何在 `game/sky.ts`。
//
// 弹窗关着时这一层整个卸载（那个一分钟的定时器也在 cleanup 里清掉），没有任何东西
// 在后台跑。 再打开时也不从第一帧重来：`sky-clock.ts` 记着第一次出现的时刻，这里
// 把"过去多久"折成负的 animation-delay，于是云正好落在它"如果一直飘着"该在的位置。

import { React, h } from '../../platform/deps.ts';
import type { CSSProperties } from 'react';
import { STAGE_VIEW } from '../../game/stage.ts';
import { MOON_ART, MOON_SIZE, SUN_ART, SUN_SIZE } from '../../game/art.ts';
import {
  SKY_ART_SCALE,
  SKY_CLOUDS,
  SKY_HILLS,
  SKY_ORB_MS,
  SKY_ORB_REFRESH_MS,
  skyOrbAt,
  skyPhaseDelay,
} from '../../game/sky.ts';
import { sceneryUrl, silhouetteUrl } from '../../platform/sky.ts';
import { POPUP_METRICS } from '../../platform/theme.ts';
import { rememberSkyAnchor, skyClock } from './sky-clock.ts';

/** 舞台顶边在液晶屏里往下多少 px —— 云影的屏底色要按这个偏移对齐。 */
const SCREEN_PAD_Y = POPUP_METRICS.screenPadY;

/** CSS 自定义属性是运行时透传的，但 `CSSProperties` 没给它们签名。 这里就这一处转换。 */
function css(value: Record<string, string | number>): CSSProperties {
  return value as unknown as CSSProperties;
}

/** 云从屏幕右边（`STAGE_VIEW.w + 2`）出发，走到自己整朵出了左边。 两个数都用 px
 *  写在自定义属性里 —— 关键帧里再算 `100%` 会变成**元素自己**的宽，不是舞台的宽。 */
function flight(left: number, width: number): Record<string, string> {
  return {
    '--status-pet-sky-from': (STAGE_VIEW.w + 2) + 'px',
    '--status-pet-sky-to': -(left + width + 2) + 'px',
  };
}

export function SkyLayer() {
  // 挂载那一刻钉死：若每次重渲染都重算 now，台词每换一句 animation-delay 就会
  // 往前挪一点，云会一抖一抖。 useState 的懒初始化只跑一次。
  const [clock] = React.useState(() => skyClock(Date.now()));
  // 太阳/月亮的位置看本机钟，所以挂载后还得跟着时间走 —— 每分钟只看一次表。
  // 用 clock.now 起步（而不是再取一次 Date.now），初帧和相位锚点是同一个时刻。
  const [now, setNow] = React.useState(clock.now);
  React.useEffect(() => {
    // 第一次打开还没有锚点：挂载后再写盘（渲染里写会同步通知皮肤订阅者）。
    rememberSkyAnchor(clock.anchor, clock.now);
    const timer = setInterval(() => setNow(Date.now()), SKY_ORB_REFRESH_MS);
    // 弹窗卸载（这一层跟着整个卸载）就把表停掉 —— 关着的时候没有后台计时。
    return () => clearInterval(timer);
  }, []);

  const orb = skyOrbAt(now);
  const orbArt = orb.body === 'moon' ? MOON_ART : SUN_ART;
  const orbSize = orb.body === 'moon' ? MOON_SIZE : SUN_SIZE;

  const hills = SKY_HILLS.map((hill, i) => {
    const tileW = hill.rows[0].length * SKY_ART_SCALE;
    const tileH = hill.rows.length * SKY_ART_SCALE;
    return h('div', {
      key: 'hill' + i,
      className: 'status-pet-sky-hill',
      style: css({
        top: hill.y + 'px',
        width: (STAGE_VIEW.w + tileW) + 'px',
        height: tileH + 'px',
        backgroundImage: 'url("' + sceneryUrl(hill.rows) + '")',
        backgroundSize: tileW + 'px ' + tileH + 'px',
        opacity: hill.opacity,
        animationDuration: hill.ms + 'ms',
        animationDelay: skyPhaseDelay(hill.ms, clock.elapsed) + 'ms',
        '--status-pet-sky-tile': tileW + 'px',
      }),
    });
  });

  // 云影：和云同一套 from/to、时长、延迟（形状和相位必须逐帧对得上，不然它会
  // "躲开"太阳），但画的是**与整块液晶同一个底**的渐变，再用云的实心剪影当 mask。
  // 它盖在 orb 上：被 mask 圈到的那几格 orb 被涂成"干净的天空"，云自己的墨随后
  // 再压上去。 屏顶在舞台上方 SCREEN_PAD_Y px，所以云在舞台第 y 行，要看的是
  // 屏底色里第 SCREEN_PAD_Y + y 行（background-size 是整块屏的高度，见 THEME）。
  const veils = SKY_CLOUDS.map((cloud, i) => {
    const w = cloud.rows[0].length * SKY_ART_SCALE;
    const cloudH = cloud.rows.length * SKY_ART_SCALE;
    const mask = 'url("' + silhouetteUrl(cloud.rows) + '")';
    return h('div', {
      key: 'veil' + i,
      className: 'status-pet-sky-cloud-veil',
      style: css({
        left: cloud.left + 'px',
        top: cloud.y + 'px',
        width: w + 'px',
        height: cloudH + 'px',
        backgroundPosition: '0 ' + -(SCREEN_PAD_Y + cloud.y) + 'px',
        maskImage: mask,
        WebkitMaskImage: mask,
        animationDuration: cloud.ms + 'ms',
        animationDelay: skyPhaseDelay(cloud.ms, clock.elapsed, cloud.delay) + 'ms',
        ...flight(cloud.left, w),
      }),
    });
  });

  const clouds = SKY_CLOUDS.map((cloud, i) => {
    const w = cloud.rows[0].length * SKY_ART_SCALE;
    const cloudH = cloud.rows.length * SKY_ART_SCALE;
    return h('div', {
      key: 'cloud' + i,
      className: 'status-pet-sky-cloud',
      style: css({
        left: cloud.left + 'px',
        top: cloud.y + 'px',
        width: w + 'px',
        height: cloudH + 'px',
        backgroundImage: 'url("' + sceneryUrl(cloud.rows) + '")',
        opacity: cloud.opacity,
        animationDuration: cloud.ms + 'ms',
        animationDelay: skyPhaseDelay(cloud.ms, clock.elapsed, cloud.delay) + 'ms',
        ...flight(cloud.left, w),
      }),
    });
  });

  return h('div', { className: 'status-pet-tama-sky', 'aria-hidden': 'true' },
    ...hills,
    h('div', {
      key: 'orb',
      className: 'status-pet-sky-orb',
      'data-body': orb.body,
      style: css({
        left: orb.x + 'px',
        top: orb.y + 'px',
        width: orbSize.w * SKY_ART_SCALE + 'px',
        height: orbSize.h * SKY_ART_SCALE + 'px',
        backgroundImage: 'url("' + sceneryUrl(orbArt) + '")',
        animationDelay: skyPhaseDelay(SKY_ORB_MS, clock.elapsed) + 'ms',
      }),
    }),
    ...veils,
    ...clouds,
  );
}
