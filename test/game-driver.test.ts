// 游戏那台驱动的**像素**（src/platform/game.ts）。
//
// engine.test 守的是规则；这里守的是「规则真的被画到屏上、按键真的接上了」——
// 这两件事只有在驱动层才会错，而错了在浏览器里也只是"看起来怪"，不会抛异常：
//
//   · 画布**真的被画了**：跑起来之后，恐龙站的那一片必须有墨，而且分数区有数字；
//   · 一颗键**管三件事**：ready → 开局，run → 起跳，over → 重开（冷却内不重开）；
//   · 撞死**报一次**最高分：`onBest` 不是每帧都叫，破纪录才叫；
//   · 时间断层**不补跑**：暂停两秒回来，障碍不会瞬移到脸上。
//
// 和 surface.test.ts 一样，这里搭最小的 DOM：一块把 fillRect 记进像素缓冲的假画布，
// 加上 node 的假定时器当共享时钟。

import test from 'node:test';
import assert from 'node:assert/strict';

import { GAME } from '../src/game/engine.ts';
import { startGame } from '../src/platform/game.ts';
import type { GamePhase } from '../src/game/engine.ts';
import { installCatalog } from '../src/skin/registry.ts';
import { CATALOG } from '../src/skin/catalog.ts';
import { artworkOf } from '../src/skin/registry.ts';
import { resetBitmapCache } from '../src/platform/bitmap.ts';

// 主角现在是**她**，所以驱动测试也得有一份真的美术。 冻结的目录在这里挂一次，
// 之后 `heroFor` 量出来的盒子就是浏览器里那个盒子 —— 测试和成品用同一份数据，
// 不是测试自己捏的一个替身。
installCatalog(CATALOG as unknown as Record<string, unknown>);
const HERO_ART = artworkOf('whale-chan');

// ── 一块记得像素的画布 ──

const INK = 1;

class FakeCanvas {
  style: Record<string, string> = {};
  readonly ctx: FakeContext;
  width = 0;
  height = 0;

  constructor() {
    this.ctx = new FakeContext(this);
  }

  getContext(): FakeContext {
    return this.ctx;
  }
}

class FakeContext {
  imageSmoothingEnabled = true;
  fillStyle = '';
  globalAlpha = 1;
  /** 驱动用 `setTransform(SCALE, …)` 把逻辑坐标放大到 backing store，这里照做。 */
  private zoom = 1;
  /** 当前的用户变换（translate + 水平镜像）。 主角是镜像贴上去的，假画布得认这个，
   *  否则"她被画出来了"在翻转之后就验不到了。 */
  private tx = 0;
  private ty = 0;
  private flipX = 1;
  private stack: { tx: number; ty: number; flipX: number }[] = [];
  /** y * width + x → 1 = 有墨。 */
  pixels = new Uint8Array(0);
  private readonly canvas: FakeCanvas;

  constructor(canvas: FakeCanvas) {
    this.canvas = canvas;
  }

  private ensure(): void {
    const size = this.canvas.width * this.canvas.height;
    if (this.pixels.length !== size) this.pixels = new Uint8Array(size);
  }

  /** 驱动只调 setTransform 一次（整数倍缩放），之后一律用逻辑坐标。 */
  setTransform(a: number): void {
    this.zoom = a;
  }

  save(): void {
    this.stack.push({ tx: this.tx, ty: this.ty, flipX: this.flipX });
  }

  restore(): void {
    const top = this.stack.pop();
    if (!top) return;
    this.tx = top.tx;
    this.ty = top.ty;
    this.flipX = top.flipX;
  }

  translate(x: number, y: number): void {
    this.tx += x * this.flipX;
    this.ty += y;
  }

  /** 水平镜像（`scale(-1, 1)`）。 缩放字段叫 `zoom` 而不是 `scale`，就是为了给这个方法
   *  让位 —— 同名的话实例字段会遮住方法，`ctx.scale()` 当场变成 "not a function"，
   *  而表现只是"什么都没画出来"。 */
  scale(x: number): void {
    this.flipX *= x;
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    this.ensure();
    this.fill(x, y, w, h, 0);
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.ensure();
    // 半透明的淡墨（云）在真机上也只是"有一点灰"，这里同样算作有墨。
    this.fill(x, y, w, h, this.globalAlpha > 0.2 ? INK : 0);
  }

  private fill(x: number, y: number, w: number, h: number, value: number): void {
    const s = this.zoom;
    for (let j = Math.round(y * s); j < Math.round((y + h) * s); j++) {
      for (let i = Math.round(x * s); i < Math.round((x + w) * s); i++) {
        if (i < 0 || j < 0 || i >= this.canvas.width || j >= this.canvas.height) continue;
        this.pixels[j * this.canvas.width + i] = value;
      }
    }
  }

  /** 某一块**逻辑**像素里有没有墨。 */
  ink(canvas: FakeCanvas, x: number, y: number): boolean {
    this.ensure();
    const s = this.zoom;
    const px = Math.min(canvas.width - 1, Math.floor((x + 0.5) * s));
    const py = Math.min(canvas.height - 1, Math.floor((y + 0.5) * s));
    return this.pixels[py * canvas.width + px] === INK;
  }

  /** 主角是**贴图**贴上去的（drawImage），不是 fillRect 画的 —— 假画布得会画它，
   *  否则"她真的被画出来了"这条根本验不到。 源矩形之外的像素是透明的，不落墨。 */
  drawImage(
    source: FakeCanvas,
    sx: number, sy: number, sw: number, sh: number,
    dx: number, dy: number, dw: number, dh: number,
  ): void {
    this.ensure();
    const src = source.ctx;
    src.ensure();
    const s = this.zoom;
    // 目标矩形先过一遍用户变换：`flipX = -1` 时 x 轴反着走，这正是主角朝右跑的镜像。
    const baseX = (dx + this.tx) * s;
    const outX = this.flipX < 0 ? Math.round(baseX - dw * s) : Math.round(baseX);
    const outY = Math.round((dy + this.ty) * s);
    const outW = Math.round(dw * s);
    const outH = Math.round(dh * s);
    for (let j = 0; j < outH; j++) {
      const srcY = Math.floor(sy + (j / outH) * sh);
      for (let i = 0; i < outW; i++) {
        // 镜像时源矩形也要反着取，不然画出来是"位置翻了、内容没翻"。
        const si = this.flipX < 0 ? outW - 1 - i : i;
        const srcX = Math.floor(sx + (si / outW) * sw);
        const value = src.pixels[srcY * source.width + srcX];
        if (value !== INK) continue;
        const px = outX + i;
        const py = outY + j;
        if (px < 0 || py < 0 || px >= this.canvas.width || py >= this.canvas.height) continue;
        this.pixels[py * this.canvas.width + px] = INK;
      }
    }
  }
}

// ── 假 DOM + 假时钟 ──

type MockContext = {
  after: (fn: () => void) => void;
  mock: { timers: { enable: (...args: any[]) => void; tick: (...args: any[]) => void } };
};

interface Harness {
  canvas: FakeCanvas;
  phase: () => GamePhase;
  bests: number[];
  /** 把假时钟推到 `time`，让定时器跑起来。 */
  at(time: number): void;
  /** 一帧一帧地跑 `ms` 毫秒。 */
  run(ms: number): void;
  handle: ReturnType<typeof startGame>;
  time: { now: number };
}

const WIDTH = 120;

function mount(t: MockContext, best = 0): Harness {
  const globals = globalThis as Record<string, unknown>;
  const hadDocument = globals.document;
  const hadPerformance = globals.performance;
  const time = { now: 0 };
  globals.document = {
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
    createElement: () => new FakeCanvas(),
  };
  globals.performance = { now: () => time.now };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => {
    globals.document = hadDocument;
    globals.performance = hadPerformance;
    resetBitmapCache();
  });
  // 位图缓存是模块级的：上一个用例留下的位图在这里必须清掉，否则新挂的假画布会拿到
  // 上一个用例的像素。
  resetBitmapCache();

  const canvas = new FakeCanvas();
  let phase: GamePhase = 'ready';
  const bests: number[] = [];
  const handle = startGame({
    canvas: canvas as unknown as HTMLCanvasElement,
    container: { clientWidth: WIDTH } as unknown as HTMLElement,
    best,
    hero: HERO_ART,
    random: () => 0.5,
    onPhase: (next) => {
      phase = next;
    },
    onBest: (value) => bests.push(value),
  });
  t.after(() => handle());

  return {
    canvas,
    handle,
    bests,
    time,
    phase: () => phase,
    at(next: number) {
      const delta = next - time.now;
      time.now = next;
      t.mock.timers.tick(delta);
    },
    run(ms: number) {
      const end = time.now + ms;
      while (time.now < end) {
        time.now += 16;
        t.mock.timers.tick(16);
      }
    },
  };
}

test('画布：按逻辑宽度 × 4 的 backing store，跑起来之后真的画了她和分数', (t) => {
  const game = mount(t);
  game.run(50);
  assert.equal(game.canvas.width, WIDTH * 4, 'backing store 是逻辑宽度的整数倍');
  assert.equal(game.canvas.height, GAME.h * 4);
  assert.equal(game.canvas.style.imageRendering, 'pixelated', '像素画不能插值');
  assert.equal(game.canvas.style.width, WIDTH + 'px', 'CSS 盒子就是逻辑尺寸');

  game.handle.press();
  game.run(400);

  // 她站在 playerX..playerX+playerW 之间、地面之上：那一片必须有墨。
  let inked = 0;
  for (let y = GAME.floor - GAME.playerH; y < GAME.floor; y++) {
    for (let x = GAME.playerX; x < GAME.playerX + GAME.playerW; x++) {
      if (game.canvas.ctx.ink(game.canvas, x, y)) inked++;
    }
  }
  assert.ok(inked > 60, `她被画出来了（${inked} 个像素）`);

  // 分数在右上角：那里必须也有墨。
  let scoreInk = 0;
  for (let y = 3; y < 3 + 5; y++) {
    for (let x = WIDTH - 30; x < WIDTH - 2; x++) {
      if (game.canvas.ctx.ink(game.canvas, x, y)) scoreInk++;
    }
  }
  assert.ok(scoreInk > 8, `分数被画出来了（${scoreInk} 个像素）`);
});

test('一颗键管三件事：开局、起跳、重开', (t) => {
  const game = mount(t);
  game.run(32);
  assert.equal(game.phase(), 'ready', '一挂上就等着，不自己跑');

  game.handle.press();
  game.run(16);
  assert.equal(game.phase(), 'run', '第一下开局');

  // 起跳：按一下，她离地（画面上方那一块本来只有天空，现在有墨）。
  game.handle.press();
  game.run(96);
  let above = 0;
  for (let y = 0; y < GAME.floor - GAME.playerH; y++) {
    for (let x = GAME.playerX; x < GAME.playerX + GAME.playerW; x++) {
      if (game.canvas.ctx.ink(game.canvas, x, y)) above++;
    }
  }
  assert.ok(above > 10, `跳起来了（头顶上多出 ${above} 个像素）`);

  // 一直不跳，撞死。
  let guard = 0;
  while (game.phase() === 'run' && guard++ < 4000) game.run(16);
  assert.equal(game.phase(), 'over', '不跳就一定会撞死');

  // 冷却里按一下不该重开（同一下按键会同时到达 keydown 和 click）。
  game.handle.press();
  assert.equal(game.phase(), 'over', '刚死那一下按不动');
  game.run(600);
  game.handle.press();
  game.run(16);
  assert.equal(game.phase(), 'run', '冷却过了就能重开');
});

test('最高分：撞死时报一次，而且只报破了的那次', (t) => {
  const game = mount(t, 0);
  game.run(32);
  game.handle.press();
  game.run(16);
  let guard = 0;
  while (game.phase() === 'run' && guard++ < 4000) game.run(16);
  assert.equal(game.bests.length, 1, '撞死时报了一次');
  const record = game.bests[0];
  assert.ok(record > 0, `报了 ${record} 分`);
  // 撞死之后画面**留着**最后一帧（不是清空）：她还在她倒下的地方。
  let remains = 0;
  for (let y = GAME.floor - GAME.playerH; y < GAME.floor; y++) {
    for (let x = GAME.playerX; x < GAME.playerX + GAME.playerW; x++) {
      if (game.canvas.ctx.ink(game.canvas, x, y)) remains++;
    }
  }
  assert.ok(remains > 60, `撞死之后画面留着最后一帧（${remains} 个像素）`);
});

test('时间断层：暂停两秒回来，障碍不会瞬移过来撞死', (t) => {
  const game = mount(t);
  game.run(32);
  game.handle.press();
  game.run(600);
  assert.equal(game.phase(), 'run');

  // 模拟"标签页在后台待了两秒"：时钟跳了两秒，但**一帧都没跑**。
  const before = game.time.now;
  game.time.now = before + 2000;
  game.run(16);
  assert.equal(game.phase(), 'run', '断层之后还活着（不补跑那两秒）');
});
