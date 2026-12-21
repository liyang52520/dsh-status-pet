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
// 只有一颗按钮：跳。 障碍是仙人掌（矮 / 高 / 双株），速度随分数上涨但有上限；
// 两个障碍之间的间距随速度变宽，保证「落地之后还来得及再跳一次」—— 这一条是
// **不变量**，测试直接拿 GAME 的旋钮把它算出来，而不是靠手感。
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
   *  59 px 不是随手挑的：面板要做成 1:1（131 × 131），宽度由字幕框定，高度就只能
   *  从舞台这里长出来 —— 1(边框) + 8(面板上内边距) + 4 + 59 + 3 + 11(字幕) + 4
   *  + 5 + 29(键) + 7 = 131。 改它等于改面板形状，不是改游戏难度；`test/game.test.ts`
   *  拿 CSS 里的那几个数把这条等式算一遍，改歪了会红。 */
  h: 59,
  /** 地面点线所在的行；她的脚底就是这一行。 离底边 3 px —— 那 3 px 是地面点线自己的
   *  高度（`theme.ts` 的 `bottom:2px;height:2px`），地面线踩在她脚下而不是穿过脚。 */
  floor: 56,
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
   *  最高点 **15 px**、滞空 **0.70 s**。 这两个数是从「跳得过去」反推的：最高的
   *  仙人掌 10 px，盒底要抬到 8 px 以上才过得去；滞空越长，玩家按早按晚都还有救。
   *  改之前是 19 px / 0.45 s —— 更快更飘，而且配 13 px 的仙人掌时窗口是负的。
   *
   *  为什么不是更高：她的盒子 25 px，地面在 56 行，抬 15 px 之后头顶还剩 16 px 的
   *  天空。 再高就贴到画布上沿了 —— 这一局的天花板是**场地高度**，不是想象力。
   *
   *  为什么这么"飘"（0.70 s 滞空对一个这么矮的场地是长的）：容差 = 滞空 − 穿过去
   *  的时间，滞空直接就是玩家的反应时间。 用重力换滞空，跳起来的手感反而更松。 */
  gravity: 245,
  jumpV: 86,

  /** 起跑速度、最高速度（px/s），以及每 100 分加速多少。
   *
   *  起跑 84 px/s ≈ 2.6 个身位每秒，是"跑起来"而不是"飘过去"。 加速到 124 就封顶：
   *  再快下去，障碍之间的反应时间会掉到 200 ms 以下，那不是变难，是变不讲理。 */
  speed0: 84,
  speedMax: 124,
  speedGain: 16,

  /** 每前进 1 px 记多少分（4 px 一分）。 */
  scorePerPx: 0.25,

  /** 障碍间距 = gapBase + 速度 × gapPerSpeed，再加 [0, gapExtra] 的随机。
   *
   *  下限的意义是"落地之后还来得及再跳"：滞空 0.62 s × 最高速 124 = 77 px，加上
   *  最宽的障碍 11 px 和身位 21 px —— 所以 100 + 速度 × 0.45 在最坏情况下仍有富余。 */
  gapBase: 100,
  gapPerSpeed: 0.45,
  gapExtra: 56,

  /** 开局先跑这么远，第一个障碍才出现。 比一个屏宽多一点：先让她跑两步，别一睁眼
   *  就撞上。 */
  firstSpawnPx: 150,

  /** 一帧最多推进多少毫秒（后台回来 / 首帧 dt 很大）。 */
  maxStepMs: 64,

  /** 跑起来时希望多久被叫醒一次（驱动层直接把它交给限期时钟）。 */
  frameMs: 16,

  /** 碰撞盒的内缩：擦到边不算死，像素画里那半个像素的误差不该要命。
   *
   *  **横向只能收 1，两边都是。** 仙人掌只有 5 px 宽，收 2 就剩 1 px、收 3 直接变成
   *  **负数** —— 横向盒子翻负之后 AABB 永远不重叠，那一局就成了"跑不完也死不掉"。
   *  这不是理论：加宽主角时先把这里写成 3，`test/game.test.ts` 的碰撞用例当场红了。 */
  hitInsetX: 1,
  hitInsetY: 2,

  /** 死了之后这么久才接受重开，免得同一下按键把新一局也点掉。 */
  restartGuardMs: 400,

  /** 最高分的上限：屏上只画五位，再大也画不出来。 */
  bestMax: 99999,
} as const;

export type GamePhase = 'ready' | 'run' | 'over';

/** 障碍的三种样子。 尺寸就是 art.ts 里那三张仙人掌的像素尺寸。 */
export type ObstacleKind = 'small' | 'tall' | 'wide';

export const OBSTACLE_SIZE: Record<ObstacleKind, { w: number; h: number }> = {
  small: { w: 5, h: 7 },
  tall: { w: 5, h: 10 },
  wide: { w: 11, h: 7 },
};

/** 云飘的那一条带子（上沿到上沿）：舞台**最上面 30%** 的天空。 写成比例是因为它
 *  量的是"天空有多高"，而天空是跟着 `GAME.h` 长的 —— 写死 4..13 在 44 px 的舞台上是
 *  顶部三成，到了 `GAME.h` 就全挤在最上面、底下空出一片。 上沿 4 给开局那两句提示
 *  留位置（它压在天空最上面 ~12px，自带绿底垫片，压在云上不碍事）。 */
const CLOUD_BAND: readonly [number, number] = [4, Math.round(GAME.h * 0.3)];

/** 一朵云：纯装饰，不参与碰撞（和真机一样，云只是背景）。 */
export interface Cloud {
  x: number;
  y: number;
}

export interface Obstacle {
  kind: ObstacleKind;
  /** 左边缘，px。 */
  x: number;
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
  clouds: Cloud[];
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

function pickKind(random: () => number): ObstacleKind {
  const r = between(0, 1, random);
  // 矮的多、高的少：高的要求跳得早，偶尔来一个就够紧张了。
  return r < 0.5 ? 'small' : r < 0.82 ? 'wide' : 'tall';
}

function spawn(state: GameState): void {
  const kind = pickKind(state.random);
  const size = OBSTACLE_SIZE[kind];
  state.obstacles.push({ kind, x: state.w + 2, w: size.w, h: size.h });
  state.spawnIn = minGap(state.speed) + between(0, GAME.gapExtra, state.random);
}

function resetClouds(state: GameState): void {
  state.clouds.length = 0;
  state.clouds.push(
    { x: Math.round(state.w * 0.62), y: CLOUD_BAND[0] + 2 },
    { x: Math.round(state.w * 0.18), y: CLOUD_BAND[1] - 2 },
  );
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
    clouds: [],
    at: Number.isFinite(now) ? now : 0,
    diedAt: 0,
    random,
  };
  resetClouds(state);
  return state;
}

/** 舞台宽度变了（窗口缩放、换了个更窄的屏幕）。 障碍留着，云重新摆一次。 */
export function resizeGame(state: GameState, width: number): void {
  const next = sanitizeWidth(width);
  if (next === state.w) return;
  state.w = next;
  for (const cloud of state.clouds) {
    if (cloud.x > next) cloud.x = Math.round(next * 0.5);
  }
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
  state.at = Number.isFinite(now) ? now : 0;
  state.diedAt = 0;
  resetClouds(state);
}

/** 起跳。 只有站在地上才跳得起来 —— 二段跳会让「什么时候跳」失去意义。
 *  返回是否真的起跳了（驱动层拿它决定要不要叫醒时钟）。 */
export function jump(state: GameState): boolean {
  if (state.phase !== 'run' || !state.onGround) return false;
  state.vy = -GAME.jumpV;
  state.onGround = false;
  return true;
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
  state.score = Math.floor(state.distance * GAME.scorePerPx);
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

  state.spawnIn -= travel;
  if (state.spawnIn <= 0) spawn(state);

  // 云：更慢的视差，飘出去就从右边再来一朵。
  for (const cloud of state.clouds) {
    cloud.x -= travel * 0.25;
    if (cloud.x < -10) {
      cloud.x = state.w + between(4, 30, state.random);
      cloud.y = Math.round(between(CLOUD_BAND[0], CLOUD_BAND[1], state.random));
    }
  }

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

/** 下一次需要被叫醒是多久之后：跑着的时候贴帧，其余时候不叫（等 `wake()`）。
 *  驱动层直接把它交给限期时钟（player/scheduler.ts）。 */
export function nextWakeMs(state: GameState): number {
  return state.phase === 'run' ? GAME.frameMs : Infinity;
}
