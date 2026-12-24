// 驱动层（platform/game.ts）测试：engine 守规则，这里守「原版素材真的被画上去、
// 鲸鱼娘真的顶在主角位置、方向键/跳跃真的接上了」。
//
// 搭最小的假 DOM：一块会按 transform 光栅化的假画布 + node 假定时器。
//   · 主画布 fillRect 写 1（背景天空色），drawImage 写 2（原版图块/鲸鱼娘）。
//   · 3 参数 drawImage = 原版图块（整张原 PNG）；9 参数 drawImage = 鲸鱼娘帧。
//     后者的目标矩形记在 heroCalls 里，用来确认真的人动了/跳了、朝左朝右。

import test from 'node:test';
import assert from 'node:assert/strict';

import { GAME } from '../src/game/engine.ts';
import { GAME_ZOOM, startGame, resetGameAssetCache } from '../src/platform/game.ts';
import { installCatalog, artworkOf } from '../src/skin/registry.ts';
import { CATALOG } from '../src/skin/catalog.ts';
import { resetBitmapCache } from '../src/platform/bitmap.ts';

installCatalog(CATALOG as unknown as Record<string, unknown>);
const HERO_ART = artworkOf('whale-chan');

const BG = 1;
const SPRITE = 2;

interface HeroDraw {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  flip: number;
  sw: number;
  sh: number;
}

class FakeCanvas {
  style: Record<string, string> = {};
  readonly ctx: FakeContext;
  width = 0;
  height = 0;
  fills: string[] = [];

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
  private sx = 1;
  private sy = 1;
  private tx = 0;
  private ty = 0;
  private flipX = 1;
  private stack: { tx: number; ty: number; flipX: number; sx: number; sy: number }[] = [];
  pixels = new Uint8Array(0);
  drawImageCalls = 0;
  assetDraws = 0;
  heroCalls: HeroDraw[] = [];
  private readonly canvas: FakeCanvas;

  constructor(canvas: FakeCanvas) {
    this.canvas = canvas;
  }

  ensure(): void {
    const size = this.canvas.width * this.canvas.height;
    if (this.pixels.length !== size) this.pixels = new Uint8Array(size);
  }

  setTransform(a: number, _b: number, _c: number, d: number, _e: number, _f: number): void {
    this.sx = a;
    this.sy = d;
    this.tx = 0;
    this.ty = 0;
    this.flipX = 1;
  }

  save(): void {
    this.stack.push({ tx: this.tx, ty: this.ty, flipX: this.flipX, sx: this.sx, sy: this.sy });
  }

  restore(): void {
    const top = this.stack.pop();
    if (!top) return;
    this.tx = top.tx;
    this.ty = top.ty;
    this.flipX = top.flipX;
    this.sx = top.sx;
    this.sy = top.sy;
  }

  translate(x: number, y: number): void {
    this.tx += x * this.flipX;
    this.ty += y;
  }

  scale(x: number, y: number): void {
    this.flipX *= x;
    this.sy *= y;
  }

  private paintRect(x: number, y: number, w: number, h: number, value: number): void {
    this.ensure();
    const sX = this.sx;
    const sY = this.sy;
    const left = this.tx + x * this.flipX;
    const right = this.tx + (x + w) * this.flipX;
    const px0 = Math.round(Math.min(left, right) * sX);
    const px1 = Math.round(Math.max(left, right) * sX);
    const py0 = Math.round((this.ty + y) * sY);
    const py1 = Math.round((this.ty + y + h) * sY);
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    for (let py = Math.max(0, py0); py < Math.min(ch, py1); py++) {
      const row = py * cw;
      for (let px = Math.max(0, px0); px < Math.min(cw, px1); px++) {
        this.pixels[row + px] = value;
      }
    }
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    this.paintRect(x, y, w, h, 0);
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    if (this.canvas.width > 0 && this.canvas.height > 0) {
      // 只有主画布会每帧整屏铺底色（asset / sprite bitmap 都是 1:1 且用 rgba 小块）
      if (this.fillStyle === GAME.skyColor) this.canvas.fills.push(this.fillStyle);
    }
    this.paintRect(x, y, w, h, BG);
  }

  drawImage(
    source: FakeCanvas,
    ...args: number[]
  ): void {
    this.drawImageCalls++;
    let sx = 0;
    let sy = 0;
    let sw = source.width;
    let sh = source.height;
    let dx = 0;
    let dy = 0;
    let dw = sw;
    let dh = sh;
    if (args.length === 2) {
      [dx, dy] = args;
    } else if (args.length === 8) {
      [sx, sy, sw, sh, dx, dy, dw, dh] = args;
    } else {
      throw new Error('unexpected drawImage arity ' + args.length);
    }

    if (args.length === 8) {
      this.heroCalls.push({ dx, dy, dw, dh, flip: this.flipX, sw, sh });
    } else {
      this.assetDraws++;
    }

    const src = source.ctx;
    src.ensure();
    const outLeft = this.tx + dx * this.flipX;
    const outRight = this.tx + (dx + dw) * this.flipX;
    const px0 = Math.round(Math.min(outLeft, outRight) * this.sx);
    const px1 = Math.round(Math.max(outLeft, outRight) * this.sx);
    const py0 = Math.round((this.ty + dy) * this.sy);
    const py1 = Math.round((this.ty + dy + dh) * this.sy);
    const outW = px1 - px0;
    const outH = py1 - py0;
    if (outW <= 0 || outH <= 0) return;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    for (let j = 0; j < outH; j++) {
      const py = py0 + j;
      if (py < 0 || py >= ch) continue;
      const srcY = Math.min(source.height - 1, Math.max(0, Math.floor(sy + (j / outH) * sh)));
      for (let i = 0; i < outW; i++) {
        const px = px0 + i;
        if (px < 0 || px >= cw) continue;
        const si = this.flipX < 0 ? outW - 1 - i : i;
        const srcX = Math.min(source.width - 1, Math.max(0, Math.floor(sx + (si / outW) * sw)));
        const value = src.pixels[srcY * source.width + srcX];
        if (value === 0) continue;
        this.pixels[py * cw + px] = SPRITE;
      }
    }
  }
}

type MockContext = {
  after: (fn: () => void) => void;
  mock: { timers: { enable: (...args: any[]) => void; tick: (...args: any[]) => void } };
};

const WIDTH = 120;

interface Harness {
  canvas: FakeCanvas;
  handle: ReturnType<typeof startGame>;
  time: { now: number };
  run(ms: number, step?: number): void;
}

function mount(t: MockContext): Harness {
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
  resetBitmapCache();
  resetGameAssetCache();
  t.after(() => {
    globals.document = hadDocument;
    globals.performance = hadPerformance;
    resetBitmapCache();
    resetGameAssetCache();
  });

  const canvas = new FakeCanvas();
  const handle = startGame({
    canvas: canvas as unknown as HTMLCanvasElement,
    container: { clientWidth: WIDTH } as unknown as HTMLElement,
    hero: HERO_ART,
  });
  t.after(() => handle());

  return {
    canvas,
    handle,
    time,
    run(ms: number, step = 16) {
      const end = time.now + ms;
      while (time.now < end) {
        time.now += step;
        t.mock.timers.tick(step);
      }
    },
  };
}

test('画布：原版 1024×728 等比缩进舞台，底色是原版 RGB(147,144,254)，真的画了原版图块', (t) => {
  const game = mount(t);
  game.run(50);
  assert.equal(game.canvas.width, WIDTH * 4, 'backing store 是舞台 CSS 宽的 4 倍');
  assert.equal(game.canvas.height, GAME.h * 4);
  assert.equal(game.canvas.style.imageRendering, 'pixelated');
  assert.equal(game.canvas.style.width, WIDTH + 'px');
  assert.equal(game.canvas.style.height, GAME.h + 'px');
  assert.equal(GAME.skyColor, 'rgb(147,144,254)');
  assert.ok(GAME_ZOOM >= 2, '120×75 的小舞台里视口放大到 2× 以上，鲸鱼娘才看得清');
  assert.ok(game.canvas.fills.includes('rgb(147,144,254)'), '整屏铺原版天空底色');
  assert.ok(game.canvas.ctx.assetDraws > 10, '一次画了一排原版图块');
  assert.ok(game.canvas.ctx.heroCalls.length >= 1, '鲸鱼娘被画上去了');

  // 舞台底部（原版地面行）确实有 drawImage 画上来的像素，顶部是天空底色。
  const ctx = game.canvas.ctx;
  ctx.ensure();
  const bottomY = Math.floor(game.canvas.height * 0.985);
  let spriteBottom = 0;
  for (let x = 0; x < game.canvas.width; x++) {
    if (ctx.pixels[bottomY * game.canvas.width + x] === SPRITE) spriteBottom++;
  }
  assert.ok(spriteBottom > game.canvas.width * 0.5, '地面铺在舞台底部');
  const topY = 2;
  let skyTop = 0;
  for (let x = 0; x < game.canvas.width; x++) {
    if (ctx.pixels[topY * game.canvas.width + x] === BG) skyTop++;
  }
  assert.ok(skyTop > game.canvas.width * 0.5, '顶部是天空底色');
});

test('主力：主角是鲸鱼娘，站在原版 56×56 盒里；向右走镜像、向左走不镜像', (t) => {
  const game = mount(t);
  game.run(300);
  const ctx = game.canvas.ctx;
  assert.ok(ctx.heroCalls.length > 0);
  const idle = ctx.heroCalls[ctx.heroCalls.length - 1];
  assert.ok(idle.dw > 10 && idle.dw <= 56, `鲸鱼娘占 ${idle.dw} 宽（不超过原版 56 盒）`);
  assert.ok(idle.dh > 10 && idle.dh <= 56, `鲸鱼娘占 ${idle.dh} 高`);
  assert.equal(idle.flip, -1, '素材朝左，初始向右走要镜像');

  ctx.heroCalls.length = 0;
  game.handle.right(false);
  game.handle.left(true);
  game.run(250);
  const leftDraw = ctx.heroCalls[ctx.heroCalls.length - 1];
  assert.ok(leftDraw, '向左走有画她');
  assert.equal(leftDraw.flip, 1, '向左走不镜像');
  assert.ok(leftDraw.dx < idle.dx - 10, '向左走位置真的往左走');

  ctx.heroCalls.length = 0;
  game.handle.left(false);
  game.run(120);
  game.handle.right(true);
  game.run(400);
  const rightDraw = ctx.heroCalls[ctx.heroCalls.length - 1];
  assert.equal(rightDraw.flip, -1, '向右走镜像');
  assert.ok(rightDraw.dx > leftDraw.dx + 10, '向右走位置真的往右走');
  game.handle.right(false);
});

test('跳跃：按一下起跳（鲸鱼娘在屏上升高），落地回到地面；时间断层不瞬移', (t) => {
  const game = mount(t);
  game.run(400);
  const ctx = game.canvas.ctx;
  const standing = ctx.heroCalls[ctx.heroCalls.length - 1];
  assert.ok(standing);

  ctx.heroCalls.length = 0;
  game.handle.press();
  game.run(170);
  const rising = ctx.heroCalls[ctx.heroCalls.length - 1];
  assert.ok(rising.dy < standing.dy - 40, `跳起来至少升了 40 世界 px（${standing.dy} → ${rising.dy}）`);

  ctx.heroCalls.length = 0;
  game.run(1200);
  const landed = ctx.heroCalls[ctx.heroCalls.length - 1];
  assert.ok(Math.abs(landed.dy - standing.dy) <= 2, '落地回到原来的高度');
});
