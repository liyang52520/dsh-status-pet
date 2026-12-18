// The per-canvas driver, exercised for real: a fake canvas that records PIXELS,
// a fake clock, and the real `startSurface` — including the two things that were
// added for this round and that a browser would only catch by eye:
//
//   1. **the dirty rectangle** — a redraw clears exactly the previous frame's
//      rectangle and the new one's, instead of the whole canvas.  If that math is
//      wrong the pet leaves a ghost behind, so the assertion is the strong one:
//      after a sequence of frames the canvas must be BIT-IDENTICAL to what a
//      "clear everything, then draw" implementation would have produced;
//   2. **the deferred backing store** — a preview canvas mounts as 1×1 (that is
//      how 200 Workshop rows stop reserving ~20 MB) and is sized on the first tick
//      that actually paints.
//
// The platform layer is not DOM-free, so this file builds the smallest DOM it can:
// a canvas whose 2D context fills rectangles into a pixel buffer.  `ImageData` does
// not exist in node, so `raster.ts` takes its fillRect path — which is exactly the
// path a host without ImageData takes in the browser.

import test from 'node:test';
import assert from 'node:assert/strict';

import { FACE } from '../src/skin/geometry.ts';
import { resolveSkin } from '../src/skin/resolve.ts';
import type { ResolvedSkin } from '../src/skin/resolve.ts';
import type { Artwork, StateTable } from '../src/skin/model.ts';
import { startSurface } from '../src/platform/surface.ts';
import type { SurfaceHandle } from '../src/platform/surface.ts';
import { tickerCount } from '../src/platform/clock.ts';

// ── a canvas that remembers pixels ──

const COLOURS = new Map<string, number>([['#ff0000', 1], ['#00ff00', 2]]);

class FakeCanvas {
  style: Record<string, string> = {};
  readonly ctx: FakeContext;
  width = 0;
  height = 0;

  constructor() {
    this.ctx = new FakeContext(this);
  }

  getContext(): FakeContext { return this.ctx; }
}

class FakeContext {
  imageSmoothingEnabled = true;
  fillStyle = '';
  /** y * width + x → palette value (0 = transparent). */
  pixels = new Uint8Array(0);
  private readonly canvas: FakeCanvas;

  constructor(canvas: FakeCanvas) {
    this.canvas = canvas;
  }

  private ensure(): void {
    const size = this.canvas.width * this.canvas.height;
    if (this.pixels.length !== size) this.pixels = new Uint8Array(size);
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    this.ensure();
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) {
        if (i < 0 || j < 0 || i >= this.canvas.width || j >= this.canvas.height) continue;
        this.pixels[j * this.canvas.width + i] = 0;
      }
    }
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.ensure();
    const value = COLOURS.get(this.fillStyle) || 0;
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) {
        if (i < 0 || j < 0 || i >= this.canvas.width || j >= this.canvas.height) continue;
        this.pixels[j * this.canvas.width + i] = value;
      }
    }
  }

  /** The one form the surface uses: `drawImage(bitmap, dx, dy)`. */
  drawImage(src: FakeCanvas, dx: number, dy: number): void {
    this.ensure();
    const from = src.ctx;
    for (let j = 0; j < src.height; j++) {
      for (let i = 0; i < src.width; i++) {
        const value = from.pixels[j * src.width + i];
        if (!value) continue;
        const x = dx + i;
        const y = dy + j;
        if (x < 0 || y < 0 || x >= this.canvas.width || y >= this.canvas.height) continue;
        this.pixels[y * this.canvas.width + x] = value;
      }
    }
  }
}

// ── the fake DOM + the fake clock, tied together ──

type MockContext = {
  after: (fn: () => void) => void;
  mock: { timers: { enable: (...args: any[]) => void; tick: (...args: any[]) => void } };
};

interface Harness {
  canvas: FakeCanvas;
  state: { current: string };
  handle: SurfaceHandle;
  /** Move the fake wall clock to `time` and let node's mock timers fire. */
  at(time: number): void;
}

function installFakeDom(t: MockContext): { canvas: FakeCanvas; at: (time: number) => void; time: { now: number } } {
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
  });

  const canvas = new FakeCanvas();
  return {
    canvas,
    time,
    at(next: number) {
      const delta = next - time.now;
      time.now = next;
      t.mock.timers.tick(delta);
    },
  };
}

function mount(
  t: MockContext,
  skin: ResolvedSkin | null,
  options: { state?: string; reduced?: boolean; onAction?: (id: string) => void } = {},
): Harness {
  const dom = installFakeDom(t);
  const canvas = dom.canvas;
  canvas.width = 1;
  canvas.height = 1;
  const state = { current: options.state ?? 'idle' };
  const handle = startSurface(canvas as unknown as HTMLCanvasElement, {
    skin: () => skin,
    state,
    reduced: { current: !!options.reduced },
    scale: () => 1,
    onAction: options.onAction,
  });
  t.after(() => handle());
  return { canvas, state, handle, at: dom.at };
}

// ── the fixture artwork: two frames that WOULD ghost if the clear were wrong ──

/** 4×4, all index 1 (red).  A row is TWO characters per pixel. */
const SOLID = ['01010101', '01010101', '01010101', '01010101'];
/** 4×4: the top half index 2 (green), the bottom half TRANSPARENT — the frame that
 *  leaves the previous one showing through if the dirty rectangle missed. */
const TOP_HALF = ['02020202', '02020202', '00000000', '00000000'];

function artwork(): Artwork {
  return {
    palette: ['transparent', '#ff0000', '#00ff00'],
    actions: [
      { id: 'green', name: 'green', frameMs: 100, frames: [
        { art: { rows: TOP_HALF } },
        { dx: 8, art: { rows: SOLID } },
      ] },
      { id: 'red', name: 'red', frameMs: 100, frames: [{ art: { rows: SOLID } }] },
    ],
    states: { idle: ['green'], tool: ['red'] } as unknown as StateTable,
  };
}

const SKIN: ResolvedSkin = resolveSkin(artwork(), 'fixture')!;
const PAD = FACE.padX;
const BASE = FACE.baseY;

const at = (canvas: FakeCanvas, x: number, y: number): number =>
  canvas.ctx.pixels[y * canvas.width + x];

/** What "clear the whole canvas, then draw one 4×4 block at (x, y)" would leave —
 *  the reference a correct dirty-rectangle draw must be identical to. */
function oneBlock(canvas: FakeCanvas, x: number, y: number, value: number): number[] {
  const out = new Array<number>(canvas.width * canvas.height).fill(0);
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) out[(y + j) * canvas.width + (x + i)] = value;
  }
  return out;
}

// ── the tests ──

test('surface: a fresh canvas is sized on its first paint, not at mount', (t) => {
  const h = mount(t, SKIN);
  assert.deepEqual([h.canvas.width, h.canvas.height], [1, 1], 'a preview canvas costs 1×1 until it paints');
  assert.equal(tickerCount(), 1, 'and it is attached to the shared clock');

  h.at(16);

  assert.deepEqual(
    [h.canvas.width, h.canvas.height],
    [FACE.canvasW, FACE.canvasH],
    'the real backing store is allocated on the first paint',
  );
  assert.equal(at(h.canvas, PAD, BASE), 2, 'frame 0 (the green half) is on screen');
  assert.equal(at(h.canvas, PAD, BASE + 2), 0, 'and nothing is drawn where it is transparent');
  const expected = oneBlock(h.canvas, PAD, BASE, 2);
  for (let i = 0; i < 4; i++) {
    expected[(BASE + 2) * h.canvas.width + PAD + i] = 0;
    expected[(BASE + 3) * h.canvas.width + PAD + i] = 0;
  }
  assert.deepEqual(Array.from(h.canvas.ctx.pixels), expected, 'frame 0 is exactly its top half');
});

test('surface: a redraw leaves no ghost — the canvas equals a full-clear + draw', (t) => {
  const h = mount(t, SKIN);
  h.at(16); // frame 0: the green top half at (16,16)
  assert.equal(at(h.canvas, PAD, BASE), 2);
  assert.equal(at(h.canvas, PAD, BASE + 1), 2);
  assert.equal(at(h.canvas, PAD, BASE + 2), 0, 'and its bottom half really is empty');

  h.at(116); // frame 1: a solid block, moved 8px to the right

  // The strong form, in one assertion: the canvas must be byte-identical to what
  // "clear everything, then draw this frame" would have produced.  A dirty
  // rectangle that forgot to clear the previous frame leaves pixels behind and
  // this comparison sees them.
  assert.deepEqual(
    Array.from(h.canvas.ctx.pixels),
    oneBlock(h.canvas, PAD + 8, BASE, 1),
    'the dirty-rectangle canvas is identical to a full-clear one — no ghost',
  );
  assert.equal(at(h.canvas, PAD, BASE), 0, 'where frame 0 was, nothing is left');
  assert.equal(at(h.canvas, PAD + 8, BASE), 1, 'and the moved frame is where it declares');
});

test('surface: a state change waits for the settle, then repaints (the wake contract)', (t) => {
  const h = mount(t, SKIN, { state: 'tool' });
  h.at(16);
  assert.deepEqual(
    Array.from(h.canvas.ctx.pixels),
    oneBlock(h.canvas, PAD, BASE, 1),
    'tool draws its red block',
  );

  // The state moves and the owner wakes the ticker.  The director adopts the new
  // state only after `stateSettleMs` (240 ms) — a think/stream/tool flap must not
  // turn her into a twitch.  (pet-canvas's state effect calls handle.wake().)
  h.state.current = 'idle';
  h.handle.wake();
  h.at(132);
  assert.deepEqual(
    Array.from(h.canvas.ctx.pixels),
    oneBlock(h.canvas, PAD, BASE, 1),
    'one frame after the wake the old state is still on screen',
  );

  h.at(280);
  assert.deepEqual(
    Array.from(h.canvas.ctx.pixels),
    oneBlock(h.canvas, PAD, BASE, 1),
    'and it stays until the settle has elapsed (the phrase ended into a rest first)',
  );

  h.at(372);
  // idle's first frame is the green TOP half — the red block must be gone entirely.
  assert.equal(at(h.canvas, PAD, BASE), 2, 'after the settle the green frame is on screen');
  assert.equal(at(h.canvas, PAD, BASE + 2), 0, 'the green frame is only its top half');
  assert.equal(at(h.canvas, PAD + 1, BASE + 3), 0, 'and the red block is gone');
});

test('surface: with no skin there is nothing to draw, and the ticker parks', (t) => {
  const h = mount(t, null);
  let paints = 0;
  const original = FakeContext.prototype.fillRect;
  FakeContext.prototype.fillRect = function (this: FakeContext, ...args: [number, number, number, number]) {
    paints++;
    return original.apply(this, args);
  };
  try {
    h.at(16);
    assert.equal(paints, 0, 'a blank skin paints nothing');
    // A minute of nothing: the ticker reported “nothing to do”, so it is not being
    // called 60 times a second for a canvas that cannot draw.
    for (let second = 1; second <= 60; second++) h.at(16 + second * 1000);
    assert.equal(paints, 0);
    assert.deepEqual(
      [h.canvas.width, h.canvas.height],
      [1, 1],
      'and it never even allocated a backing store',
    );
  } finally {
    FakeContext.prototype.fillRect = original;
  }
});

test('surface: reduced motion paints the first frame and then never moves', (t) => {
  const h = mount(t, SKIN, { reduced: true });
  h.at(16);
  assert.equal(at(h.canvas, PAD, BASE), 2, 'frame 0, the whole time');
  const before = Array.from(h.canvas.ctx.pixels);

  for (let i = 1; i <= 20; i++) h.at(16 + i * 200);
  assert.deepEqual(Array.from(h.canvas.ctx.pixels), before, 'twenty frame boundaries later, the same pixels');
});

test('surface: onAction fires on an action CHANGE, not every frame', (t) => {
  const actions: string[] = [];
  const h = mount(t, SKIN, { onAction: (id) => actions.push(id) });
  for (let i = 1; i <= 40; i++) h.at(16 * i);
  // The fixture's idle state has exactly ONE action, so the director never rolls
  // anything new: one report at the first paint, then silence.
  assert.deepEqual(actions, ['green'], 'the playing action is reported exactly once');
});
