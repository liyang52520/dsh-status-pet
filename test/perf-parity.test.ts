// 独立验证：真实 catalog 上的逐帧 parity + 真实 surface 的端到端像素。
//
// perf/README.md 量的是「省了多少」；clock.test.ts 量的是「合成动画上的三趟时间线」。
// 这个文件量的是剩下那一半、而且是最要命的那一半：**用真实的 106 个动作 / 424 帧 /
// 24 个状态**，把「旧策略（每 vsync 调一次）」与「限期策略（ticker 报到点才醒）」放在
// 同一个假时钟上跑 60 虚拟秒，逐帧比对画出来的东西。
//
// 三段：
//   1. 24 个状态 × {正常, reduced-motion} × 4 个种子：帧序列（sprite 身份）完全一致，
//      出现时刻不相差一个 vsync 以上，唤醒数 ≈ 真实重绘数，圈数不落后。
//   2. 端到端：真实 platform/clock.ts + player/scheduler.ts + platform/surface.ts +
//      platform/bitmap.ts 跑在同一台假宿主上，画出的**像素哈希**与时刻序列必须和
//      参考驱动逐帧相同 —— 这一步把「模拟 surface 是否忠实」这件事也钉住了。
//   3. raster 像素不变性：catalog 全量 424 帧，spriteBitmap 产出的 RGBA 与一份独立
//      推导（sprite.px + palette）逐字节相同。
//
// 不重复 clock.test.ts 的强断言；这里刻意用**浮点** vsync 网格（1000/60），因为真实
// 浏览器就是浮点，而浮点恰恰是「限期时钟用 setTimer 精确命中边界 vs 旧循环只能在网格
// 上取样」这组差异显形的地方。

import test from 'node:test';
import assert from 'node:assert/strict';

import { CATALOG } from '../src/skin/catalog.ts';
import { resolveSkin } from '../src/skin/resolve.ts';
import type { ResolvedSkin } from '../src/skin/resolve.ts';
import { STATE_NAMES } from '../src/behavior/vocabulary.ts';
import type { StateName } from '../src/behavior/vocabulary.ts';
import { TUNING } from '../src/behavior/tuning.ts';
import { FACE } from '../src/skin/geometry.ts';
import { createPlayback, stepPlayback } from '../src/player/timeline.ts';
import type { PlaybackState } from '../src/player/timeline.ts';
import { Scheduler } from '../src/player/scheduler.ts';
import { startSurface } from '../src/platform/surface.ts';
import { spriteBitmap, resetBitmapCache } from '../src/platform/bitmap.ts';
import { drawSprite } from '../src/platform/raster.ts';
import { spriteFor } from '../src/skin/pixels.ts';
import {
  FakeClock,
  FRAME_MS,
  installFakeDom,
  recordingCanvas,
  spriteHash,
  withSeededRandom,
} from '../perf/harness.ts';

const WINDOW_MS = 60_000;
const SEED = 0xc0ffee;
const SEEDS = [1, 0xc0ffee, 42, 777];
const POLICY = { minPlays: TUNING.minPlays, jitter: TUNING.playJitter };
const MIN_DWELL = TUNING.stateMinDwellMs;
const SKIN = resolveSkin(CATALOG['whale-chan'], 'whale-chan') as ResolvedSkin;
const PALETTE = SKIN.palette;

/** 一帧「被画出来」的记录：时刻 + sprite 身份 + 目标位置。 */
interface Paint {
  t: number;
  sprite: object;
  dx: number;
  dy: number;
}

interface Drive {
  paints: Paint[];
  /** tick 被调用的次数。 */
  wakes: number;
  /** 观察到的 cycle 收尾次数（= 重掷/上报动作 id 的次数）。 */
  wraps: number;
  /** 报出亚毫秒 `nextChangeMs` 的次数：边界差一个 ULP，下一次网格点才真正收尾。 */
  zeroDelays: number;
}

/** 旧策略：每个 vsync 调一次，正是被换掉的那个循环。 */
function driveOld(state: StateName, reduced: boolean, seed: number): Drive {
  const clock = new FakeClock();
  const animations = SKIN.states[state].animations;
  const playback = createPlayback(0);
  const paints: Paint[] = [];
  let wakes = 0;
  let wraps = 0;
  let zeroDelays = 0;
  let lastCycle = Number.NaN;
  let last: object | null = null;
  withSeededRandom(seed, () => {
    // 手写旧循环（不用 harness 的 FrameLoop，保持这一层的独立性）。
    const arm = () => {
      clock.requestFrame((now) => {
        wakes++;
        const result = stepPlayback({
          now, state, animations, minDwellMs: MIN_DWELL, reduced, policy: POLICY, mirror: null,
        }, playback);
        if (result.cycleStart !== lastCycle) { wraps++; lastCycle = result.cycleStart; }
        if (result.frame.sprite !== last) {
          last = result.frame.sprite;
          paints.push({ t: now, sprite: result.frame.sprite, dx: result.frame.dx, dy: result.frame.dy });
        }
        arm();
      });
    };
    arm();
    clock.advanceTo(WINDOW_MS);
  });
  return { paints, wakes, wraps, zeroDelays };
}

/** 新策略：ticker 报到点，Scheduler 只在那时叫醒它。 */
function driveNew(state: StateName, reduced: boolean, seed: number): Drive {
  const clock = new FakeClock();
  const scheduler = new Scheduler(clock, { eagerMs: 16, maxSleepMs: 1000 });
  const animations = SKIN.states[state].animations;
  const playback: PlaybackState = createPlayback(0);
  const paints: Paint[] = [];
  let wakes = 0;
  let wraps = 0;
  let zeroDelays = 0;
  let lastCycle = Number.NaN;
  let last: object | null = null;
  withSeededRandom(seed, () => {
    const waker = scheduler.add((now) => {
      wakes++;
      const result = stepPlayback({
        now, state, animations, minDwellMs: MIN_DWELL, reduced, policy: POLICY, mirror: null,
      }, playback);
      if (result.cycleStart !== lastCycle) { wraps++; lastCycle = result.cycleStart; }
      if (result.frame.sprite !== last) {
        last = result.frame.sprite;
        paints.push({ t: now, sprite: result.frame.sprite, dx: result.frame.dx, dy: result.frame.dy });
      }
      // 浮点上 `total - elapsed` 可能比边界早一个 ULP：那一次 tick 看不到 wrap，
      // 报回的是 1e-13 这种亚毫秒值，调度器退回 rAF 网格。
      if (result.nextChangeMs < 1) zeroDelays++;
      return result.nextChangeMs;
    });
    clock.advanceTo(WINDOW_MS);
    waker();
  });
  return { paints, wakes, wraps, zeroDelays };
}

/** 同一份「画出来的是什么」的比较，带上游标：返回第一处不同。 */
function firstDifference(a: Drive, b: Drive): string | null {
  if (a.paints.length !== b.paints.length) {
    return `帧数不同：old ${a.paints.length} vs new ${b.paints.length}`;
  }
  for (let i = 0; i < a.paints.length; i++) {
    const x = a.paints[i];
    const y = b.paints[i];
    if (x.sprite !== y.sprite || x.dx !== y.dx || x.dy !== y.dy) {
      return `第 ${i} 帧不同：old sprite@${x.t} vs new sprite@${y.t}`;
    }
    if (Math.abs(x.t - y.t) > FRAME_MS + 1e-6) {
      return `第 ${i} 帧晚了 ${(y.t - x.t).toFixed(3)}ms（> 一个 vsync）`;
    }
  }
  return null;
}

test('帧序列：24 个状态 × 4 个种子，限期时钟与旧循环画出完全相同的帧', () => {
  for (const seed of SEEDS) {
    for (const state of STATE_NAMES) {
      const oldDrive = driveOld(state, false, seed);
      const newDrive = driveNew(state, false, seed);
      assert.equal(
        firstDifference(oldDrive, newDrive), null,
        `state=${state} seed=${seed}`,
      );
      assert.ok(oldDrive.paints.length > 1, `${state} 在 60 秒里至少该换几帧`);
    }
  }
});

test('唤醒数：限期时钟每帧只醒一次，且比每帧策略少一个数量级', () => {
  let worst = '';
  for (const state of STATE_NAMES) {
    const oldDrive = driveOld(state, false, SEED);
    const newDrive = driveNew(state, false, SEED);
    const slack = Math.max(2, Math.ceil(newDrive.paints.length * 0.1));
    assert.ok(
      newDrive.wakes <= newDrive.paints.length + slack,
      `${state}: ${newDrive.wakes} 次唤醒 vs ${newDrive.paints.length} 次重绘`,
    );
    assert.ok(
      newDrive.wakes * 10 < oldDrive.wakes,
      `${state}: 唤醒只降到 ${newDrive.wakes}（旧 ${oldDrive.wakes}）`,
    );
    if (newDrive.wakes > newDrive.paints.length) {
      worst = `${state}: +${newDrive.wakes - newDrive.paints.length}`;
    }
  }
  assert.ok(worst.length >= 0, worst);
});

test('浮点边界擦肩：亚毫秒 nextChangeMs 的唤醒是少数，且下一拍一定会重绘', () => {
  // 实情：限期时钟的到期时刻是 `now + (total - elapsed)`，浮点上可能比真正的 cycle
  // 收尾早一个 ULP；那一次 tick 看不到 wrap（画面不变），于是回一个 0，调度器退回
  // rAF 网格，在下一个网格点收尾。代价是那一拍最多晚一个 vsync（≤16.7ms）、多一次
  // 唤醒，画面没有任何变化。这一条把它钉成数字：必须是少数（<10%）。
  let totalZero = 0;
  let totalWakes = 0;
  for (const state of STATE_NAMES) {
    const drive = driveNew(state, false, SEED);
    assert.ok(
      drive.zeroDelays * 10 < drive.wakes,
      `${state}: ${drive.zeroDelays}/${drive.wakes} 的唤醒报 0 —— 不是擦肩而是真忙等`,
    );
    totalZero += drive.zeroDelays;
    totalWakes += drive.wakes;
  }
  assert.ok(totalZero > 0, '样本里没有擦肩？那这条断言的场景描述需要更新');
  console.error(`  [perf-parity] 浮点擦肩：${totalZero}/${totalWakes} 次唤醒（${(100 * totalZero / totalWakes).toFixed(1)}%）`);
});

test('长 cycle（idle/sleep）：旧循环被 60Hz 网格拖慢，限期时钟的圈数不少于它', () => {
  // 旧循环只能在 vsync 网格上「发现」cycle 收尾，每次晚 0~16.7ms，且 cycleStart
  // 被设成发现时刻 —— 滞后会随 cycle 累积。限期时钟用 setTimer 精确命中边界
  // （只有剩余等待 ≤ 一帧时才退回 rAF 网格）。60 秒窗口里这表现为圈数不落后。
  for (const state of STATE_NAMES) {
    const oldDrive = driveOld(state, false, SEED);
    const newDrive = driveNew(state, false, SEED);
    assert.ok(
      newDrive.wraps >= oldDrive.wraps,
      `${state}: 限期时钟只转了 ${newDrive.wraps} 圈，旧循环 ${oldDrive.wraps} 圈`,
    );
  }
  // idle（cycle 1.4–2.2s）与 sleep（2.2–3.4s）必须真的转过几圈，否则这条断言是空的。
  for (const state of ['idle', 'sleep'] as StateName[]) {
    assert.ok(driveOld(state, false, SEED).wraps >= 10, `${state} 的圈数样本太少`);
  }
});

test('reduced-motion：动画仍在 roll，画面变化与旧策略逐帧一致（发 Infinity 会冻死它们）', () => {
  let anyChanges = 0;
  for (const state of STATE_NAMES) {
    const oldDrive = driveOld(state, true, SEED);
    const newDrive = driveNew(state, true, SEED);
    assert.equal(firstDifference(oldDrive, newDrive), null, `state=${state} reduced`);
    // 契约文本曾写「reduced → Infinity」：那会让画面永远停在首帧（1 次重绘）。
    assert.ok(
      oldDrive.paints.length > 1,
      `${state} 在 reduced 下本应有可见变化（实测 ${oldDrive.paints.length} 次）`,
    );
    assert.ok(newDrive.wakes < oldDrive.wakes / 20, `${state}: reduced 下唤醒没有降下来`);
    anyChanges += oldDrive.paints.length;
  }
  assert.ok(anyChanges > 24 * 5, `reduced 下的总可见变化 ${anyChanges} 太少，样本可疑`);
});

// ─────────────────────────────────────────────────────────────────────────────
// 端到端：真实的 clock.ts + scheduler.ts + surface.ts + bitmap.ts，假宿主
// ─────────────────────────────────────────────────────────────────────────────

/** 把真实宿主换成假宿主（rAF / setTimeout / performance / document）。 */
function withFakeHost<T>(clock: FakeClock, fn: () => T): T {
  const g = globalThis as Record<string, unknown>;
  const saved = {
    raf: g.requestAnimationFrame,
    caf: g.cancelAnimationFrame,
    st: g.setTimeout,
    ct: g.clearTimeout,
    perf: g.performance,
  };
  g.requestAnimationFrame = (cb: (now: number) => void) => clock.requestFrame(cb);
  g.cancelAnimationFrame = (id: number) => clock.cancelFrame(id);
  g.setTimeout = (cb: () => void, ms?: number) => clock.setTimer(cb, ms ?? 0);
  g.clearTimeout = (id: number) => clock.clearTimer(id);
  g.performance = { now: () => clock.now() };
  try {
    return fn();
  } finally {
    g.requestAnimationFrame = saved.raf;
    g.cancelAnimationFrame = saved.caf;
    g.setTimeout = saved.st;
    g.clearTimeout = saved.ct;
    g.performance = saved.perf;
  }
}

test('端到端：真实 surface 画出的像素与时刻 = 参考驱动（模拟 surface 是忠实的）', () => {
  const dom = installFakeDom();
  try {
    for (const state of ['idle', 'shell', 'sleep'] as StateName[]) {
      const seed = SEED;
      const reference = driveNew(state, false, seed);

      const clock = new FakeClock();
      const canvas = recordingCanvas(() => clock.now());
      const stateRef = { current: state as string };
      const reducedRef = { current: false };

      // 同一个种子：真实 surface 的 rotation 也用 Math.random，不种就没法逐帧比。
      const drive = withSeededRandom(seed, () => withFakeHost(clock, () => {
        // 真实 surface 挂在真实 clock 上；clock 的 ports 读的是我们刚装的假宿主。
        const dispose = startSurface(canvas as unknown as HTMLCanvasElement, {
          skin: () => SKIN,
          state: stateRef,
          reduced: reducedRef,
          scale: () => 1,
          roll: 'free',
        });
        clock.advanceTo(WINDOW_MS);
        return dispose;
      }));
      drive();

      // 画出来的像素（哈希）序列 —— 与参考驱动独立推导的 sprite 哈希逐帧相同。
      const drew = canvas.draws;
      assert.equal(drew.length, reference.paints.length, `${state}: 真实 surface 画了 ${drew.length} 帧，参考 ${reference.paints.length}`);
      for (let i = 0; i < drew.length; i++) {
        assert.notEqual(drew[i].hash, null, `${state}: 第 ${i} 帧没有像素（bitmap 没记录 putImageData）`);
        const expected = spriteHash(reference.paints[i].sprite as never, PALETTE);
        assert.equal(drew[i].hash, expected, `${state}: 第 ${i} 帧像素不同`);
        assert.ok(
          Math.abs(drew[i].t - reference.paints[i].t) <= 1e-6,
          `${state}: 第 ${i} 帧时刻 ${drew[i].t} vs ${reference.paints[i].t}`,
        );
        assert.equal(drew[i].x, FACE.padX + reference.paints[i].dx, `${state}: 第 ${i} 帧 x`);
        assert.equal(drew[i].y, FACE.baseY + reference.paints[i].dy, `${state}: 第 ${i} 帧 y`);
      }
      // 重绘次数就是唤醒次数：真实 surface 在限期时钟上不空转。
      // （+10% 的余量是上面那条「浮点擦肩」：边界早一个 ULP 时会多醒一拍。）
      const fires = clock.stats.frames + clock.stats.timerCallbacks;
      const slack = Math.max(3, Math.ceil(drew.length * 0.1));
      assert.ok(fires <= drew.length + slack,
        `${state}: 唤醒 ${fires} vs 重绘 ${drew.length}`);
      assert.ok(drew.length > 1, `${state}: 没画几帧`);
    }
  } finally {
    dom.uninstall();
    resetBitmapCache();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// raster 像素不变性：catalog 全量
// ─────────────────────────────────────────────────────────────────────────────

test('渲染像素：catalog 全量 424 帧，位图 RGBA 与独立推导逐字节一致', () => {
  const dom = installFakeDom();
  try {
    const artwork = CATALOG['whale-chan'];
    const palette = artwork.palette;
    const foundations = new Uint32Array(256);
    for (let i = 1; i < Math.min(palette.length, 256); i++) {
      const hex = palette[i];
      if (typeof hex !== 'string' || hex.length < 7) continue;
      const rgb = parseInt(hex.slice(1, 7), 16);
      foundations[i] = (((255 << 24) | ((rgb & 255) << 16) | (((rgb >> 8) & 255) << 8) | ((rgb >> 16) & 255)) >>> 0);
    }

    let frames = 0;
    for (const action of artwork.actions) {
      for (const frame of action.frames) {
        frames++;
        const sprite = spriteFor(frame.art);
        const bitmap = spriteBitmap(sprite, palette, 1);
        assert.ok(bitmap, 'scale 1 应该有位图');
        const ctx = (bitmap as unknown as { ctx: { lastImageData: { data: Uint8ClampedArray } | null } }).ctx;
        const img = ctx.lastImageData;
        assert.ok(img, `${action.id} 的位图没有像素`);

        // 独立推导：sprite.px + palette → ABGR（小端）。
        const expected = new Uint8ClampedArray(sprite.w * sprite.h * 4);
        const words = new Uint32Array(expected.buffer);
        for (let i = 0; i < sprite.px.length; i++) {
          const idx = sprite.px[i];
          if (idx) words[i] = foundations[idx];
        }
        assert.equal(img.data.length, expected.length, `${action.id}: 缓冲区大小`);
        let bad = -1;
        for (let i = 0; i < expected.length; i++) {
          if (img.data[i] !== expected[i]) { bad = i; break; }
        }
        assert.equal(bad, -1, `${action.id}: 第 ${bad} 字节不同（actual ${img.data[bad]} vs expected ${expected[bad]}）`);
      }
    }
    assert.equal(frames, 424, 'catalog 帧数变了');
  } finally {
    dom.uninstall();
    resetBitmapCache();
  }
});

test('渲染像素：drawSprite 的落点与透明度（不是整块填色）', () => {
  const dom = installFakeDom();
  try {
    const sprite = spriteFor(CATALOG['whale-chan'].actions[0].frames[0].art);
    const opaque = sprite.px.reduce((n, v) => (v ? n + 1 : n), 0);
    assert.ok(opaque > 0 && opaque < sprite.px.length, '这一帧应该既不是全透明也不是全实心');
    const calls: { img: { data: Uint8ClampedArray }; x: number; y: number }[] = [];
    const ctx = {
      putImageData: (img: { data: Uint8ClampedArray }, x: number, y: number) => { calls.push({ img, x, y }); },
      drawImage: () => {},
      fillRect: () => {},
      fillStyle: '',
      imageSmoothingEnabled: false,
    };
    drawSprite(ctx as unknown as CanvasRenderingContext2D, sprite, PALETTE, 1, 7, 9);
    assert.equal(calls.length, 1, 'scale 1 应该是一次 putImageData');
    assert.deepEqual([calls[0].x, calls[0].y], [7, 9], '落点就是传进来的 dx/dy');
  } finally {
    dom.uninstall();
  }
});
