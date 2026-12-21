// 弹窗里那局小恐龙（src/game/engine.ts）。
//
// 它守四件事，全是"没有浏览器也会错"的那类：
//   · 一局**玩得下去**：跳得起来、落得下去、障碍真的会来、撞上真的会死 —— 而不是
//     一个只会滚动的装饰；
//   · 难度**不会变成死局**：速度涨、间距跟着涨，最坏情况下"落地之后还来得及再跳"，
//     这条不变量直接用 GAME 的旋钮算出来，而不是靠手感；
//   · 时间**帧率无关**：按上一次推进的时刻算 dt，一帧有上限（后台回来不瞬移），
//     非有限的 `now` 不会把位置污染成 NaN；
//   · 分数**不撒谎**：只涨不跌、撞死时定格、最高分只增不减，脏数据进不来。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GAME,
  OBSTACLE_SIZE,
  airTimeMs,
  canRestart,
  createGame,
  groundTop,
  hits,
  jump,
  jumpHeight,
  minGap,
  nextWakeMs,
  passMargin,
  resizeGame,
  sanitizeBest,
  sanitizeWidth,
  speedFor,
  startRun,
  stepGame,
  timeAbove,
  timeToPass,
  worstPassMargin,
} from '../src/game/engine.ts';
import type { GameState, StepResult } from '../src/game/engine.ts';

/** 一个确定的伪随机源：同一个种子给同一串数，于是断言可重复。
 *
 *  前几个输出先丢掉 —— 线性同余的头一个数几乎是「种子 × 乘数」，相邻的种子给出的
 *  值挤在一个很窄的区间里（种子 1..20 全落在 0.23..0.24），拿它去测「随机是真的」
 *  会得到一个假的结论。 预热之后才是真正散开的。 */
function lcg(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 8; i++) next();
  return next;
}

/** 跑一段时间，返回跑完之后的 state 和这一路的分数。 */
function run(state: GameState, ms: number, dt = 16): { state: GameState; ticks: number } {
  const out: StepResult = { phase: state.phase, score: 0, best: 0, died: false, landed: false };
  let now = state.at;
  const end = state.at + ms;
  let ticks = 0;
  while (now < end) {
    now = Math.min(now + dt, end);
    stepGame(state, now, out);
    ticks++;
    if (out.died) break;
  }
  return { state, ticks };
}

test('跳跃：起跳之后真的离地、落回地面，最高点高过最高的仙人掌', () => {
  const state = createGame(0, lcg(1), 0);
  startRun(state, 0);
  assert.equal(state.onGround, true);
  assert.equal(state.y, groundTop(), '开局站在地面上');

  assert.equal(jump(state), true, '站在地上跳得起来');
  assert.equal(state.onGround, false);
  assert.equal(jump(state), false, '空中不能再跳一次（没有二段跳）');

  // 记录这一跳的最高点。
  let top = state.y;
  let now = 0;
  let landedAt = 0;
  for (let i = 0; i < 200 && !state.onGround; i++) {
    now += 8;
    stepGame(state, now);
    top = Math.min(top, state.y);
    if (state.onGround) landedAt = now;
  }
  assert.equal(state.onGround, true, '最后一定落回地面');
  assert.equal(state.y, groundTop(), '落地精确落在地面上，不留半像素');

  const height = groundTop() - top;
  assert.ok(height > 12, `跳得起来：最高点 ${height}px`);
  assert.ok(Math.abs(height - jumpHeight()) <= 1.5, '最高点符合 v²/2g');
  assert.ok(jumpHeight() > OBSTACLE_SIZE.tall.h - GAME.playerH + 6,
    '跳得过最高的仙人掌，而且有余量');
  assert.ok(Math.abs(landedAt - airTimeMs()) <= 24, `滞空 ${landedAt}ms ≈ 2v/g`);
});

// ── 这一局成不成立，就看下面这组 ──
//
// 用户的原话是"我玩了十几次，都是第一次碰见障碍物就死了，跳不过去"。 那一版全绿，
// 因为测试只验了「落地之后还来得及再跳」（间距不变量），没验「跳起来到底过不过得去」。
//
// 这两件事不是一回事。 过不过得去是一个**时间窗口**：从她的右边缘碰到仙人掌，到仙人掌
// 整个离开她的左边缘，这段时间里盒子必须一直高过仙人掌顶。 窗口减去穿过去的时间，剩下
// 的才是玩家按早按晚的容差 —— 它曾经是**负的**，也就是怎么按都死。

test('跳得过去：每一种仙人掌、每一个速度，窗口都是正的而且够宽', () => {
  for (const kind of ['small', 'tall', 'wide'] as const) {
    const size = OBSTACLE_SIZE[kind];
    for (const speed of [GAME.speed0, GAME.speedMax]) {
      const above = timeAbove(size);
      const pass = timeToPass(size, speed);
      const margin = passMargin(size, speed);

      assert.ok(above > 0, `${kind}@${speed}：跳得到那个高度（窗口 ${above.toFixed(3)}s）`);
      assert.ok(
        margin > 0,
        `${kind}@${speed}：跳得过去 —— 在障碍上方 ${(above * 1000).toFixed(0)}ms，` +
        `穿过去 ${(pass * 1000).toFixed(0)}ms，容差 ${(margin * 1000).toFixed(0)}ms`,
      );
      // 容差是"人类反应时间"这个量级。 150ms 是一条硬线：低于它，看见障碍再按已经
      // 来不及，那不是难，是耍赖。
      assert.ok(
        margin >= 0.15,
        `${kind}@${speed}：容差 ${(margin * 1000).toFixed(0)}ms 太窄，至少要有 150ms`,
      );
    }
  }
});

test('跳得过去：最坏情况（最高 + 最快）也要留够容差', () => {
  const worst = worstPassMargin();
  assert.ok(worst > 0, `最坏情况的容差是 ${(worst * 1000).toFixed(0)}ms，必须是正的`);
  assert.ok(worst >= 0.2, `最坏情况至少 200ms 容差，实际 ${(worst * 1000).toFixed(0)}ms`);
});

test('跳得过去：这条不变量真的抓得住旧参数（回归钉子）', () => {
  // 旧参数下三种仙人掌的窗口**全是负的**，而那套参数曾经是全绿的。
  // 把当时的数字直接算一遍：只要哪天有人把跳跃调回"更快更飘"，这里会先说话。
  const oldGravity = 760;
  const oldJumpV = 172;
  const oldPlayerW = 20;
  const oldSpeed0 = 46;
  const oldObstacles = { small: { w: 5, h: 9 }, tall: { w: 5, h: 13 }, wide: { w: 11, h: 9 } };
  for (const size of Object.values(oldObstacles)) {
    const disc = oldJumpV * oldJumpV - 2 * oldGravity * Math.max(0, size.h - 2);
    const above = disc > 0 ? (2 * Math.sqrt(disc)) / oldGravity : 0;
    const pass = (oldPlayerW + size.w - 4) / oldSpeed0;
    assert.ok(above < pass, '旧参数：跳起来还没落地，仙人掌已经撞完了 —— 所以当时必死');
  }
  // 而现在的参数是反过来的。
  assert.ok(worstPassMargin() > 0, '现在的参数：窗口是正的');
});

test('障碍：真的会来，从屏幕右边进来，然后一直往左扫', () => {
  const state = createGame(0, lcg(7), 0);
  startRun(state, 0);
  const out: StepResult = { phase: 'run', score: 0, best: 0, died: false, landed: false };
  let now = 0;
  // 一直不跳，直到第一颗障碍出现 —— 它必须是从右边缘外面摆进来的。
  while (state.obstacles.length === 0 && now < 10_000) {
    now += 16;
    stepGame(state, now, out);
  }
  assert.equal(state.obstacles.length, 1, '跑了几秒之后屏上应该有障碍');
  const first = state.obstacles[0];
  assert.ok(first.x >= state.w, `新障碍从右边缘外进来（x=${first.x}，屏宽 ${state.w}）`);
  assert.ok(OBSTACLE_SIZE[first.kind].h === first.h, '尺寸和它的种类对得上');

  // 之后每跑一步它都往左走，绝不会往回跳。
  let last = first.x;
  for (let i = 0; i < 20; i++) {
    now += 16;
    stepGame(state, now, out);
    const same = state.obstacles.find((o) => o.kind === first.kind && o.x <= last);
    assert.ok(same, '障碍一直往左扫');
    last = same.x;
  }
});

test('间距不变量：最坏情况下也来得及"落地之后跳下一次"', () => {
  // 滞空时间里跑过的距离 + 最宽的障碍 + 玩家宽度，必须小于最小间距。
  const airTravel = (speed: number): number => (speed * airTimeMs()) / 1000;
  for (const speed of [GAME.speed0, 60, 80, GAME.speedMax]) {
    const worst = airTravel(speed) + OBSTACLE_SIZE.wide.w + GAME.playerW;
    assert.ok(minGap(speed) > worst,
      `speed=${speed}: 间距 ${minGap(speed)} 必须大于 ${worst}`);
  }
  // 速度涨了间距也涨：反应时间不能被吃掉。
  assert.ok(minGap(GAME.speedMax) > minGap(GAME.speed0));
});

test('难度：速度随分数上涨，但封顶', () => {
  assert.equal(speedFor(0), GAME.speed0);
  assert.ok(speedFor(100) > speedFor(0));
  assert.equal(speedFor(1e9), GAME.speedMax, '封顶，不会快到看不清');
  // 满分之前就到顶了 —— 手感是"越来越快"，不是"越来越不可能"。
  assert.ok(speedFor(GAME.bestMax) === GAME.speedMax);
});

test('撞上就死：撞死之后定格，重开有冷却', () => {
  const state = createGame(0, lcg(3), 0);
  startRun(state, 0);
  const out: StepResult = { phase: 'run', score: 0, best: 0, died: false, landed: false };
  // 一直跑，不跳 —— 第一个障碍一定撞上。
  let now = 0;
  let guard = 0;
  while (state.phase === 'run' && guard++ < 2000) {
    now += 16;
    stepGame(state, now, out);
  }
  assert.equal(out.died, true, '不跳就一定会撞死');
  assert.equal(state.phase, 'over');

  const scoreAtDeath = state.score;
  const obstaclesAtDeath = state.obstacles.length;
  run(state, 2000);
  assert.equal(state.score, scoreAtDeath, '死了之后分数定格');
  assert.equal(state.obstacles.length, obstaclesAtDeath, '死了之后画面不动');
  assert.equal(state.best, Math.max(scoreAtDeath, 0), '最高分记下了这一局');

  assert.equal(canRestart(state, now), false, '刚死的那一下不能重开（免得同一下按键点掉新一局）');
  assert.equal(canRestart(state, now + GAME.restartGuardMs), true);
  startRun(state, now + GAME.restartGuardMs);
  assert.equal(state.phase, 'run');
  assert.equal(state.score, 0, '重开清零');
  assert.equal(state.best, scoreAtDeath, '最高分跨局保留');
});

test('碰撞：只有真的重叠才算死，擦着边过去算"好险"', () => {
  const state = createGame(0, lcg(1), 0);
  startRun(state, 0);
  const obstacle = { kind: 'tall' as const, x: 0, w: OBSTACLE_SIZE.tall.w, h: OBSTACLE_SIZE.tall.h };
  // 玩家在 x = 8..28。 障碍摆在玩家正下方。
  obstacle.x = GAME.playerX;
  assert.equal(hits(state, obstacle), true, '正面撞上');

  // 站在地上时，高仙人掌的顶在 floor − h，玩家的底在 floor —— 一定撞。
  obstacle.x = GAME.playerX - obstacle.w - 1;
  assert.equal(hits(state, obstacle), false, '错开了就不算撞');

  // 跳起来之后（最高点）从它上面过去。
  state.y = groundTop() - Math.ceil(jumpHeight());
  obstacle.x = GAME.playerX;
  assert.equal(hits(state, obstacle), false, '跳到最高点就能从高的仙人掌上面过');
});

test('帧率无关：同一个时间段，30fps 和 120fps 跑出同样的里程', () => {
  const slow = createGame(0, lcg(11), 0);
  startRun(slow, 0);
  run(slow, 1000, 33);

  const fast = createGame(0, lcg(11), 0);
  startRun(fast, 0);
  run(fast, 1000, 8);

  // 速度是一段一段采样的（显式欧拉），所以两种帧长之间差的是 O(dt) 那么一点点，
  // 不是"差很多"：1 秒下来必须落在半个像素里，分数差不超过 1。
  assert.ok(Math.abs(slow.distance - fast.distance) < 0.5,
    `里程一致（${slow.distance} vs ${fast.distance}）`);
  assert.ok(Math.abs(slow.score - fast.score) <= 1, '分数一致');
});

test('时间跳变：一帧最多推进 maxStepMs，非有限的 now 不污染状态', () => {
  const state = createGame(0, lcg(5), 0);
  startRun(state, 0);
  run(state, 500);
  const before = state.distance;
  // 后台标签页回来：一帧 5 秒。 只能推进 maxStepMs 那么远。
  stepGame(state, 5500);
  const step = state.distance - before;
  const cap = (GAME.speedMax * GAME.maxStepMs) / 1000;
  assert.ok(step <= cap + 1e-6, `一帧最多推进 ${step}px（上限 ${cap}）`);

  // 非有限的时刻：这一帧什么都不发生，而且位置仍然是有限的。
  const snapshot = state.distance;
  stepGame(state, Number.NaN);
  assert.equal(state.distance, snapshot);
  stepGame(state, Infinity);
  assert.ok(Number.isFinite(state.y) && Number.isFinite(state.distance), '没有被 NaN 污染');
});

test('确定性：同一个种子跑出同一局', () => {
  const a = createGame(0, lcg(42), 0);
  startRun(a, 0);
  run(a, 6000);
  const b = createGame(0, lcg(42), 0);
  startRun(b, 0);
  run(b, 6000);
  assert.deepEqual(
    a.obstacles.map((o) => [o.kind, Math.round(o.x)]),
    b.obstacles.map((o) => [o.kind, Math.round(o.x)]),
  );
  assert.equal(a.score, b.score);

  // 换种子就该不一样（否则"随机"是假的）。 只比第一颗障碍的**种类**会太脆（一半概率
  // 撞上同一类），所以看 20 个种子：至少得跑出两种障碍来。
  const kinds = new Set<string>();
  for (let seed = 1; seed <= 20; seed++) {
    const c = createGame(0, lcg(seed), 0);
    startRun(c, 0);
    const out: StepResult = { phase: 'run', score: 0, best: 0, died: false, landed: false };
    let now = 0;
    while (c.obstacles.length === 0 && now < 10_000) {
      now += 16;
      stepGame(c, now, out);
    }
    assert.ok(c.obstacles.length > 0, `种子 ${seed} 跑出了第一颗障碍`);
    kinds.add(c.obstacles[0].kind);
  }
  assert.ok(kinds.size > 1, `随机是真的（跑出了 ${[...kinds].join(' / ')}）`);
});

test('时钟：只有跑着的时候才需要被叫醒', () => {
  const state = createGame(0, lcg(2), 0);
  assert.equal(nextWakeMs(state), Infinity, 'ready 不叫醒任何人');
  startRun(state, 0);
  assert.ok(nextWakeMs(state) > 0 && nextWakeMs(state) <= 32, '跑起来贴帧');
  state.phase = 'over';
  assert.equal(nextWakeMs(state), Infinity, '死了就不用再叫了（等 wake）');
});

test('宽度：量出来的舞台宽度也当输入来守', () => {
  assert.equal(sanitizeWidth(120), 120);
  assert.equal(sanitizeWidth(Number.NaN), GAME.w);
  assert.equal(sanitizeWidth(-5), GAME.minW);
  assert.equal(sanitizeWidth(1e9), 4096);

  const state = createGame(0, lcg(1), 0, 100);
  assert.equal(state.w, 100);
  resizeGame(state, 80);
  assert.equal(state.w, 80);
  for (const cloud of state.clouds) assert.ok(cloud.x <= 80, '云不会留在屏幕外面');
});

test('最高分：脏数据进不来，也只增不减', () => {
  assert.equal(sanitizeBest(undefined), 0);
  assert.equal(sanitizeBest('12'), 0);
  assert.equal(sanitizeBest(-3), 0);
  assert.equal(sanitizeBest(Number.NaN), 0);
  assert.equal(sanitizeBest(Infinity), 0);
  assert.equal(sanitizeBest(12.9), 12);
  assert.equal(sanitizeBest(1e9), GAME.bestMax);

  const state = createGame(50, lcg(1), 0);
  assert.equal(state.best, 50, '开局带着存下来的最高分');
  startRun(state, 0);
  run(state, 3000);
  assert.ok(state.best >= 50, '这一局没破纪录时最高分不会掉');
});

// ── 主角的盒子必须和 GAME 对得上 ──
//
// 这一条是上面那组窗口不变量的**前提**：窗口是用 GAME.playerW/playerH 算的，如果画在
// 屏上的她比这个盒子宽（或者矮），算出来的容差就是假的 —— 看着过去了，判定说撞了。
// 反过来，盒子比画大太多，她会"隔空撞死"。 所以两边必须对账。

test('主角：屏上那 21 × 25 就是 GAME 的碰撞盒（美术换了盒子没跟上就红）', async () => {
  const { installCatalog, artworkOf } = await import('../src/skin/registry.ts');
  const { CATALOG } = await import('../src/skin/catalog.ts');
  const { heroFor, heroScreenSize } = await import('../src/game/hero.ts');
  installCatalog(CATALOG as unknown as Record<string, unknown>);
  const art = artworkOf('whale-chan');
  assert.ok(art, '鲸鱼娘在冻结的目录里');

  const hero = heroFor(art!);
  const size = heroScreenSize(hero);
  // 盒子取整（floor）：她的实际高度 25.25，少的 0.25 是脚后跟。
  assert.ok(
    Math.abs(size.w - GAME.playerW) <= 1,
    `屏上宽 ${size.w.toFixed(2)}px vs GAME.playerW ${GAME.playerW}`,
  );
  assert.ok(
    Math.abs(size.h - GAME.playerH) <= 1,
    `屏上高 ${size.h.toFixed(2)}px vs GAME.playerH ${GAME.playerH}`,
  );
  // 她站在地上时脚底就是 floor，头顶不出画布。
  assert.ok(GAME.floor - GAME.playerH >= 0, `盒子装得进 ${GAME.h} px 的舞台`);
});

test('弹窗：面板是正方形的，而且高度就是舞台高度长出来的', async () => {
  const { popupSize, POPUP_METRICS } = await import('../src/platform/theme.ts');
  const { w, h } = popupSize();

  // 这条是**用户的诉求本身**：屏幕面板约等于 1:1。 它不是一个可以"看着差不多"的
  // 数字 —— 撤掉仪表行之后面板矮了一截，只有把它算出来才守得住。
  assert.equal(w, h, `面板 ${w} × ${h} 不是正方形`);
  assert.ok(w >= 120 && w <= 160, `面板宽 ${w}px 要在「一块掌机」的量级`);

  // 舞台高度只有一个来源：CSS 里写的就是 `GAME.h`，游戏的逻辑高度就是它。 两边各写
  // 一遍的话，改面板比例时游戏画布会露出舞台底下的绿，或者被裁掉一截。
  assert.equal(POPUP_METRICS.stageH, GAME.h, '舞台高度 = 游戏的逻辑高度');

  // 宽度是字幕框撑出来的：少算一圈内边距就会和 `POPUP_LINE_W` 对不上。
  const m = POPUP_METRICS;
  assert.equal(w, m.lineW + 2 * m.screenPadX + 2 * m.padSide + 2 * m.border);
});

test('主角：每个姿势都从她自己的动作库里来，而且都是真的像素', async () => {
  const { installCatalog, artworkOf } = await import('../src/skin/registry.ts');
  const { CATALOG } = await import('../src/skin/catalog.ts');
  const { heroFor } = await import('../src/game/hero.ts');
  installCatalog(CATALOG as unknown as Record<string, unknown>);
  const hero = heroFor(artworkOf('whale-chan')!);

  const named: [string, (typeof hero.run)[number]][] = [
    ...hero.run.map((pose, i): [string, (typeof hero.run)[number]] => [`run[${i}]`, pose]),
    ['jump', hero.jump],
    ['dead', hero.dead],
  ];
  for (const [key, pose] of named) {
    assert.ok(pose.sw > 0 && pose.sh > 0, `${key}：裁出来的那块不是空的`);
    // 包围盒里的像素必须真的有墨 —— 裁歪了会得到一个全空的框。
    let inked = 0;
    for (let y = pose.sy; y < pose.sy + pose.sh; y++) {
      for (let x = pose.sx; x < pose.sx + pose.sw; x++) {
        if (pose.sprite.px[y * pose.sprite.w + x]) inked++;
      }
    }
    assert.ok(inked > 50, `${key}：包围盒里有 ${inked} 个像素`);
  }
  // 跑姿是**一整组不同的画面**，否则腿不会动。
  assert.ok(hero.run.length >= 2, `跑姿只有 ${hero.run.length} 帧，腿不会动`);
  const unique = new Set(hero.run.map((pose) => pose.sprite));
  assert.equal(unique.size, hero.run.length, '跑姿里有重复的帧，轮播会卡住');
});

test('主角：每个姿势的脚底都落在地面线上，跳跃最高点头顶不出画布', async () => {
  const { installCatalog, artworkOf } = await import('../src/skin/registry.ts');
  const { CATALOG } = await import('../src/skin/catalog.ts');
  const { heroFor } = await import('../src/game/hero.ts');
  const { LCD_ZOOM } = await import('../src/skin/geometry.ts');
  installCatalog(CATALOG as unknown as Record<string, unknown>);
  const hero = heroFor(artworkOf('whale-chan')!);
  const ground = GAME.floor - GAME.playerH;

  // 这是 platform/game.ts 里那个映射，逐字抄过来的：两条边各自取整。
  // 如果哪天驱动改了算法而这里没改，下面的断言就会和屏上不一致 —— 那正是要发现的。
  const named: [string, (typeof hero.run)[number]][] = [
    ...hero.run.map((pose, i): [string, (typeof hero.run)[number]] => [`run[${i}]`, pose]),
    ['jump', hero.jump],
    ['dead', hero.dead],
  ];
  for (const [key, pose] of named) {
    const top = Math.round(ground + (pose.sy - hero.boxTop) * LCD_ZOOM);
    const bottom = Math.round(ground + (pose.sy + pose.sh - hero.boxTop) * LCD_ZOOM);
    assert.equal(bottom, GAME.floor, `${key}：脚底正好在地面线上（不悬空、不陷进去）`);
    assert.ok(top >= 0, `${key}：站在地上时头顶在画布内`);
  }

  // 跳到最高点时，她整个人还在画布里 —— 场地只有 `GAME.h`，这是硬约束。
  const apex = ground - jumpHeight();
  const pose = hero.jump;
  const top = Math.round(apex + (pose.sy - hero.boxTop) * LCD_ZOOM);
  assert.ok(top >= 0, `最高点头顶在画布内（${top}），不然跳起来会被切掉`);
});
