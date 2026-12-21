// 那局游戏的**驱动层**：把 src/game/engine.ts 的状态画到一块 canvas 上。
//
// 它和 platform/roam.ts 是同一种东西 —— 一台玩具的驱动，三条纪律一样：
//
//   1. **共用一帧**。 不新开 rAF，注册到 platform/clock.ts 那个共享 ticker 上；隐藏
//      标签页一起停，弹窗关掉就整个摘掉。
//   2. **该睡就睡**。 `run` 贴帧；`ready` 按 `readyFrameMs` 慢一拍地醒来，只为让
//      她原地跑（不推进世界）；`over` 先按死亡动画自己的 frameMs 醒来把"摔倒→趴地"
//      演完，之后返回 `Infinity` 等 `press()` / `wake()`。
//   3. **量一次宽度**。 舞台宽度只在挂载和容器真的改尺寸时量（ResizeObserver 有就用），
//      每帧读 `clientWidth` 会强制同步排版。
//
// 坐标是**逻辑像素**：高度 `GAME.h`（= 舞台的 CSS 高度，两边同一个数），宽度是量出来
// 的那个数。 画布 backing store 是逻辑尺寸的 4 倍（整数倍 —— AGENTS 的规矩），CSS 盒子
// 就是逻辑尺寸，于是屏幕上一个逻辑像素正好落在 4 个 backing 像素上，
// `image-rendering:pixelated` 不会露馅，也不会糊。 画布本身**透明**：液晶的绿底和扫描线
// 在它下面，只有画了东西的像素才有墨。
//
// 一帧就是「清空 + 重画」。 整块画布只有几百个逻辑像素宽、`GAME.h` 高（75 × 120 ≈ 9k），
// 比 dirty-rect 的记账便宜；ready 的原地跑用慢拍，run 每帧画，over 只把死亡动画演完就停笔。
//
// 主角**不是**这里画的像素：她来自皮肤自己的动作库（`game/hero.ts` 挑帧、量盒子），
// 这里只负责把她按 `LCD_ZOOM` 贴到 `state.y` 上。 仙人掌、星星、地面、分数还是
// `game/art.ts` 的 ASCII 行 —— 那些是这局游戏的布景，不是她。（云已经是 DOM 天空层。）

import { addTicker } from './clock.ts';
import { spriteBitmap } from './bitmap.ts';
import type { Waker } from '../player/scheduler.ts';
import { CACTUS_ART, DIGITS, DIGIT_GAP, DIGIT_W, STAR_ART, STAR_SIZE } from '../game/art.ts';
import type { CactusKind } from '../game/art.ts';
import { heroFor } from '../game/hero.ts';
import type { Hero, HeroPose } from '../game/hero.ts';
import { LCD_ZOOM } from '../skin/geometry.ts';
import type { Artwork } from '../skin/model.ts';
import {
  GAME,
  canRestart,
  createGame,
  groundTop,
  jump,
  nextWakeMs,
  resizeGame,
  startRun,
  stepGame,
} from '../game/engine.ts';
import type { GamePhase, GameState, StepResult } from '../game/engine.ts';

/** 画布 backing store 相对逻辑像素的倍数（整数 —— 见文件头）。 */
const SCALE = 4;
/** 墨色。 和 theme.ts 里液晶那一串 rgba(47,58,24,…) 是同一个颜色。 */
const INK = 'rgb(47,58,24)';
/** 换一帧跑姿的里程（px）：按**跑过的距离**轮播整组跑姿，而不是按时间 —— 加速之后
 *  腿的频率跟着快，看着才像在跑。 一个迈步 ≈ 21 px（`speed0` 84 px/s 下约 0.25 s
 *  一帧，8 帧一轮 ≈ 2 s），和 `hero.run` 的帧数无关：帧多了步频不变。 */
const STRIDE_PX = 7;
/** 时间断层超过它就算"被暂停过"：重锚，不补跑（后台回来不该被瞬移的障碍撞死）。 */
const GAP_MS = 250;

export interface GameOptions {
  /** 画布。 它的 width/height/style 由这里独占。 */
  canvas: HTMLCanvasElement;
  /** 量宽度的容器（液晶舞台）。 */
  container: HTMLElement | null;
  /** 存下来的最高分。 */
  best: number;
  /** 主角从哪份美术里来。 弹窗传 `documentOf(bestSkin().name)`；没有就是 null（不画人）。 */
  hero?: Artwork | null;
  random?: () => number;
  /** 阶段变了（ready → run → over）。 弹窗据此显示提示文字和 aria。 */
  onPhase?: (phase: GamePhase, score: number, best: number) => void;
  /** 最高分涨了（只在撞死那一刻发生一次）。 弹窗据此落盘。 */
  onBest?: (best: number) => void;
}

/** `startGame` 的返回值：可调用的 disposer + `wake()` + 那颗**唯一的按钮**。 */
export interface GameHandle extends Waker {
  /** 按一下（空格 / 点屏幕 / 上箭头）：开局、跳、重开 —— 一个键三件事。 */
  press(): void;
}

// ── 像素数据：挂载时解析一次，之后每帧只扫横向的连续段 ──
//
// 一个 sprite 变成「每行有哪几段实心像素」，于是每段一次 fillRect，而不是一个像素一次。
// 20×18 的恐龙因此是十几次 fillRect 而不是三百次。

interface Run {
  y: number;
  x: number;
  w: number;
}

function toRuns(rows: readonly string[], ch: string): Run[] {
  const out: Run[] = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    let x = 0;
    while (x < row.length) {
      if (row[x] !== ch) {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x] === ch) x++;
      out.push({ y, x: start, w: x - start });
    }
  }
  return out;
}

/** 每一类仙人掌的**每一种剪影**各自的横向连续段。 引擎只给 `kind` + `variant`，
 *  这里按下标取 —— 于是"同一类障碍长得不一样"不需要引擎知道任何一张图。 */
const CACTUS_RUNS: Record<CactusKind, Run[][]> = Object.fromEntries(
  (Object.keys(CACTUS_ART) as CactusKind[]).map((kind) => [
    kind,
    CACTUS_ART[kind].map((rows) => toRuns(rows, '#')),
  ]),
) as Record<CactusKind, Run[][]>;

const DIGIT_RUNS: Record<string, Run[]> = Object.fromEntries(
  Object.keys(DIGITS).map((key) => [key, toRuns(DIGITS[key], '#')]),
);
const STAR_RUNS: Run[] = toRuns(STAR_ART, '#');

function paint(ctx: CanvasRenderingContext2D, runs: Run[], ox: number, oy: number, alpha: number): void {
  ctx.globalAlpha = alpha;
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    ctx.fillRect(ox + run.x, oy + run.y, run.w, 1);
  }
  ctx.globalAlpha = 1;
}

/** 分数：靠右画，五位封顶。 5×7 的数字，字距 1 px。 */
function paintScore(ctx: CanvasRenderingContext2D, score: number, width: number): void {
  // 五位补零，和真机那局一样：分数的位数不会随着跑远而让数字左右横跳。
  const text = String(Math.max(0, Math.min(GAME.bestMax, Math.floor(score)))).padStart(5, '0');
  const advance = DIGIT_W + DIGIT_GAP;
  const total = text.length * advance - DIGIT_GAP;
  let x = width - 3 - total;
  // 贴着顶边留 2 px：分数是屏上唯一的数字，压到边线就糊了。
  const y = 2;
  ctx.fillStyle = INK;
  for (let i = 0; i < text.length; i++) {
    const runs = DIGIT_RUNS[text[i]];
    if (runs) paint(ctx, runs, x, y, 1);
    x += advance;
  }
}

function paintGround(ctx: CanvasRenderingContext2D, width: number): void {
  ctx.fillStyle = INK;
  // 2 px 实线 + 2 px 空：真机那条基线是虚线，不是一条实线。
  for (let x = 0; x < width; x += 4) {
    ctx.fillRect(x, GAME.floor, Math.min(2, width - x), 1);
  }
}

/** 连击：左上角一颗小星 + 当前连击数；没连上（0）就不画。 它和右上角的分数同高，
 *  不占角色地面那一条，也不和开局提示同时出现（提示只在 ready 页）。 */
function paintStreak(ctx: CanvasRenderingContext2D, streak: number): void {
  if (streak <= 0) return;
  paint(ctx, STAR_RUNS, 3, 3, 1);
  const runs = DIGIT_RUNS[String(Math.min(GAME.starComboMax, Math.floor(streak)))];
  if (runs) paint(ctx, runs, 3 + STAR_SIZE.w + 1, 2, 1);
}

// ── 主角 ──
//
// 她是**皮肤自己的像素**，不是 art.ts 里画的：`hero.ts` 从动作库里挑出跑姿和死亡动画，
// 量出内容包围盒，这里把那块按 LCD_ZOOM 贴到画布上。 起跳/滞空不换另一套跳姿，继续
// 演奔跑动画（和落地、摔倒趴地接得上）。
//
// 三个坑，都在这儿处理：
//
//   1. **锚点**。 每帧的内容包围盒不一样高（跑 A 91 行、死亡动画趴姿 63 行），直接按
//      左上角贴会让她的脚上下抖。 所以对齐的是**脚底**：`boxBottom` 那一行落在盒子的底边上。
//   2. **只贴内容**。 裁掉 128 画布四周的空白 —— 不裁的话 128 px 按 1/4 缩是 32 px，
//      而她只占 21 px，画上去会小得看不出是谁。
//   3. **整数像素**。 `Math.round` 落点，`imageSmoothingEnabled = false` 已经由
//      `resize` 设好；1/4 的缩放靠 drawImage 的源矩形是整数、目标是 4 倍整数倍。
//
// 贴图的源是 `spriteBitmap`（platform/bitmap.ts）的预渲染位图：同一帧在同一个缩放上
// 只解析一次，之后的帧只是一次 drawImage。 缓存拿不到位图（宿主不给 canvas）时退回
// `drawSprite` 逐像素 fillRect —— 和 raster.ts 的约定一样，慢但画得一样。

/** 主角这一帧要贴的那块，换算成画布上的目标矩形。 */
interface HeroBlit {
  source: CanvasImageSource;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

function blitFor(
  pose: HeroPose,
  hero: Hero,
  palette: string[],
  y: number,
): HeroBlit | null {
  const bitmap = spriteBitmap(pose.sprite, palette, 1);
  if (!bitmap) return null;
  // 映射是「sprite 坐标 → 画布坐标」的一条直线：盒子上边界 `boxTop` 落在 `y`，
  // 一个 sprite px 走 `LCD_ZOOM`。 于是**每一个姿势**都按自己在盒子里的位置摆 ——
  // 跑 A 的包围盒比跳矮 9 行，它就自动往下贴 9 行，脚底不会跟着上下抖。
  // （早先按"脚底对齐"写，跳的包围盒比跑的高，脚就被顶起来 2 px 悬在空中。）
  //
  // **取整的是两条边，不是宽高。** 先 `Math.round(sh × zoom)` 再落位的话，0.25 px 的
  // 小数会在不同姿势上取到不同方向：跑 B 的 90 行算出 22.5，向上取整之后她就比地面
  // 多出 1 px —— 站进地里。 两条边各自取整，底边就恒等于 `round(y + boxH × zoom)`，
  // 站在地上时正好是 `floor`。
  const dy = Math.round(y + (pose.sy - hero.boxTop) * LCD_ZOOM);
  const bottom = Math.round(y + (pose.sy + pose.sh - hero.boxTop) * LCD_ZOOM);
  return {
    source: bitmap,
    sx: pose.sx,
    sy: pose.sy,
    sw: pose.sw,
    sh: pose.sh,
    dx: GAME.playerX,
    dy,
    dw: Math.round(pose.sw * LCD_ZOOM),
    dh: bottom - dy,
  };
}

function paintHero(
  ctx: CanvasRenderingContext2D,
  hero: Hero,
  palette: string[],
  pose: HeroPose,
  y: number,
): void {
  const blit = blitFor(pose, hero, palette, y);
  if (!blit) return;
  // 她**朝右**跑，而素材里她朝左。 仙人掌从右边来，人朝左跑就等于是倒着跑 —— 这不是
  // 口味问题，是这局读不读得懂的问题。 镜像用 `scaleX(-1)` 围着画布做，和
  // platform/roam.ts 里走路的朝向是同一个约定（那边也是 `scaleX(-1)`），两个驱动
  // 不该用两套翻法。
  //
  // 镜像必须在**逻辑像素**上翻：`drawImage` 的目标矩形自己先算好整数位置，翻转之后再
  // 落回去，落点仍是整数，`pixelated` 不会因为半个像素的错位而糊掉。
  ctx.save();
  ctx.translate(blit.dx + blit.dw, blit.dy);
  ctx.scale(-1, 1);
  ctx.drawImage(
    blit.source,
    blit.sx, blit.sy, blit.sw, blit.sh,
    0, 0, blit.dw, blit.dh,
  );
  ctx.restore();
}

/** 撞死之后第 `elapsedMs` 毫秒该画哪一帧：按动作自己的 frameMs 走，走完停在最后一张趴姿。 */
function deathPoseAt(hero: Hero, elapsedMs: number): HeroPose {
  const frames = hero.death;
  if (frames.length <= 1 || !(hero.deathFrameMs > 0) || !Number.isFinite(elapsedMs)) {
    return hero.dead;
  }
  const index = Math.min(frames.length - 1, Math.max(0, Math.floor(elapsedMs / hero.deathFrameMs)));
  return frames[index];
}

/** 死亡动画还没播完时，下一次换帧要等多久（ms）；播完返回 Infinity（和引擎的 over 一样睡）。 */
function deathWakeMs(hero: Hero | null, elapsedMs: number): number {
  if (!hero || !(hero.deathMs > 0) || !(hero.deathFrameMs > 0)) return Infinity;
  if (!Number.isFinite(elapsedMs) || elapsedMs >= hero.deathMs) return Infinity;
  const elapsed = Math.max(0, elapsedMs);
  const remaining = hero.deathMs - elapsed;
  const nextFrameAt = (Math.floor(elapsed / hero.deathFrameMs) + 1) * hero.deathFrameMs;
  const wait = nextFrameAt - elapsed;
  return Math.max(1, Math.min(remaining, wait));
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/** 开始一局。 驱动跟着**游戏页**活：翻走时弹窗整个摘掉它（画布一起卸载），翻回来
 *  是新的一局 —— 一局小恐龙没有"在屏幕外暂停"的意义，所以这里没有 `hold`。 */
export function startGame(opts: GameOptions): GameHandle {
  const canvas = opts.canvas;
  const random = opts.random || Math.random;

  /** 存下来的最高分。 破了就地更新，撞死那一刻交给 `onBest` 落盘。 */
  let best = opts.best;
  const state: GameState = createGame(best, random, nowMs(), measureWidth());
  const result: StepResult = { phase: state.phase, score: 0, best: 0, died: false, landed: false };

  // 主角：皮肤的文档 + 它自己的调色板。 文档缺席（皮肤还没有美术）时退回 art.ts 那套
  // 画法是不可能的 —— 恐龙已经删了 —— 所以干脆不画人，仙人掌照跑：一局没有主角的
  // 游戏也比如一只借来的恐龙好，至少它不撒谎。
  const heroArt = opts.hero || null;
  const hero = heroArt ? heroFor(heroArt) : null;
  const palette = heroArt ? heroArt.palette : [];

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
  }

  /** 上一次画到画布上的阶段：变了就通知弹窗（提示文字、aria）。 */
  let reported: GamePhase | null = null;
  /** 画布当前的逻辑宽度，和 state.w 一起维护（两者不一致就重设 backing store）。 */
  let width = state.w;
  /** ready 页的**视觉**跑程：只拿来挑跑姿帧，不推进障碍/分数。 */
  let readyTravel = 0;
  /** 从 ready 按下开局时接着原来的跑姿相位走，让脚步不因为开局而跳一下。 */
  let runPoseOffset = 0;

  function measureWidth(): number {
    const container = opts.container;
    if (!container) return GAME.w;
    const value = container.clientWidth;
    return value > 0 ? value : GAME.w;
  }

  /** 画布尺寸跟着逻辑宽度走。 只在宽度真的变了的时候碰 DOM（改 width 会清空画布）。 */
  function resize(next: number): void {
    if (next === width && canvas.width === next * SCALE) return;
    width = next;
    canvas.width = next * SCALE;
    canvas.height = GAME.h * SCALE;
    canvas.style.width = next + 'px';
    canvas.style.height = GAME.h + 'px';
    canvas.style.imageRendering = 'pixelated';
    if (ctx) {
      ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
      ctx.imageSmoothingEnabled = false;
    }
  }

  function report(phase: GamePhase, score: number, best: number): void {
    if (phase === reported) return;
    reported = phase;
    if (opts.onPhase) opts.onPhase(phase, score, best);
  }

  function draw(now: number): void {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, GAME.h);
    ctx.fillStyle = INK;

    paintGround(ctx, width);

    for (const star of state.stars) {
      paint(ctx, STAR_RUNS, Math.round(star.x), star.y, 1);
    }

    for (const obstacle of state.obstacles) {
      const variants = CACTUS_RUNS[obstacle.kind];
      const runs = variants && variants[obstacle.variant];
      if (runs) paint(ctx, runs, Math.round(obstacle.x), GAME.floor - obstacle.h, 1);
    }

    if (hero) {
      const stride = state.phase === 'ready' ? readyTravel : state.distance + runPoseOffset;
      const over = state.phase === 'over';
      // 起跳/滞空也接着演奔跑动画（不切到另一套跳姿）：落地和撞死摔倒都从同一套跑姿
      // 接过去，动作才连贯。 里程一直在涨，所以滞空时腿照样在迈。
      const pose = over
        ? deathPoseAt(hero, now - state.diedAt)
        : hero.run[Math.floor(stride / STRIDE_PX) % hero.run.length];
      // 撞死之后直接贴着地面线摆：哪怕她是跳在半空撞上的，也是摔到地上趴着。
      paintHero(ctx, hero, palette, pose, over ? groundTop() : state.y);
    }

    // 分数只在**跑着的时候**画。 开局那一屏上它一定是 00000（没什么可说的），撞死之后
    // 屏上的提示已经把这一局和最高分都说了 —— 三样东西挤在同一块屏上只会互相压字。
    if (state.phase === 'run') paintScore(ctx, state.score, width);
    if (state.phase === 'run') paintStreak(ctx, state.streak);
  }

  function tick(now: number): number {
    // 时间断层（刚被暂停、刚开局、标签页刚从后台回来）：重锚到"上一帧"，不补跑。
    // engine 自己还有 maxStepMs 的钳制，这里是驱动层更干脆的一刀：**不补**。
    if (now - state.at > GAP_MS) state.at = now - GAME.frameMs;

    // 还在等开局，她的腿也不停：用和 run 同一个 STRIDE_PX 累计视觉里程，
    // 但只改画哪一帧，不碰 state.distance / 障碍 / 分数。 到 `press()` 开局时
    // 把这份相位交棒给 `runPoseOffset`，脚步接得上。
    if (state.phase === 'ready') {
      readyTravel += (state.speed * Math.max(0, now - state.at)) / 1000;
    }

    stepGame(state, now, result);
    if (result.died && state.best > best) {
      best = state.best;
      if (opts.onBest) opts.onBest(best);
    }
    report(state.phase, state.score, state.best);
    draw(now);
    const wake = nextWakeMs(state);
    if (state.phase === 'over') {
      // 世界已经冻住（引擎让 over 睡），但摔倒→趴稳还要演完这几帧才真正睡下去。
      const deathWake = deathWakeMs(hero, now - state.diedAt);
      if (Number.isFinite(deathWake)) return deathWake;
    }
    return wake;
  }

  resize(state.w);
  const off = addTicker(tick);

  // 宽度：挂载量一次，容器改尺寸时重量（并立刻唤醒 —— 限期调度此刻可能正睡在
  // 一帧之外）。
  let observer: { observe: (target: Element) => void; disconnect: () => void } | null = null;
  if (opts.container && typeof ResizeObserver !== 'undefined') {
    try {
      observer = new ResizeObserver(() => {
        const next = measureWidth();
        resizeGame(state, next);
        resize(state.w);
        off.wake();
      });
      observer.observe(opts.container);
    } catch {
      observer = null;
    }
  }

  const handle = (() => {
    off();
    if (observer) observer.disconnect();
  }) as GameHandle;
  handle.wake = () => off.wake();
  handle.press = () => {
    const now = nowMs();
    if (state.phase === 'ready' || state.phase === 'over') {
      // 冷却：刚撞死那一下的按键不该把新一局也点掉（同一下按键会同时到达 keydown 和
      // click，没有这道闸门就是"一松手就又撞死一次"）。
      if (!canRestart(state, now)) return;
      const fromReady = state.phase === 'ready';
      startRun(state, now);
      runPoseOffset = fromReady ? readyTravel : 0;
      // 刚开局/刚重开：把时刻锚到"上一帧"，第一帧的 dt 才是 16ms 而不是"弹窗开着
      // 的那几分钟"。 **只有这一条路重锚** —— 跳跃也重锚的话，每跳一次就吞掉一点里程。
      state.at = now - GAME.frameMs;
    } else {
      jump(state);
    }
    off.wake();
  };
  return handle;
}
