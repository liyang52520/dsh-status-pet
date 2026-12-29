// 弹窗里那片天（src/game/sky.ts + src/platform/sky.ts + theme.ts 的 CSS）。
//
// 用户的原话是"弹窗没背景，光秃秃的 —— 参考游戏的背景，进一步丰富：云、太阳等等等，
// 有动态效果，保证画面流畅"；后来又要"太阳按电脑的时间走弧形，晚上变成月亮"。 这里把
// 能算的都钉住：
//
//   · 布景的尺寸从 ASCII 量（`SUN_SIZE` 等），太阳/月亮在画布内、不压分数；
//   · 太阳/月亮按本地钟走弧（06:00–18:00 太阳、其余月亮），一整天逐分钟不越界；
//   · 云整朵在 `CLOUD_BAND` 里 —— 和游戏里那条云带是同一条；
//   · 山脊可平铺、踩在地平线上；
//   · 烘出来的 SVG 和 ASCII 是同一张图（宽高、两种墨的透明度）；
//   · 云影是一块和液晶同底色的补丁 + 云剪影 mask，能真的把 orb 盖掉；
//   · CSS 的动画只碰 `transform` / `opacity`（合成器），减少动态时全部关掉。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLOUD_ART,
  HILL_FAR_ART,
  HILL_FAR_SIZE,
  HILL_NEAR_ART,
  HILL_NEAR_SIZE,
  MOON_ART,
  MOON_SIZE,
  SOFT_ALPHA,
  SUN_ART,
  SUN_SIZE,
} from '../src/game/art.ts';
import { STAGE_VIEW } from '../src/game/stage.ts';
import { LCD_ZOOM } from '../src/skin/geometry.ts';
import {
  SKY_ARC,
  SKY_ART_SCALE,
  SKY_CLOUDS,
  SKY_CLOUD_BAND,
  SKY_DAY_END_MIN,
  SKY_DAY_START_MIN,
  SKY_HILLS,
  SKY_ORB_MS,
  SKY_ORB_REFRESH_MS,
  skyMinutesAt,
  skyOrbAt,
  skyOrbAtMinutes,
  skyPhaseDelay,
} from '../src/game/sky.ts';
import { runsPath, sceneryUrl, silhouetteUrl } from '../src/platform/sky.ts';
import { POPUP_METRICS, THEME } from '../src/platform/theme.ts';
import { rememberSkyAnchor, sanitizeSkyAnchor, skyClock } from '../src/view/dock/sky-clock.ts';

test('布景：太阳、月亮、山都是真的像素行，尺寸从行里量出来', () => {
  for (const [name, rows] of [
    ['SUN_ART', SUN_ART],
    ['MOON_ART', MOON_ART],
    ['HILL_FAR_ART', HILL_FAR_ART],
    ['HILL_NEAR_ART', HILL_NEAR_ART],
  ] as [string, readonly string[]][]) {
    assert.ok(rows.length > 0, name + ' 是空的');
    const w = rows[0].length;
    for (const row of rows) assert.equal(row.length, w, name + ' 有一行宽度不对');
    const ink = rows.join('');
    assert.ok(ink.includes('#') || ink.includes('+'), name + ' 没画东西');
  }
  assert.equal(SUN_SIZE.w, SUN_ART[0].length);
  assert.equal(SUN_SIZE.h, SUN_ART.length);
  assert.equal(MOON_SIZE.w, MOON_ART[0].length);
  assert.equal(MOON_SIZE.h, MOON_ART.length);
  assert.deepEqual(MOON_SIZE, SUN_SIZE, '太阳和月亮共用一条弧，盒子得一样大');
  for (const [name, rows] of [['SUN_ART', SUN_ART], ['MOON_ART', MOON_ART]] as const) {
    const ink = rows.join('');
    assert.ok(ink.includes('#') && ink.includes('+'), name + ' 得有实墨和软墨');
  }
  assert.notDeepEqual(MOON_ART, SUN_ART, '夜里换的是另一张图（月牙，不是圆盘）');
  assert.equal(HILL_FAR_SIZE.w, HILL_FAR_ART[0].length);
  assert.equal(HILL_NEAR_SIZE.h, HILL_NEAR_ART.length);
  // 云谱：从 6 张长到 8 张，而且第一张和最后一张大小差得开。
  assert.ok(CLOUD_ART.length >= 8, '云的形状只有 ' + CLOUD_ART.length + ' 张');
});

test('布景：一整天里的太阳/月亮都在舞台里，不压到站着的她', () => {
  // 宠物站在地面上，128 × LCD_ZOOM 高，头顶大约在 floor - 64；
  // 太阳/月亮按 SKY_ART_SCALE 放大后仍要整轮留在舞台上、并且高过她的头顶。
  const headTop = STAGE_VIEW.floor - 128 * LCD_ZOOM;
  // 位置带秒（`skyMinutesAt` 有小数），所以按 1/4 分钟采样 —— 圆整后的格子都要安全。
  for (let tick = 0; tick < 1440 * 4; tick++) {
    const minute = tick / 4;
    const orb = skyOrbAtMinutes(minute);
    const size = orb.body === 'moon' ? MOON_SIZE : SUN_SIZE;
    const w = size.w * SKY_ART_SCALE;
    const h = size.h * SKY_ART_SCALE;
    assert.ok(Number.isInteger(orb.x) && Number.isInteger(orb.y), '坐标得是整数像素');
    assert.ok(orb.x >= 0 && orb.y >= 0, minute + ' 分钟：出了舞台的左/上边');
    assert.ok(orb.x + w <= STAGE_VIEW.w, minute + ' 分钟：出了舞台右边');
    assert.ok(orb.y + h <= STAGE_VIEW.floor, minute + ' 分钟：掉到地面上了');
    assert.ok(orb.y + h <= headTop, minute + ' 分钟：' + orb.body + '压到了她的头顶');
  }
});

test('日/月：白天是太阳、夜里是月亮，位置按本机时间沿弧走', () => {
  // 06:00–18:00 是太阳（左闭右开），其余 12 小时是月亮 —— 同一道弧。
  for (const minute of [360, 361, 720, 1079]) {
    assert.equal(skyOrbAtMinutes(minute).body, 'sun', minute + ' 分钟应当是太阳');
  }
  for (const minute of [0, 359, 1080, 1200, 1439]) {
    assert.equal(skyOrbAtMinutes(minute).body, 'moon', minute + ' 分钟应当是月亮');
  }
  assert.equal(SKY_DAY_START_MIN, 360);
  assert.equal(SKY_DAY_END_MIN, 1080);

  const orbW = SUN_SIZE.w * SKY_ART_SCALE;
  const sunrise = skyOrbAtMinutes(SKY_DAY_START_MIN);
  const noon = skyOrbAtMinutes(720);
  assert.equal(sunrise.x, SKY_ARC.left, '06:00 从左缘升起');
  assert.equal(sunrise.y, SKY_ARC.low, '升起时贴近天空下沿');
  assert.ok(noon.y < sunrise.y, '正午应当比清晨高');
  assert.equal(noon.y, SKY_ARC.top);
  assert.ok(Math.abs(noon.x + orbW / 2 - STAGE_VIEW.w / 2) <= 0.5, '正午在正中');
  const lateSun = skyOrbAtMinutes(SKY_DAY_END_MIN - 1);
  assert.equal(lateSun.body, 'sun');
  assert.ok(Math.abs(lateSun.x - (STAGE_VIEW.w - SKY_ARC.left - orbW)) <= 1, '日落前到右缘');
  assert.ok(Math.abs(lateSun.y - SKY_ARC.low) <= 1);

  const moonrise = skyOrbAtMinutes(SKY_DAY_END_MIN);
  assert.equal(moonrise.body, 'moon');
  assert.equal(moonrise.x, SKY_ARC.left, '太阳落下时，月亮从另一侧升起');
  assert.equal(moonrise.y, SKY_ARC.low);
  const midnight = skyOrbAtMinutes(0);
  assert.equal(midnight.body, 'moon');
  assert.equal(midnight.y, SKY_ARC.top, '00:00 月亮到顶');
  assert.ok(Math.abs(midnight.x + MOON_SIZE.w * SKY_ART_SCALE / 2 - STAGE_VIEW.w / 2) <= 0.5, '午夜在正中');
  const lateMoon = skyOrbAtMinutes(SKY_DAY_START_MIN - 1);
  assert.equal(lateMoon.body, 'moon');
  assert.ok(Math.abs(lateMoon.x - (STAGE_VIEW.w - SKY_ARC.left - MOON_SIZE.w * SKY_ART_SCALE)) <= 1,
    '天亮前月亮到右缘');
  assert.ok(Math.abs(lateMoon.y - SKY_ARC.low) <= 1);

  // 一条弧，不是一个台阶：白天 x 单调向右，y 先升后降（月亮那个晚上同理）。
  let previous = SKY_DAY_START_MIN;
  for (let minute = SKY_DAY_START_MIN + 1; minute <= SKY_DAY_END_MIN - 1; minute++) {
    const orb = skyOrbAtMinutes(minute);
    const before = skyOrbAtMinutes(previous);
    assert.ok(orb.x >= before.x, minute + ' 分钟：白天的 x 倒退了');
    if (minute <= 720) assert.ok(orb.y <= before.y, minute + ' 分钟：上午没有越走越高');
    else assert.ok(orb.y >= before.y, minute + ' 分钟：下午没有越走越低');
    previous = minute;
  }
  const night = [...Array(720).keys()].map((n) => (n + SKY_DAY_END_MIN) % 1440);
  for (let i = 1; i < night.length; i++) {
    const orb = skyOrbAtMinutes(night[i]);
    const before = skyOrbAtMinutes(night[i - 1]);
    assert.ok(orb.x >= before.x, '夜里的 x 倒退了');
    if (i <= 360) assert.ok(orb.y <= before.y, '上半夜的月亮没有越走越高');
    else assert.ok(orb.y >= before.y, '下半夜的月亮没有越走越低');
  }
});

test('时间：按电脑的本地钟取分钟，一天一圈、坏输入不产 NaN', () => {
  const noon = new Date(2025, 5, 1, 12, 0, 0);
  assert.equal(skyMinutesAt(noon.getTime()), 12 * 60);
  assert.deepEqual(skyOrbAt(noon.getTime()), skyOrbAtMinutes(12 * 60));

  const night = new Date(2025, 5, 1, 23, 30, 0);
  assert.equal(skyMinutesAt(night.getTime()), 23 * 60 + 30);
  assert.equal(skyOrbAt(night.getTime()).body, 'moon');
  const afterMidnight = new Date(2025, 5, 2, 1, 30, 0);
  assert.equal(skyOrbAt(afterMidnight.getTime()).body, 'moon');

  // 一天一圈：整一天加回去，位置回到原处；负分钟也折回一天里。
  assert.deepEqual(skyOrbAtMinutes(13 * 60 + 15 + 1440), skyOrbAtMinutes(13 * 60 + 15));
  assert.deepEqual(skyOrbAtMinutes(-45), skyOrbAtMinutes(1440 - 45));
  // 不是有限数时当正午处理 —— 至少算出来的还是舞台里的整数坐标。
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const orb = skyOrbAtMinutes(bad);
    assert.ok(Number.isInteger(orb.x) && Number.isInteger(orb.y));
    assert.ok(Number.isFinite(orb.progress));
  }
  // 位置是分钟级的时间：弹窗开着时得定期看表，但不能比一分钟还稀。
  assert.ok(SKY_ORB_REFRESH_MS > 0 && SKY_ORB_REFRESH_MS <= 60_000);
});

test('布景：云整朵装在 SKY_CLOUD_BAND 里，山脊踩在 STAGE_VIEW.floor 上', () => {
  for (const [i, cloud] of SKY_CLOUDS.entries()) {
    assert.ok(cloud.y >= SKY_CLOUD_BAND[0], '云 ' + i + ' 高过了云带上沿');
    assert.ok(cloud.y + cloud.rows.length * SKY_ART_SCALE <= SKY_CLOUD_BAND[1],
      '云 ' + i + ' 的下沿低过了云带下沿（飘到她脸上了）');
    assert.ok(cloud.left >= 0
      && cloud.left + cloud.rows[0].length * SKY_ART_SCALE <= STAGE_VIEW.w,
      '云 ' + i + ' 停着的时候出了画布');
    assert.ok(cloud.opacity > 0 && cloud.opacity <= 1, '云 ' + i + ' 的透明度不合法');
    assert.ok(cloud.ms > 1000, '云 ' + i + ' 的时间不像"慢慢飘"');
    assert.ok(cloud.delay < 0, '云 ' + i + ' 的负延迟让它们一开始就错开');
  }
  // 每条航道速度不一样：都一个数就成了一整块板子平移。
  assert.ok(new Set(SKY_CLOUDS.map((c) => c.ms)).size >= 3, '云的速度没有层次');

  for (const [i, hill] of SKY_HILLS.entries()) {
    assert.equal(hill.y + hill.rows.length * SKY_ART_SCALE, STAGE_VIEW.floor,
      '山 ' + i + ' 没有踩在地平线上');
    assert.ok(hill.opacity > 0 && hill.opacity <= 1);
    // 可平铺：最左列与最右列的"山尖"高度差不超过 1 px（取整的那一格）。
    const top = (x: number): number => {
      for (let y = 0; y < hill.rows.length; y++) if (hill.rows[y][x] === '+') return y;
      return hill.rows.length;
    };
    const w = hill.rows[0].length;
    assert.ok(Math.abs(top(0) - top(w - 1)) <= 1, '山 ' + i + ' 的接缝断开了一格');
    // 底边是一整条实心的 —— 山是从地里长出来的，不是悬空的。
    assert.ok(!hill.rows[hill.rows.length - 1].includes('.'), '山 ' + i + ' 的底边不实');
    // 横向真的在走：一整块（放大后）/ 周期 ≥ 2 px/s，否则山看着是静止的。
    const speed = w * SKY_ART_SCALE / (hill.ms / 1000);
    assert.ok(speed >= 2, '山 ' + i + ' 走得太慢（' + speed.toFixed(2) + ' px/s），看着像没动');
  }
  // 近山比远山快（视差层次）。
  const hillSpeed = (i: number): number =>
    SKY_HILLS[i].rows[0].length * SKY_ART_SCALE / (SKY_HILLS[i].ms / 1000);
  assert.ok(hillSpeed(1) > hillSpeed(0), '近山应当比远山走得快');
});

test('SVG：像素行烘出来的图，宽高和墨都和 ASCII 对得上', () => {
  const soft = sceneryUrl(SUN_ART);
  assert.ok(soft.startsWith('data:image/svg+xml,'), '不是 data URI');
  const svg = decodeURIComponent(soft.slice('data:image/svg+xml,'.length));
  assert.ok(svg.includes('width="' + SUN_SIZE.w + '"'), '宽度不是从 ASCII 量的');
  assert.ok(svg.includes('height="' + SUN_SIZE.h + '"'), '高度不是从 ASCII 量的');
  // 太阳有 `+` 也有 `#`：两条 path，软墨那条带 fill-opacity。
  assert.ok(svg.includes('fill-opacity="' + (SOFT_ALPHA / 255).toFixed(3) + '"'),
    '软墨的透明度没写上');
  assert.equal((svg.match(/<path /g) || []).length, 2, '太阳应当正好两条 path（软 + 实）');

  // 只有 `+` 的图不该有空 path。
  const wire = sceneryUrl(HILL_FAR_ART);
  const wireSvg = decodeURIComponent(wire.slice('data:image/svg+xml,'.length));
  assert.equal((wireSvg.match(/<path /g) || []).length, 1, '山只有软墨一条 path');

  // 连续段：一个 3 格宽的横条是一段，不是三格。
  assert.equal(runsPath(['###'], '#'), 'M0 0h3v1h-3z');
  assert.equal(runsPath(['#.#'], '#'), 'M0 0h1v1h-1zM2 0h1v1h-1z');
  assert.equal(runsPath(['...'], '#'), '');
  // 同一张图只烘一次（按数组身份缓存）：拿来的是同一串。
  assert.equal(sceneryUrl(SUN_ART), soft);
});

test('云的剪影：和云同形但是不透明 —— 它负责把背后的太阳/月亮挖掉', () => {
  for (const cloud of SKY_CLOUDS) {
    const cut = silhouetteUrl(cloud.rows);
    const cutSvg = decodeURIComponent(cut.slice('data:image/svg+xml,'.length));
    assert.ok(!cutSvg.includes('fill-opacity'), '剪影还带着软墨的 0.431 alpha，挖不干净');
    assert.equal((cutSvg.match(/<path /g) || []).length, 1, '剪影应当只有一条实心 path');
    // 轮廓 = 把每个非透明格都变成 `#` 之后的那张图。
    const solid = cloud.rows.map((row) => row.replace(/[^.]/g, '#'));
    assert.equal(cut, sceneryUrl(solid), '剪影和云自己的轮廓对不上');
    assert.equal(silhouetteUrl(cloud.rows), cut, '同一朵云的剪影只烘一次');
    assert.notEqual(cut, sceneryUrl(cloud.rows), '挖洞用的不能是那张半透明的墨');
  }
});

test('CSS：天空的动画只碰 transform / opacity，减少动态时全部关掉', () => {
  const css = THEME;
  assert.ok(css.includes('.status-pet-tama-sky{'), '天空那层没进 THEME');
  assert.ok(css.includes('.status-pet-sky-orb{'), '太阳/月亮的规则没进 THEME');
  assert.ok(css.includes('.status-pet-sky-hill{'), '山脊的规则没进 THEME');
  // 山脊整层停在原地（不是跳回起点）；游戏页整层天空隐藏（原版关卡自带布景）。
  const hillRule = css.match(/\.status-pet-sky-hill\{[^}]+\}/)?.[0] || '';
  assert.ok(hillRule.includes('animation-play-state:paused'), '山脊不该动');
  assert.ok(css.includes('.status-pet-tama-stage.game .status-pet-tama-sky{display:none;}'),
    '游戏页没有把宠物页天空整层隐藏');
  assert.ok(css.includes('.status-pet-sky-cloud{'), '云的规则没进 THEME');
  // 云影盖在 orb 上：一块按整块屏高度铺的液晶底色 + 云剪影当 mask。
  assert.ok(css.includes('.status-pet-sky-cloud-veil{'), '云影的规则没进 THEME');
  assert.ok(css.includes('mask-size:100% 100%'), '云影没有套上云的剪影 mask');
  const screenH = 2 * POPUP_METRICS.screenPadY + POPUP_METRICS.stageH
    + POPUP_METRICS.screenGap + POPUP_METRICS.captionLine;
  assert.ok(css.includes('background-size:100% ' + screenH + 'px'),
    '云影没有按整块屏的高度铺底（y 坐标会对不上）');
  const screenRule = css.match(/\.status-pet-tama-screen\{[^}]+\}/)?.[0] || '';
  const veilRule = css.match(/\.status-pet-sky-cloud-veil\{[^}]+\}/)?.[0] || '';
  assert.ok(screenRule.includes('background-image:var(--status-pet-scan),linear-gradient(#adc06d,#93a758)'));
  assert.ok(veilRule.includes('background-image:var(--status-pet-scan),linear-gradient(#adc06d,#93a758)'),
    '云影画的不是液晶同款底色，遮住太阳会露出一块色差');
  // 鸟已经撤掉：不该再有鸟的规则/图。
  assert.ok(!css.includes('status-pet-sky-bird'), '鸟的规则还在');
  assert.ok(!css.includes('statusPetSkyFlap'), '鸟的扇翅关键帧还在');
  // 游戏页换了整张 super_mario 关卡（自带云/山/灌木），宠物页那层天空整层收起来；
  // 不要单独藏某个云/太阳，否则翻回宠物页会看着不完整。
  assert.ok(css.includes('.status-pet-tama-stage.game .status-pet-tama-sky{display:none;}'),
    '游戏页该把宠物页的天空整层收起来');
  assert.ok(!css.includes('.status-pet-tama-stage.game .status-pet-sky-'),
    '游戏页不该单独藏起天空里的某几样');
  // 信息页调淡，而且必须把游戏页摘出去（两页都带 `.info` 这个 class）。
  assert.ok(css.includes('.status-pet-tama-stage.info:not(.game) .status-pet-tama-sky'),
    '信息页的调淡把游戏页也一起压暗了');

  // 逐个关键帧：只准动合成器认的那两样。
  const blocks = css.match(/@keyframes statusPetSky\w+\{[\s\S]*?\}\}/g) || [];
  assert.ok(blocks.length >= 3, '关键帧只有 ' + blocks.length + ' 个');
  for (const block of blocks) {
    const props = block.match(/(?:\{|;|%)\s*([a-z-]+)\s*:/g) || [];
    for (const p of props) {
      const name = p.replace(/^[;{%\s]+/, '').replace(/\s*:$/, '');
      assert.ok(name === 'transform' || name === 'opacity',
        '关键帧里动了 ' + name + ' —— 那要主线程每帧重算');
    }
  }
  // 减少动态：必须有一条把整层动画关掉的规则。
  const rm = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.ok(rm.includes('.status-pet-tama-sky *{animation:none!important;}'),
    '减少动态没有关闭天空的动画');
  assert.ok(css.includes('statusPetSkyGlow ' + SKY_ORB_MS + 'ms'),
    '太阳/月亮的 CSS 周期和补算相位没有共用同一个数');
});

test('相位：隔一会儿再打开，云和山从"如果一直飘"的位置接上，而不是回到起点', () => {
  // 第一次挂载（elapsed = 0）仍然保留作者写好的错相：四朵云一开始就分在四条航道上。
  for (const cloud of SKY_CLOUDS) {
    assert.equal(skyPhaseDelay(cloud.ms, 0, cloud.delay), cloud.delay);
    assert.ok(cloud.delay < 0);
  }

  // 时间往前走多少，相位就往同一个方向走多少，而且各自绕自己的周期。
  const cloud = SKY_CLOUDS[0];
  assert.equal(skyPhaseDelay(cloud.ms, 1000, cloud.delay), cloud.delay - 1000);
  assert.equal(skyPhaseDelay(cloud.ms, cloud.ms, cloud.delay), cloud.delay,
    '过了一个周期应当正好回到原来那一帧');
  assert.equal(skyPhaseDelay(SKY_ORB_MS, SKY_ORB_MS), 0);
  assert.notEqual(
    skyPhaseDelay(cloud.ms, 1000, cloud.delay),
    skyPhaseDelay(SKY_CLOUDS[1].ms, 1000, SKY_CLOUDS[1].delay),
    '不同周期的云不该被锁成同一个相位');

  // 很久没开：返回值仍落在 (-period, 0]，不往样式里塞一个天文数字。
  for (const [ms, base] of [
    [cloud.ms, cloud.delay],
    [SKY_HILLS[0].ms, 0],
    [SKY_HILLS[1].ms, 0],
    [SKY_ORB_MS, 0],
  ] as [number, number][]) {
    const d = skyPhaseDelay(ms, 987_654_321_123, base);
    assert.ok(d <= 0 && d > -ms, 'phase delay out of range: ' + d);
  }

  // 坏输入不能变成 NaN / 倒着走。
  assert.equal(skyPhaseDelay(0, 5000), 0);
  assert.equal(skyPhaseDelay(Number.NaN, 5000), 0);
  assert.equal(skyPhaseDelay(1000, Number.NaN), 0);
  assert.equal(skyPhaseDelay(1000, -999), 0);
});

test('锚点：第一次打开记一个时刻，关着不跑，重开用减法把相位补回来', () => {
  let raw: string | null = null;
  const global = globalThis as { window?: unknown };
  const previous = global.window;
  global.window = {
    localStorage: {
      getItem(): string | null { return raw; },
      setItem(_key: string, value: string): void { raw = value; },
    },
  };
  try {
    const t0 = 1_800_000_000_000;
    const first = skyClock(t0);
    assert.equal(first.anchor, t0);
    assert.equal(first.elapsed, 0);
    assert.equal(first.fresh, true);
    assert.equal(raw, null, '算相位不是写盘：渲染期间不该碰 storage');

    // 挂载后的 effect 才记下这个锚点。
    rememberSkyAnchor(first.anchor, first.now);
    const written = raw as unknown as string;
    const doc = JSON.parse(written);
    assert.equal(doc.v, 1);
    assert.equal(doc.sky.since, t0);
    assert.equal('best' in doc, false, '记天空不能顺手覆盖别的字段');

    // 关掉再开、再关再开：用的始终是那一个锚，不是"上一次打开的时刻"。
    const second = skyClock(t0 + 12_345);
    assert.equal(second.anchor, t0);
    assert.equal(second.elapsed, 12_345);
    assert.equal(second.fresh, false);
    rememberSkyAnchor(second.anchor, second.now);
    assert.equal(raw, written, '已有锚点时不写盘，更不覆盖它');
    const third = skyClock(t0 + 123_456);
    assert.equal(third.anchor, t0);
    assert.equal(third.elapsed, 123_456);
    assert.equal(third.fresh, false);

    // 脏锚点不认：不是数字 / 在未来 / NaN / 非正数都当作没记过。
    assert.equal(sanitizeSkyAnchor(undefined, t0), null);
    assert.equal(sanitizeSkyAnchor('123', t0), null);
    assert.equal(sanitizeSkyAnchor(Number.NaN, t0), null);
    assert.equal(sanitizeSkyAnchor(t0 + 1, t0), null);
    assert.equal(sanitizeSkyAnchor(0, t0), null);
    assert.equal(sanitizeSkyAnchor(t0 - 1, t0), t0 - 1);
  } finally {
    if (previous === undefined) delete global.window;
    else global.window = previous;
  }
});
