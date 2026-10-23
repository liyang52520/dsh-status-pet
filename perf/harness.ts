// Shared measurement harness for the perf benches.
//
// Everything here is a *port*, not a mock of the pet: a fake clock with a 60 Hz
// rAF grid and real setTimeout semantics, a fake 2D canvas, and a simulated
// surface that drives the REAL `stepPlayback` reducer with the REAL resolved
// skin.  The only policy decision the bench owns is *when a tick is scheduled*,
// which is exactly what task-1 changes:
//
//   old policy — a tick every animation frame, like `platform/clock.ts` today.
//   new policy — `Scheduler` (the real one once src/player/scheduler.ts lands,
//                otherwise a byte-for-byte stand-in for the frozen contract):
//                a tick wakes only when the drawn frame would actually change.
//
// Nothing in here is imported by src/, and nothing here mutates src/.

import { cycleMsOf } from '../src/skin/resolve.ts';
import type { ResolvedAnimation, ResolvedSkin } from '../src/skin/resolve.ts';
import { stepPlayback } from '../src/player/timeline.ts';
import type { PlaybackState, TickResult } from '../src/player/timeline.ts';
import type { AnimationPolicy } from '../src/player/rotation.ts';
import type { StateName } from '../src/behavior/vocabulary.ts';
import { FACE } from '../src/skin/geometry.ts';

// ─────────────────────────────────────────────────────────────────────────────
// the frozen Scheduler contract (mirrored so the bench compiles before task-1)
// ─────────────────────────────────────────────────────────────────────────────

export type TickFn = (now: number) => number;

export interface SchedulerPorts {
  now(): number;
  setTimer(fn: () => void, ms: number): number;
  clearTimer(id: number): void;
  requestFrame(fn: (now: number) => void): number;
  cancelFrame(id: number): void;
  hidden(): boolean;
}

export interface Waker {
  (): void;
  wake(): void;
}

export interface SchedulerOpts {
  eagerMs?: number;
  maxSleepMs?: number;
}

interface Task {
  tick: TickFn;
  due: number;
}

/** NaN / negative → 0 (now), Infinity → stays parked.  Mirrors
 *  `normalizeDelay` in the real `src/player/scheduler.ts`. */
export function normalizeDelay(value: number): number {
  if (value === Infinity) return Infinity;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value;
}

/** The frozen Scheduler semantics, written out here so the bench runs against
 *  HEAD (which has no `src/player/scheduler.ts` yet).  `loadScheduler()` below
 *  swaps in the real module the moment it exists. */
export class StandInScheduler {
  ports: SchedulerPorts;
  eagerMs: number;
  maxSleepMs: number;
  tasks: Map<number, Task>;
  seq: number;
  handle: number;
  armedKind: string;
  armedAt: number;
  inFrame: boolean;

  constructor(ports: SchedulerPorts, opts?: SchedulerOpts) {
    this.ports = ports;
    this.eagerMs = opts && typeof opts.eagerMs === 'number' ? opts.eagerMs : 16;
    this.maxSleepMs = opts && typeof opts.maxSleepMs === 'number' ? opts.maxSleepMs : 1000;
    this.tasks = new Map();
    this.seq = 0;
    this.handle = 0;
    this.armedKind = '';
    this.armedAt = -1;
    this.inFrame = false;
  }

  add(tick: TickFn): Waker {
    const id = ++this.seq;
    this.tasks.set(id, { tick, due: this.ports.now() });
    this.arm();
    const waker = (() => this.remove(id)) as Waker;
    waker.wake = () => {
      const task = this.tasks.get(id);
      if (!task) return;
      task.due = this.ports.now();
      this.arm();
    };
    return waker;
  }

  wakeAll(): void {
    const now = this.ports.now();
    for (const task of this.tasks.values()) task.due = now;
    this.arm();
  }

  size(): number {
    return this.tasks.size;
  }

  remove(id: number): void {
    if (!this.tasks.delete(id)) return;
    if (!this.tasks.size) this.cancelHandle();
    else this.arm();
  }

  cancelHandle(): void {
    if (!this.handle) return;
    if (this.armedKind === 'frame') this.ports.cancelFrame(this.handle);
    else this.ports.clearTimer(this.handle);
    this.handle = 0;
    this.armedKind = '';
    this.armedAt = -1;
  }

  arm(): void {
    if (this.inFrame) return; // a frame callback must not arm a second rAF
    if (this.ports.hidden() || !this.tasks.size) {
      this.cancelHandle();
      return;
    }
    let min = Infinity;
    for (const task of this.tasks.values()) if (task.due < min) min = task.due;
    const now = this.ports.now();
    // `min` may be Infinity (every ticker is parked): that is NOT "do nothing" —
    // the real Scheduler keeps the maxSleepMs safety net armed, so mirror it.
    const delay = min === Infinity ? Infinity : Math.max(0, min - now);
    const kind = delay <= this.eagerMs ? 'frame' : 'timer';
    const at = kind === 'frame' ? now + delay : now + Math.min(delay, this.maxSleepMs);
    if (this.handle && this.armedKind === kind && this.armedAt === at) return;
    this.cancelHandle();
    const fire = () => this.fire();
    this.handle = kind === 'frame'
      ? this.ports.requestFrame(fire)
      : this.ports.setTimer(fire, at - now);
    this.armedKind = kind;
    this.armedAt = at;
  }

  fire(): void {
    this.handle = 0;
    this.armedKind = '';
    this.armedAt = -1;
    const now = this.ports.now();
    this.inFrame = true;
    for (const [id, task] of Array.from(this.tasks)) {
      if (!this.tasks.has(id)) continue;
      if (task.due > now) continue; // due only — never disturb a sleeping ticker
      const delay = normalizeDelay(task.tick(now));
      task.due = delay === Infinity ? Infinity : now + delay;
    }
    this.inFrame = false;
    this.arm();
  }
}

/** What the bench uses of a Scheduler — the real class and the stand-in both
 *  satisfy it structurally, so neither has to be named here. */
export interface SchedulerLike {
  add(tick: TickFn): Waker;
  wakeAll(): void;
  size(): number;
}

export interface SchedulerCtor {
  new (ports: SchedulerPorts, opts?: SchedulerOpts): SchedulerLike;
}

/** The real Scheduler once task-1 has landed, the stand-in before that. */
export async function loadScheduler(): Promise<{ Scheduler: SchedulerCtor; real: boolean; from: string }> {
  try {
    const mod = await import('../src/player/scheduler.ts');
    if (mod && typeof mod.Scheduler === 'function') {
      return { Scheduler: mod.Scheduler, real: true, from: 'src/player/scheduler.ts' };
    }
  } catch {
    /* not landed yet — fall through to the stand-in */
  }
  return { Scheduler: StandInScheduler, real: false, from: 'perf/harness.ts (stand-in)' };
}

// ─────────────────────────────────────────────────────────────────────────────
// fake clock: 60 Hz rAF grid + real timer ordering
// ─────────────────────────────────────────────────────────────────────────────

export const FRAME_MS = 1000 / 60;

/** The next 60 Hz grid instant strictly after `t`.
 *
 *  `(floor(t / FRAME_MS) + 1) * FRAME_MS` alone is NOT enough: in floating point
 *  `t / FRAME_MS` can land a hair below the integer it came from, and the clock
 *  then fires "the next frame" an epsilon after the one it is already at — 3635
 *  frames per virtual minute instead of 3600, with time essentially standing
 *  still.  (This happened; it is why the epsilon guard is here.) */
export function nextFrameAt(t: number): number {
  let k = Math.round(t / FRAME_MS) + 1;
  let at = k * FRAME_MS;
  if (!(at > t + 1e-9)) {
    k += 1;
    at = k * FRAME_MS;
  }
  return at;
}

export interface ClockStats {
  frameCallbacks: number;
  timerCallbacks: number;
  frames: number;
}

export class FakeClock implements SchedulerPorts {
  t: number;
  hiddenFlag: boolean;
  stats: ClockStats;
  private seq: number;
  private timers: { id: number; at: number; fn: () => void }[];
  private frames: { id: number; fn: (now: number) => void }[];
  private frameAt: number;
  private lastFireAt: number;
  private stuckGuard: number;

  constructor() {
    this.t = 0;
    this.hiddenFlag = false;
    this.stats = { frameCallbacks: 0, timerCallbacks: 0, frames: 0 };
    this.seq = 0;
    this.timers = [];
    this.frames = [];
    this.frameAt = Infinity;
    this.lastFireAt = -1;
    this.stuckGuard = 0;
  }

  /** The browser's now(). */
  now(): number {
    return this.t;
  }

  hidden(): boolean {
    return this.hiddenFlag;
  }

  setTimer(fn: () => void, ms: number): number {
    const id = ++this.seq;
    this.timers.push({ id, at: this.t + Math.max(0, ms), fn });
    return id;
  }

  clearTimer(id: number): void {
    this.timers = this.timers.filter((t) => t.id !== id);
  }

  requestFrame(fn: (now: number) => void): number {
    const id = ++this.seq;
    if (!this.frames.length) this.frameAt = nextFrameAt(this.t);
    this.frames.push({ id, fn });
    return id;
  }

  cancelFrame(id: number): void {
    this.frames = this.frames.filter((f) => f.id !== id);
    if (!this.frames.length) this.frameAt = Infinity;
  }

  private earliestTimer(until: number): { at: number; index: number } | null {
    let best = -1;
    let bestAt = Infinity;
    for (let i = 0; i < this.timers.length; i++) {
      const at = this.timers[i].at;
      if (at <= until && at < bestAt) {
        bestAt = at;
        best = i;
      }
    }
    return best < 0 ? null : { at: bestAt, index: best };
  }

  /** Run every event up to and including `until`, in virtual time. */
  advanceTo(until: number): void {
    for (;;) {
      const timer = this.earliestTimer(until);
      const frameOk = this.frames.length > 0 && this.frameAt <= until;
      if (!timer && !frameOk) break;
      const fireAt = frameOk && (!timer || this.frameAt <= timer.at) ? this.frameAt : (timer as { at: number }).at;
      if (fireAt === this.lastFireAt) {
        if (++this.stuckGuard > 100000) {
          throw new Error(`[perf harness] fake clock is stuck at t=${fireAt} (event loop would not advance)`);
        }
      } else {
        this.lastFireAt = fireAt;
        this.stuckGuard = 0;
      }
      if (frameOk && (!timer || this.frameAt <= timer.at)) {
        this.t = this.frameAt;
        const due = this.frames;
        this.frames = [];
        this.frameAt = Infinity;
        this.stats.frames++;
        for (const f of due) {
          this.stats.frameCallbacks++;
          f.fn(this.t);
        }
      } else if (timer) {
        this.t = timer.at;
        const t = this.timers.splice(timer.index, 1)[0];
        this.stats.timerCallbacks++;
        t.fn();
      }
    }
    if (this.t < until) this.t = until;
  }
}

/** The old policy: one tick per animation frame, re-armed from inside the
 *  callback exactly like `platform/clock.ts` does today. */
export class FrameLoop {
  clock: FakeClock;
  tick: (now: number) => void;
  frames: number;
  running: boolean;

  constructor(clock: FakeClock, tick: (now: number) => void) {
    this.clock = clock;
    this.tick = tick;
    this.frames = 0;
    this.running = false;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.arm();
  }

  stop(): void {
    this.running = false;
  }

  private arm(): void {
    if (!this.running) return;
    this.clock.requestFrame((now) => {
      if (!this.running) return;
      this.frames++;
      this.tick(now);
      this.arm();
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// the simulated surface (faithful to platform/surface.ts's tick + dirty check)
// ─────────────────────────────────────────────────────────────────────────────

export interface SurfaceCounters {
  reducerCalls: number;
  paints: number;
  clears: number;
}

export class SimSurface {
  skin: ResolvedSkin;
  state: string;
  policy: AnimationPolicy;
  minDwellMs: number;
  reduced: boolean;
  playback: PlaybackState;
  counters: SurfaceCounters;
  private drawnSprite: object | null;
  private drawnDx: number;
  private drawnDy: number;
  private padX: number;
  private baseY: number;

  constructor(skin: ResolvedSkin, state: string, policy: AnimationPolicy, minDwellMs: number, reduced: boolean, startAt: number) {
    this.skin = skin;
    this.state = state;
    this.policy = policy;
    this.minDwellMs = minDwellMs;
    this.reduced = reduced;
    this.playback = { stateName: '', stateSince: Number.NEGATIVE_INFINITY, cycleStart: startAt, rotation: { index: 0, playsRemaining: 0 } };
    this.counters = { reducerCalls: 0, paints: 0, clears: 0 };
    this.drawnSprite = null;
    this.drawnDx = NaN;
    this.drawnDy = NaN;
    this.padX = FACE.padX;
    this.baseY = FACE.baseY;
  }

  animations(): ResolvedAnimation[] {
    const entry = this.skin.states[this.state as StateName] || this.skin.states.idle;
    return entry.animations;
  }

  /** One tick: reduce, dirty-check, paint if needed.  Returns `nextChangeMs`. */
  frame(now: number): number {
    const animations = this.animations();
    if (!animations.length) return Infinity;
    const result: TickResult = stepPlayback({
      now,
      state: this.state,
      animations,
      minDwellMs: this.minDwellMs,
      reduced: this.reduced,
      policy: this.policy,
      mirror: null,
    }, this.playback);
    this.counters.reducerCalls++;

    const frame = result.frame;
    const dx = this.padX + frame.dx;
    const dy = this.baseY + frame.dy;
    if (frame.sprite === this.drawnSprite && dx === this.drawnDx && dy === this.drawnDy) {
      return this.nextChange(now, animations, result);
    }
    this.counters.paints++;
    this.counters.clears++;
    this.drawnSprite = frame.sprite;
    this.drawnDx = dx;
    this.drawnDy = dy;
    return this.nextChange(now, animations, result);
  }

  /** The real value once the module declares it; the contract's equivalent before. */
  private nextChange(now: number, animations: ResolvedAnimation[], result: TickResult): number {
    const declared = (result as { nextChangeMs?: number }).nextChangeMs;
    if (typeof declared === 'number') return declared;
    return nextChangeFallback({ now, animations, result, reduced: this.reduced });
  }
}

export interface NextChangeArgs {
  now: number;
  animations: ResolvedAnimation[];
  result: TickResult;
  reduced: boolean;
}

/** The `nextChangeMs` contract, written out independently of src/ so the bench
 *  can run against a revision that predates it.  Mirrors the settled rule in
 *  `player/timeline.ts`:
 *
 *    · reduced motion, or a one-frame animation  → the end of the current cycle
 *      (the picture inside a cycle cannot change, but the ROTATION still
 *      advances at each cycle end, and that is what the dock listens to);
 *    · otherwise                                 → the next frame boundary inside
 *      the current cycle.
 *
 *  **Never skip a whole hold.**  Tried: a one-frame animation looks like it can
 *  sleep until its hold expires, but `advanceAnimation` only decrements
 *  `playsRemaining` when a cycle ends — skipping the wraps in between stretches
 *  the hold (and the action-report rhythm) roughly 2×.  That is a real
 *  behavioural change, and it only shows up under reduced motion (the catalog
 *  has no one-frame action). */
export function nextChangeFallback(args: NextChangeArgs): number {
  const { now, animations, result, reduced } = args;
  const count = animations.length;
  if (!count) return Infinity;
  const animation = animations[((result.animationIndex % count) + count) % count];
  const total = cycleMsOf(animation);
  if (!(total > 0)) return Infinity;
  let elapsed = now - result.cycleStart;
  if (elapsed >= total) elapsed %= total;
  if (reduced || animation.frames.length <= 1) return total - elapsed;
  let cum = 0;
  for (let i = 0; i < animation.frames.length; i++) {
    cum += animation.frames[i].ms;
    if (cum > elapsed) {
      const delay = cum - elapsed;
      // A boundary an epsilon ahead of `now` must mean "next frame now", not a
      // negative sleep.
      return delay > 0 ? delay : 0;
    }
  }
  return total - elapsed;
}

// ─────────────────────────────────────────────────────────────────────────────
// seeded randomness — the reducer's rotation draws from Math.random, so a
// seeded run is what makes two policies comparable (and the parity test exact)
// ─────────────────────────────────────────────────────────────────────────────

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function withSeededRandom<T>(seed: number, fn: () => T): T {
  const original = Math.random;
  Math.random = mulberry32(seed);
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// fake DOM (only the memory bench wants it; it is installed on demand)
// ─────────────────────────────────────────────────────────────────────────────

export interface CtxStats {
  fillRect: number;
  drawImage: number;
  putImageData: number;
  clearRect: number;
  canvases: number;
}

export function installFakeDom(): { stats: CtxStats; uninstall: () => void } {
  const g = globalThis as Record<string, unknown>;
  const stats: CtxStats = { fillRect: 0, drawImage: 0, putImageData: 0, clearRect: 0, canvases: 0 };
  const savedDocument = g.document;
  const savedImageData = g.ImageData;

  const makeCtx = (canvas: unknown) => {
    const ctx = {
      canvas,
      imageSmoothingEnabled: false,
      fillStyle: '',
      globalAlpha: 1,
      /** The last payload handed to putImageData — how a test reads the pixels
       *  the rasterizer produced without a real canvas.  NOTE: `raster.ts` REUSES
       *  one ImageData buffer across builds, so this reference is live: read it
       *  later and you see the most recent frame, not this canvas' content.
       *  `lastHash` is snapshotted at put time and is the durable record. */
      lastImageData: null as { data: Uint8ClampedArray; width: number; height: number } | null,
      lastHash: null as number | null,
      puts: [] as { img: { data: Uint8ClampedArray; width: number; height: number }; x: number; y: number }[],
      fillRect: () => { stats.fillRect++; },
      clearRect: () => { stats.clearRect++; },
      drawImage: () => { stats.drawImage++; },
      putImageData: (img: { data: Uint8ClampedArray; width: number; height: number }, x: number, y: number) => {
        stats.putImageData++;
        ctx.lastImageData = img;
        // Hash NOW: the buffer is reused by the next build.
        let hash = 0x811c9dc5;
        const data = img.data;
        for (let i = 0; i < data.length; i++) {
          hash ^= data[i];
          hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        ctx.lastHash = hash;
        ctx.puts.push({ img, x, y });
      },
    };
    return ctx;
  };
  const makeCanvas = () => {
    stats.canvases++;
    const canvas = {
      width: 0,
      height: 0,
      style: {} as Record<string, unknown>,
      /** The canvas' ONE 2d context, the way a real canvas has one. */
      ctx: null as ReturnType<typeof makeCtx> | null,
      getContext(kind: string) {
        if (kind !== '2d') return null;
        if (!canvas.ctx) canvas.ctx = makeCtx(canvas);
        return canvas.ctx;
      },
    };
    return canvas;
  };

  if (!g.document) {
    g.document = {
      hidden: false,
      createElement: (tag: string) => (tag === 'canvas' ? makeCanvas() : { style: {} }),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  }
  if (!g.ImageData) {
    g.ImageData = class ImageData {
      width: number;
      height: number;
      data: Uint8ClampedArray;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this.data = new Uint8ClampedArray(w * h * 4);
      }
    };
  }
  return {
    stats,
    uninstall: () => {
      g.document = savedDocument;
      g.ImageData = savedImageData;
    },
  };
}

/** A canvas a test can hand to `startSurface` and read back: it records every
 *  drawImage (the bitmap object plus the destination) with the virtual time. */
export interface RecordingCanvas {
  width: number;
  height: number;
  style: Record<string, unknown>;
  draws: { bitmap: unknown; x: number; y: number; t: number; hash: number | null }[];
  clears: { x: number; y: number; w: number; h: number; t: number }[];
  getContext(kind: string): unknown;
}

/** FNV-1a over the pixels a bitmap canvas was last given.  Read at DRAW time:
 *  a byte-budgeted cache may release a bitmap after it leaves the cache. */
export function hashOfBitmap(bitmap: unknown): number | null {
  const ctx = (bitmap as { ctx?: { lastHash?: number | null } } | null)?.ctx;
  return ctx && typeof ctx.lastHash === 'number' ? ctx.lastHash : null;
}

export function recordingCanvas(now: () => number): RecordingCanvas {
  const draws: RecordingCanvas['draws'] = [];
  const clears: RecordingCanvas['clears'] = [];
  const ctx = {
    canvas: null as unknown,
    imageSmoothingEnabled: false,
    fillStyle: '',
    clearRect: (x: number, y: number, w: number, h: number) => { clears.push({ x, y, w, h, t: now() }); },
    drawImage: (bitmap: unknown, x: number, y: number) => {
      draws.push({ bitmap, x, y, t: now(), hash: hashOfBitmap(bitmap) });
    },
    putImageData: () => {},
    fillRect: () => {},
  };
  const canvas: RecordingCanvas = {
    width: 0,
    height: 0,
    style: {},
    draws,
    clears,
    getContext: (kind: string) => (kind === '2d' ? ctx : null),
  };
  ctx.canvas = canvas;
  return canvas;
}

/** FNV-1a over a sprite's pixels, derived independently of `platform/raster.ts`
 *  (transparent stays 0, everything else becomes the palette colour). */
export function spriteHash(sprite: { w: number; h: number; px: Uint8Array }, palette: string[]): number {
  const table = new Uint32Array(256);
  for (let i = 1; i < Math.min(palette.length, 256); i++) {
    const hex = palette[i];
    if (typeof hex !== 'string' || hex.length < 7) continue;
    const rgb = parseInt(hex.slice(1, 7), 16);
    // ABGR little-endian, the same packing raster.ts uses.
    table[i] = (((255 << 24) | ((rgb & 255) << 16) | (((rgb >> 8) & 255) << 8) | ((rgb >> 16) & 255)) >>> 0);
  }
  const bytes = new Uint8Array(sprite.w * sprite.h * 4);
  const words = new Uint32Array(bytes.buffer);
  for (let i = 0; i < sprite.px.length; i++) {
    const idx = sprite.px[i];
    if (idx) words[i] = table[idx];
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

// ─────────────────────────────────────────────────────────────────────────────
// misc
// ─────────────────────────────────────────────────────────────────────────────

export function miB(bytes: number): string {
  return (bytes / 1048576).toFixed(2);
}

export function pad(s: string | number, n: number, right = false): string {
  const text = String(s);
  return right ? text.padStart(n) : text.padEnd(n);
}

export function num(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return 'inf';
  return n.toFixed(digits);
}

export function header(title: string): void {
  const line = '─'.repeat(Math.max(20, title.length + 4));
  console.log('\n' + line + '\n  ' + title + '\n' + line);
}
