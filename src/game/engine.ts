// 跳障碍 —— 弹窗里那颗 C 键真的是一局游戏，这是它的**全部规则**。
//
// 纯模块：没有 DOM、没有 canvas、没有定时器、没有 Math.random —— 随机源从 `state`
// 里来，时间从入参来。 于是「跳一次能跳多高」「两个仙人掌之间来不来得及落地」
// 「同一个种子跑出同一串障碍」这些事情可以直接喂给测试（test/game.test.ts），
// 而不需要一个浏览器。
//
// 坐标系是**逻辑像素**：高度固定（`GAME.h`，就是液晶里那块舞台的 CSS 高度），宽度由
// 调用方量出来。 于是屏幕上的一个 CSS px 就是一个逻辑像素，不需要缩放，
// `image-rendering: pixelated` 也不会露馅。 地面在 `floor` 那一行，她站在上面。
//
// 只有一颗按钮：跳。 障碍是仙人掌（矮 / 高 / 双株 / 三株），速度随里程上涨但有上限；
// 两个障碍之间的间距随速度变宽，保证「落地之后还来得及再跳一次」—— 这一条是
// **不变量**，测试直接拿 GAME 的旋钮把它算出来，而不是靠手感。
//
// 一颗键要做出两层选择：**什么时候跳**之外，还有**空中要不要回旋**。 起跳后下落
// 到半程以下再按一次，会有一记较弱的回旋（一次滞空只能用一次），够把已经落错的
// 跳线救回最高的那一点，但不会把顶点抬出画布，也不能无限滞空。
//
// 挂在仙人掌顶点上的**星星**是这局唯一的额外得分：只有跳得够高、时机够准才吃得到。
// 连续吃到会加连击（最高 ×5），漏掉一颗就清零；它是纯加分，不改变碰撞，也不替玩家
// 消灾 —— 风险仍然在「跳得够不够好」上。
//
// 还有第二条不变量，比第一条更要命：**跳得起来就得跳得过去**。 它不是一个"间距"问题，
// 而是一个时间窗口问题 —— 障碍从「主角的右边缘」到「整个离开主角」要花
// `(playerW + 障碍宽) / 速度` 秒，这整段时间里主角的盒子必须一直高过障碍顶部。
// 两者一减就是玩家的容差。 这个窗口曾经是**负的**：旧的恐龙是 18 px 高、能跳 19 px，
// 换成 25 px 高的鲸鱼娘、场地还是 44 px 之后，一株仙人掌都过不去 —— 而当时的测试只
// 验了第一条不变量，于是全绿。 `test/game.test.ts` 现在把窗口本身钉住了。
//
// 和 behavior/roam.ts 一样：`step` 原地改 state，结果写进调用方给的对象（一帧不分配）；
// `dt` 从**上一次推进的时刻**算，并且有上限 —— 后台标签页回来时 `now` 可能一下跳几秒，
// 不钳住障碍就会瞬移过来直接撞死。

import { CACTUS_ART, CACTUS_SIZE, STAR_SIZE } from './art.ts';
import type { CactusKind } from './art.ts';

/** 游戏的旋钮。 和 ROAM 一样是玩具自己的事，不进 behavior/tuning.ts。 */
export const GAME = {
  /** 还没量到舞台宽度时用的兜底宽度。 真实宽度由驱动量出来写进 state ——
   *  舞台的 CSS 宽是 `POPUP_LINE_W`（一个 CSS 表达式，不是一个数），所以这里只能是
   *  "一个说得过去的默认值"，不能假装和它对得上。 */
  w: 120,
  /** 逻辑高度 = 液晶舞台的 CSS 高度。 **单一来源**：theme.ts 的 `.status-pet-tama-stage`
   *  直接读这个数写 CSS，两边写两遍就会在改面板比例时悄悄错开（游戏画布会露出舞台
   *  底下的绿色，或者被裁掉一截）。
   *
   *  **75 px 是被布景逼出来的，不是被面板逼出来的。** 早先这里是 59（一块 1:1 的
   *  131 × 131 面板刚好装下），但主角是 25 px 高的鲸鱼娘本人：59 − 25 = 34 px 的天空
   *  要同时装下"和人对得上比例的仙人掌"（12–15 px）、"跳得过最高的那株"（要抬 13 px
   *  以上）和"她自己的脑袋" —— 装不下，于是仙人掌只能画成 7 px，小得像远处的草。
   *  加高到 75 之后：她站的地方离上沿 47 px，一次跳跃 30 px，头顶还剩 17 px。
   *
   *  它同时还是面板高度里最大的一块，所以改它**等于改面板形状** —— 宽度（`lineW`）必须
   *  跟着配对，`popupSize().w === popupSize().h` 这条断言就是那道门（`test/game.test.ts`）。
   *  75 + 120 宽的 1:1 面板现在是 147 × 147。 */
  h: 75,
  /** 地面点线所在的行；她的脚底就是这一行。 离底边 3 px —— 那 3 px 是地面点线自己的
   *  高度（`theme.ts` 的 `bottom:2px;height:2px`），地面线踩在她脚下而不是穿过脚。 */
  floor: 72,
  /** 再窄就没法玩了：跳过障碍要有一段反应距离。 */
  minW: 64,

  /** 玩家盒子：x 固定，只有 y 在跳跃中变化。
   *
   *  这是**鲸鱼娘本人**的盒子，不是一只恐龙的。 她的画布是 128 的全身像按 1/4 缩
   *  （LCD_ZOOM），也就是 32 px；`game/hero.ts` 量出来她实际占 84 × 101 sprite px
   *  = **21 × 25.25 CSS px**，盒子就取 21 × 25（少的 0.25 是她的脚后跟）。
   *  两个数都不许随便改：`test/game.test.ts` 拿 `heroScreenSize()` 和它们对账，
   *  差值超过 1 px 就红 —— 美术换了盒子没跟上，那是"看着过去了却撞死"的来源。 */
  playerX: 8,
  playerW: 21,
  playerH: 25,

  /** 重力（px/s²）与起跳初速度（px/s，向上）。
   *
   *  最高点 **30 px**、滞空 **0.75 s**。 这两个数是从「跳得过去」反推的：最高的仙人掌
   *  16 px，盒底要抬到 14 px 以上才过得去；滞空越长，玩家按早按晚都还有救。
   *
   *  为什么不是更高：她的盒子 25 px，地面在 72 行，抬 30 px 之后头顶还剩 17 px 的
   *  天空 —— 这一局的天花板是**场地高度**，不是想象力（`test/game.test.ts` 把最高点
   *  的头皮钉在画布内）。
   *
   *  为什么这么"飘"（0.75 s 滞空）：容差 = 滞空 − 穿过去的时间，滞空直接就是玩家的
   *  反应时间。 用重力换滞空，跳起来的手感反而更松。 仙人掌变大之后穿过去的时间变长了
   *  （三株的 `cluster` 要 0.45 s），所以滞空也跟着放宽了一点。 */
  gravity: 420,
  jumpV: 158,

  /** 起跑速度、最高速度（px/s），以及每 100 **跑程分**加速多少。
   *
   *  起跑 100 px/s ≈ 4.8 个身位每秒，是"跑起来"而不是"飘过去"。 加速到 160 就封顶。
   *  把 speedGain 从 16 收到 3：上一版三十来秒就封顶，之后一局再长也只有一种节奏；
   *  现在 2000 跑程分才到顶（大约一分钟），每一段都还有"下一档"可以盼。 */
  speed0: 100,
  speedMax: 160,
  speedGain: 3,

  /** 每前进 1 px 记多少分（4 px 一分）。 */
  scorePerPx: 0.25,

  /** 障碍间距 = gapBase + 速度 × gapPerSpeed，再加 [0, gapExtra] 的随机。
   *
   *  下限的意义是"落地之后还来得及再跳"：滞空 0.75 s × 最高速 160 = 120 px，加上
   *  最宽的障碍 26 px 和身位 21 px —— 所以 80 + 速度 × 0.62 在最坏情况下仍有富余
   *  （160 px/s 时 179 px 对 167 px）。 上一版下限 198 px、随机再加 0–56 px，屏上
   *  常常两秒多才来一株；现在间隔收到 1.1–1.5 s，但两条不变量都还留着。 */
  gapBase: 80,
  gapPerSpeed: 0.62,
  gapExtra: 28,

  /** 开局先跑这么远，第一个障碍才出现。 上一版是 150 px：一眨眼两秒多才看见第一株。
   *  现在 70 px，开局不到一秒就从右边进来了，碰面仍在 1.6 s 左右，够看清、也够反应。 */
  firstSpawnPx: 70,

  /** 回旋的初速度（px/s，向上）。 只在下落了大半程之后允许，而且一次起跳只有一次。
   *  它比首跳 158 弱：恢复的高度刚好不会超过原地起跳的顶点（`test/game.test.ts`
   *  用模拟的一整个跳把它钉在画布内）。 */
  airHopV: 116,

  /** 星星：每次生成障碍时按概率在它正上方摆一颗；吃一颗从 1 连到 5，漏一颗清零。
   *  单颗基础分 5，所以五连击的那颗是 25 分 —— 比多跑一百米还值，值得为它把跳按准。 */
  starChance: 0.62,
  starScore: 5,
  starComboMax: 5,

  /** 一帧最多推进多少毫秒（后台回来 / 首帧 dt 很大）。 */
  maxStepMs: 64,

  /** 跑起来时希望多久被叫醒一次（驱动层直接把它交给限期时钟）。 */
  frameMs: 16,
  /** 等开局的 ready 页也要一直跑：用慢一拍的唤醒（约 70 ms 一帧跑姿），
   *  不是 60fps 重画整个舞台；`over` 仍然睡到下一次按键。 */
  readyFrameMs: 70,

  /** 碰撞盒的内缩：擦到边不算死，像素画里那半个像素的误差不该要命。
   *
   *  **横向只能收 1，两边都是。** 最窄的仙人掌 8 px 宽（主干 2 px，两边各一条 3 px
   *  的手臂），收 2 就剩 4 px、收 3 就只剩 2 px，再收下去横向盒子会翻成负数 ——
   *  翻负之后 AABB 永远不重叠，那一局就成了"跑不完也死不掉"。 这不是理论：加宽主角
   *  时先把这里写成 3，`test/game.test.ts` 的碰撞用例当场红了。 */
  hitInsetX: 1,
  hitInsetY: 2,

  /** 死了之后这么久才接受重开，免得同一下按键把新一局也点掉。 */
  restartGuardMs: 400,

  /** 最高分的上限：屏上只画五位，再大也画不出来。 */
  bestMax: 99999,
} as const;

export type GamePhase = 'ready' | 'run' | 'over';

/** 障碍的四种样子。 尺寸就是 art.ts 里那几组仙人掌的像素尺寸（同一类的每个变体
 *  共用一个盒子 —— 变化在剪影上，不在碰撞盒上）。 */
export type ObstacleKind = CactusKind;

export const OBSTACLE_SIZE: Record<ObstacleKind, { w: number; h: number }> = CACTUS_SIZE;

/** 每一类障碍有几种画法（`art.ts` 的 `CACTUS_ART[kind].length`）。 引擎只在
 *  `[0, count)` 里挑一个下标，具体长什么样是驱动的事。 */
export const OBSTACLE_VARIANTS: Record<ObstacleKind, number> = Object.fromEntries(
  (Object.keys(CACTUS_ART) as ObstacleKind[]).map((kind) => [kind, CACTUS_ART[kind].length]),
) as Record<ObstacleKind, number>;

/** 云飘的那一条带子（上沿到上沿）：她**站着时头顶以上**的那半片天空。
 *
 *  两个边界都是从别处算出来的，不是两个手感数字：
 *
 *   · 上沿 4 给开局那两句提示留位置（它压在天空最上面 ~12px，自带绿底垫片，压在
 *     云上不碍事）。
 *   · 下沿是**她站着时的头顶**再留 6 px：云是背景，飘到她脸上就分不清谁在前。
 *     跳起来的时候她会从云前面掠过去 —— 那是正常的，云本来就在远处。
 *
 *  早先这里写的是「舞台高度的 30%」—— 舞台 59 px 时是 4..18，看着没问题；舞台长到
 *  75 之后比例一乘是 4..30，而那时整片天空才 47 px，云只用了上面一小条，底下全空。
 *  真正该量的不是"舞台有多高"，是"她的头顶在哪"。
 *
 *  云**不归引擎管**：天空是弹窗里那条一直在的 DOM 层（`view/dock/sky.ts`，布局在
 *  `game/sky.ts`），跨页共用同一份、不重置。 这条带子仍然是那片天空的边界 ——
 *  天空层的云必须整朵装在它里面（`test/sky.test.ts` 钉住）。 */
export const CLOUD_BAND: readonly [number, number] = [
  4,
  Math.max(4, GAME.floor - GAME.playerH - 6),
];

export interface Obstacle {
  kind: ObstacleKind;
  /** `CACTUS_ART[kind]` 里的下标 —— 同一类障碍的几种剪影。 */
  variant: number;
  /** 左边缘，px。 */
  x: number;
  w: number;
  h: number;
}

/** A collectible pearl-star.  Same left-edge world motion as an obstacle, separate
 *  from the obstacle array so missing one never affects collision. */
export interface Star {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GameState {
  phase: GamePhase;
  /** 逻辑宽度，由驱动量出舞台宽度后写进来。 */
  w: number;
  /** 玩家盒子左上角的 y。 站在地上时 = floor − playerH。 */
  y: number;
  /** 竖直速度，px/s，向上为负。 */
  vy: number;
  onGround: boolean;
  /** 当前前进速度，px/s。 */
  speed: number;
  /** 这一局一共跑了多远，px。 */
  distance: number;
  score: number;
  /** 历史最高分（这一局破了就当场更新）。 */
  best: number;
  /** 还要跑多远才摆下一个障碍，px。 */
  spawnIn: number;
  obstacles: Obstacle[];
  /** 星星和它们的落点：一跳一颗，碰到就加分；漏过主角左边就清连击。 */
  stars: Star[];
  /** 当前连击（0 = 没连上，1..starComboMax）。 */
  streak: number;
  /** 本局吃星累计的加分（已经并进 score）。 */
  starBonus: number;
  /** 这一次起跳的回旋还没用掉。 落地（或开局）恢复；普通起跳时不消耗。 */
  hopReady: boolean;
  /** 上一次推进的时刻，dt 从这里来。 */
  at: number;
  /** 死亡时刻（重开的冷却从这里算）。 */
  diedAt: number;
  /** 随机源。 注入是为了可测，也为了「同一个种子同一局」。 */
  random: () => number;
}

/** 一帧的结果。 调用方复用它，所以 step 一帧不分配。 */
export interface StepResult {
  phase: GamePhase;
  score: number;
  best: number;
  /** 这一帧撞死了。 */
  died: boolean;
  /** 这一帧落地了（画面上会扬一点土）。 */
  landed: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** [0,1) 的随机数 → [min, max)。 宿主给了个坏 random 也不会把障碍摆到屏幕外。 */
function between(min: number, max: number, random: () => number): number {
  const r = random();
  const t = typeof r === 'number' && Number.isFinite(r) ? (r < 0 ? 0 : r > 1 ? 1 : r) : 0;
  return min + (max - min) * t;
}

/** 脏数据 → 干净的分数。 负数、小数、NaN、Infinity 一律当作没记过。 */
export function sanitizeBest(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
  return clamp(Math.floor(raw), 0, GAME.bestMax);
}

/** 逻辑宽度也当输入来守：NaN / 太小 / 太大都不该让障碍摆到屏幕外去。 */
export function sanitizeWidth(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return GAME.w;
  return clamp(Math.round(raw), GAME.minW, 4096);
}

/** 站在地面上的时候，玩家盒子左上角的 y。 */
export function groundTop(): number {
  return GAME.floor - GAME.playerH;
}

/** 某一局跑起来时该有的速度。 分数越高越快，封顶 speedMax。 */
export function speedFor(score: number): number {
  return clamp(GAME.speed0 + (score * GAME.speedGain) / 100, GAME.speed0, GAME.speedMax);
}

/** 速度 → 两个障碍之间至少要留多宽（px）。
 *
 *  `gapBase + speed × gapPerSpeed`：速度越快，间距按比例变宽，于是**反应时间**基本
 *  恒定。 下限由测试守着（必须容得下一次完整的跳跃 + 一个最宽的障碍），不是靠手感。 */
export function minGap(speed: number): number {
  return GAME.gapBase + clamp(speed, 0, GAME.speedMax) * GAME.gapPerSpeed;
}

/** 一次跳跃的滞空时间（毫秒）。 */
export function airTimeMs(): number {
  return (2 * GAME.jumpV * 1000) / GAME.gravity;
}

/** 一次跳跃的最高点（px，从地面算起）。 */
export function jumpHeight(): number {
  return (GAME.jumpV * GAME.jumpV) / (2 * GAME.gravity);
}

/** 空中回旋能补回来的高度（px）。 */
function airHopHeight(): number {
  return (GAME.airHopV * GAME.airHopV) / (2 * GAME.gravity);
}

/** 星星所在的顶边。 它比「跳起来就能过障碍」更高一点：要吃到，得在接近顶点时
 *  从星星里穿过。 由跳跃高度量出来，而不是写死一行 y。 */
export function starTop(): number {
  return Math.round(groundTop() - jumpHeight() + 5);
}

/** 盒子底抬到**高于**这个高度（px）时，才算是从障碍顶上过去了。 */
function clearanceOf(obstacle: { h: number }): number {
  // 盒底 = floor − playerH + 抬升量。 要盒底（含内缩）在障碍顶（含内缩）之上。
  return Math.max(0, obstacle.h - GAME.hitInsetY);
}

/** 一次跳跃里，盒子**高过某个障碍**的时间（秒）。 0 = 根本跳不了那么高。 */
export function timeAbove(obstacle: { h: number }): number {
  const need = clearanceOf(obstacle);
  const disc = GAME.jumpV * GAME.jumpV - 2 * GAME.gravity * need;
  if (disc <= 0) return 0;
  return (2 * Math.sqrt(disc)) / GAME.gravity;
}

/** 从「主角右边缘碰到障碍左边缘」到「障碍右边缘离开主角左边缘」要多久（秒）。 */
export function timeToPass(obstacle: { w: number }, speed: number): number {
  const reach = GAME.playerW + obstacle.w - GAME.hitInsetX * 2;
  return reach / Math.max(1, speed);
}

/** **能不能跳过去** —— 这局游戏成不成立就看它。
 *
 *  返回「在障碍上方的时间」减去「穿过去要花的时间」（秒）。 **正数才是可玩的**：
 *  正的那一段就是玩家按早按晚的容差。 早先这里是负的（跳起来还没落地，仙人掌已经
 *  把整段身位撞完了），而当时的测试只查了间距，所以没人发现。 测试现在逐个障碍、
 *  逐个速度查这个数，`game/hero.ts` 的主角尺寸也一起被它约束住。 */
export function passMargin(obstacle: { w: number; h: number }, speed: number): number {
  return timeAbove(obstacle) - timeToPass(obstacle, speed);
}

/** 最坏情况下的余量：最高的仙人掌 + 最快的速度。 */
export function worstPassMargin(): number {
  let worst = Infinity;
  for (const kind of Object.keys(OBSTACLE_SIZE) as ObstacleKind[]) {
    const margin = passMargin(OBSTACLE_SIZE[kind], GAME.speedMax);
    if (margin < worst) worst = margin;
  }
  return worst;
}

/** 障碍的权重随跑程缓慢变化：开局大多是一株一株的单株，过了 600 分左右才让
 *  双株和三株占到接近一半。 权重每段都 > 0，所以「每一种都会出现」仍成立；变化的是
 *  它们**多常**出现，不是有没有。 返回的是比例权重，pickKind 会按总和归一。 */
export function obstacleWeights(score: number): Record<ObstacleKind, number> {
  const t = clamp(score / 600, 0, 1);
  const small = 0.48 - 0.2 * t;
  const tall = 0.24 + 0.01 * t;
  const wide = 0.19 + 0.09 * t;
  const cluster = 0.09 + 0.1 * t;
  return { small, tall, wide, cluster };
}

function pickKind(random: () => number, score: number): ObstacleKind {
  const weights = obstacleWeights(score);
  const kinds = Object.keys(weights) as ObstacleKind[];
  let total = 0;
  for (const kind of kinds) total += weights[kind];
  let r = between(0, total, random);
  for (const kind of kinds) {
    if (r < weights[kind]) return kind;
    r -= weights[kind];
  }
  // random 被宿主换成 NaN / 越界时 between 已经把它夹进 [0,total]；这里只是兜底。
  return 'small';
}

/** 下一颗障碍。 种类决定盒子，变体只决定画哪一张 —— 两者各掷一次，所以"同一类
 *  障碍的几种剪影"会真的轮着出现，而不是和种类绑在一起。 */
function spawn(state: GameState): void {
  // 难度用**跑程分**（distance 折出来的那部分），不是显示分：连击是奖励，不该
  // 偷偷把下一株的权重也推快。
  const kind = pickKind(state.random, state.distance * GAME.scorePerPx);
  const size = OBSTACLE_SIZE[kind];
  const variant = Math.floor(between(0, OBSTACLE_VARIANTS[kind], state.random));
  const x = state.w + 2;
  state.obstacles.push({ kind, variant, x, w: size.w, h: size.h });
  if (between(0, 1, state.random) < GAME.starChance) {
    state.stars.push({
      x: x + Math.floor((size.w - STAR_SIZE.w) / 2),
      y: starTop(),
      w: STAR_SIZE.w,
      h: STAR_SIZE.h,
    });
  }
  state.spawnIn = minGap(state.speed) + between(0, GAME.gapExtra, state.random);
}

/** 新的一局。 最高分不重置 —— 它是这只宠物的记录，不是这一局的。 */
export function createGame(best: number, random: () => number, now: number, width?: number): GameState {
  const state: GameState = {
    phase: 'ready',
    w: sanitizeWidth(width),
    y: groundTop(),
    vy: 0,
    onGround: true,
    speed: GAME.speed0,
    distance: 0,
    score: 0,
    best: sanitizeBest(best),
    spawnIn: GAME.firstSpawnPx,
    obstacles: [],
    stars: [],
    streak: 0,
    starBonus: 0,
    hopReady: true,
    at: Number.isFinite(now) ? now : 0,
    diedAt: 0,
    random,
  };
  return state;
}

/** 舞台宽度变了（窗口缩放、换了个更窄的屏幕）。 障碍留着；云是天空层的，不归这里。 */
export function resizeGame(state: GameState, width: number): void {
  const next = sanitizeWidth(width);
  if (next === state.w) return;
  state.w = next;
}

/** 开局（也用于重开）。 时间戳重锚，否则第一帧的 dt 会是「弹窗开着的那几分钟」。 */
export function startRun(state: GameState, now: number): void {
  state.phase = 'run';
  state.y = groundTop();
  state.vy = 0;
  state.onGround = true;
  state.speed = GAME.speed0;
  state.distance = 0;
  state.score = 0;
  state.spawnIn = GAME.firstSpawnPx;
  state.obstacles.length = 0;
  state.stars.length = 0;
  state.streak = 0;
  state.starBonus = 0;
  state.hopReady = true;
  state.at = Number.isFinite(now) ? now : 0;
  state.diedAt = 0;
}

/** 空中能不能回旋：只在下落、且已经比顶点低了至少一个回旋高度的时候。 这个条件
 *  保证回旋的顶点不会超过原地起跳的顶点（所以不会撞出画布）；同时给了「按早了」
 *  一次救回来的机会，只是这一跳已经用掉了。 */
export function canAirHop(state: GameState): boolean {
  if (state.phase !== 'run' || state.onGround || !state.hopReady || state.vy <= 0) return false;
  return state.y >= groundTop() - jumpHeight() + airHopHeight();
}

/** 起跳 / 空中回旋。 站在地上是完整的一跳；下落越过半程之后还能再按一次回旋，
 *  一次起跳只有一次。 返回是否真的起跳/回旋了（驱动层拿它决定要不要叫醒时钟）。 */
export function jump(state: GameState): boolean {
  if (state.phase !== 'run') return false;
  if (state.onGround) {
    state.vy = -GAME.jumpV;
    state.onGround = false;
    return true;
  }
  if (canAirHop(state)) {
    state.vy = -GAME.airHopV;
    state.hopReady = false;
    return true;
  }
  return false;
}

/** 现在能不能重开一局（死亡后的冷却）。 */
export function canRestart(state: GameState, now: number): boolean {
  if (state.phase === 'ready') return true;
  if (state.phase !== 'over') return false;
  return now - state.diedAt >= GAME.restartGuardMs;
}

/** 玩家与一个障碍是否真的撞上了。 两个盒子都内缩 `hitInset` —— 像素画里擦着边
 *  过去应该是「好险」，不是「死了」。 */
export function hits(state: GameState, obstacle: Obstacle): boolean {
  const ax = GAME.playerX + GAME.hitInsetX;
  const ay = state.y + GAME.hitInsetY;
  const aw = GAME.playerW - GAME.hitInsetX * 2;
  const ah = GAME.playerH - GAME.hitInsetY * 2;
  const bx = obstacle.x + GAME.hitInsetX;
  const by = GAME.floor - obstacle.h + GAME.hitInsetY;
  const bw = obstacle.w - GAME.hitInsetX * 2;
  const bh = obstacle.h - GAME.hitInsetY * 2;
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

/** 玩家和一颗星星是否重叠。 星星的判定比碰撞盒大方（不内缩）—— 吃到奖励的
 *  判定不该比撞死更严。 */
export function touchesStar(state: GameState, star: Star): boolean {
  return GAME.playerX < star.x + star.w
    && GAME.playerX + GAME.playerW > star.x
    && state.y < star.y + star.h
    && state.y + GAME.playerH > star.y;
}

/** 推进一帧。 原地改 `state`，把这一帧发生了什么写进 `out`（复用它，不分配）。
 *  非 run 的阶段什么都不动 —— 时钟在睡，画面留着最后一帧。 */
export function stepGame(state: GameState, now: number, out?: StepResult): StepResult {
  const result: StepResult = out || { phase: state.phase, score: 0, best: 0, died: false, landed: false };
  result.died = false;
  result.landed = false;

  // 时刻也当输入来守：一个非有限的 `now` 如果被存进 `at`，位置会从此变成 NaN。
  const at = Number.isFinite(now) ? now : state.at;
  const dtMs = clamp(at - state.at, 0, GAME.maxStepMs);
  state.at = at;

  if (state.phase !== 'run') {
    result.phase = state.phase;
    result.score = state.score;
    result.best = state.best;
    return result;
  }

  const dt = dtMs / 1000;
  const travel = state.speed * dt;
  state.distance += travel;
  state.score = Math.min(
    GAME.bestMax,
    Math.floor(state.distance * GAME.scorePerPx) + state.starBonus,
  );
  // 速度跟着**连续**的里程涨，而不是跟着取整后的分数：分数只在显示上取整，一局的
  // 手感不该因为帧边界落在哪一格而变。
  state.speed = speedFor(state.distance * GAME.scorePerPx);

  // 跳跃：只有离地之后才受重力。 落地精确落在 groundTop 上，不留半个像素。
  if (!state.onGround) {
    state.vy += GAME.gravity * dt;
    state.y += state.vy * dt;
    if (state.y >= groundTop()) {
      state.y = groundTop();
      state.vy = 0;
      state.onGround = true;
      state.hopReady = true;
      result.landed = true;
    }
  }

  // 障碍左移、出屏的丢掉（原地 splice，不新建数组）。
  const obstacles = state.obstacles;
  for (let i = obstacles.length - 1; i >= 0; i--) {
    const o = obstacles[i];
    o.x -= travel;
    if (o.x + o.w < -4) obstacles.splice(i, 1);
  }

  // 星星和障碍一起左移：碰到就加连击分，漏过主角左边就清零。 走动和判定都在
  // 同一帧里做完，所以「看着从身上穿过去了却没吃到」不会发生。
  const stars = state.stars;
  for (let i = stars.length - 1; i >= 0; i--) {
    const star = stars[i];
    star.x -= travel;
    if (touchesStar(state, star)) {
      state.streak = Math.min(GAME.starComboMax, state.streak + 1);
      state.starBonus += GAME.starScore * state.streak;
      stars.splice(i, 1);
    } else if (star.x + star.w < GAME.playerX) {
      state.streak = 0;
      stars.splice(i, 1);
    }
  }
  state.score = Math.min(
    GAME.bestMax,
    Math.floor(state.distance * GAME.scorePerPx) + state.starBonus,
  );

  state.spawnIn -= travel;
  if (state.spawnIn <= 0) spawn(state);

  for (const obstacle of obstacles) {
    if (hits(state, obstacle)) {
      state.phase = 'over';
      state.diedAt = at;
      if (state.score > state.best) state.best = state.score;
      result.died = true;
      break;
    }
  }

  result.phase = state.phase;
  result.score = state.score;
  result.best = state.best;
  return result;
}

/** 下一次需要被叫醒是多久之后：跑着的时候贴帧；ready 页用慢一拍的节拍让
 *  她原地跑（不是开始这一局）；只有 over 不叫（等 `wake()`）。 */
export function nextWakeMs(state: GameState): number {
  if (state.phase === 'run') return GAME.frameMs;
  return state.phase === 'ready' ? GAME.readyFrameMs : Infinity;
}
