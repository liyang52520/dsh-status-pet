// Per-canvas surface: ONE driver that sizes the backing store, feeds the pure
// tick reducer, paints through the sprite cache, and returns a disposer.
//
// Four rules keep the workspace cheap, and they are all about **not working**:
//
//   1. **Off-screen canvases are detached from the clock entirely.**  The
//      Workshop mounts 200+ canvases at once (106 library rows, the picker); almost none of them are in the viewport.  `watchVisibility`
//      (platform/visibility.ts) attaches this surface to the shared clock only
//      while its canvas is inside the viewport plus a warm-up margin, so a
//      hidden row costs nothing at all — not even a call.
//   2. **The skin is resolved once, not per frame.**  A canvas showed the same
//      skin for its whole life unless a write, a chunk landing or another tab
//      moved it; all three arrive as the one `status:skin-changed` event.  So the
//      per-frame `readStored()` — 100+ localStorage reads per frame across the
//      Workshop — is gone.
//   3. **A tick that would draw the same sprite draws nothing** (the identity
//      dirty check), so a still animation is O(1) per frame.
//   4. **The ticker says when it next needs to be called** — `tick` returns the
//      reducer's `nextChangeMs`, so the shared clock (player/scheduler.ts) can
//      sleep through the 18–43× of vsyncs on which nothing would have changed,
//      instead of being woken 60 times a second for nothing.  Anything that can
//      move the answer (the state ref, the skin, reduced motion) calls `wake()`.
//
//   roll: 'lead'   publishes the animation to the take channel every tick,
//                   so one or more followers can mirror it — that is the dock
//   roll: 'follow' mirrors the published take when state and skin match,
//                   otherwise plays freely — that is the popup
//   roll: 'free'   no coupling — cards, rows, the board

import { FACE } from '../skin/geometry.ts';
import type { ResolvedSkin, ResolvedState } from '../skin/resolve.ts';
import { onSkinChange } from '../skin/session.ts';
import { TUNING } from '../behavior/tuning.ts';
import { stepPlayback, createPlayback } from '../player/timeline.ts';
import type { PlaybackState, TickInput, TickResult } from '../player/timeline.ts';
import { leadTake, publish } from '../player/sync.ts';
import type { AnimationPolicy } from '../player/rotation.ts';
import { addTicker } from './clock.ts';
import type { Waker } from '../player/scheduler.ts';
import { watchVisibility } from './visibility.ts';
import { spriteBitmap } from './bitmap.ts';
import { drawSprite } from './raster.ts';

export type MutableRef<T> = { current: T };

const DEFAULT_POLICY: AnimationPolicy = {
  minPlays: TUNING.minPlays,
  jitter: TUNING.playJitter,
};

/** 跟随方最多睡这么久就要醒来核对一次「leader 还在吗」。 必须小于 player/sync.ts 的
 *  `STALE_MS`（250ms），否则 leader 消失后弹窗会多镜像一会儿才自己接手。 */
const LEAD_CHECK_MS = 200;

export type SurfaceRole = 'lead' | 'follow' | 'free';

/** `startSurface` 的返回值：仍是**可调用**的 disposer（`stop()`），另带 `wake()`。 */
export interface SurfaceHandle {
  (): void;
  wake(): void;
}

export interface SurfaceOptions {
  /** The skin to draw, resolved to a value or null (explicit blank).  Called
   *  ONCE per change now, not once per tick — "follow the active skin" is still
   *  a view concern (the caller builds a closure over `session.activeSkin()`),
   *  and a change re-resolves through the skin-change event. */
  skin: () => ResolvedSkin | null;
  /** The state (or reaction) name — through a ref, so a change never restarts
   *  the loop.  **Writing it must be followed by `handle.wake()`** (pet-canvas
   *  does), or the surface may be asleep through the change. */
  state: MutableRef<string>;
  reduced: MutableRef<boolean>;
  /** Canvas px per sprite pixel (one face now).  Called when the skin changes. */
  scale: (skin: ResolvedSkin) => number;
  /** CSS zoom on the element only; the backing store stays unscaled. */
  zoom?: number;
  roll?: SurfaceRole;
  /** Called when the ANIMATION the surface is playing changes — not every tick,
   *  only on a roll.  The dock uses it to pick a speech line for the tone she is
   *  currently in; nothing else needs it. */
  onAction?: (actionId: string) => void;
}

/** The CSS attributes every pet canvas shares.
 *
 *  `smooth` is the ONE exception to `pixelated`, and it exists for the Resident
 *  layer: the status bar shows the whole character at 1:8 (RESIDENT_ZOOM), and
 *  nearest-neighbour downscaling at that ratio throws away 63 of every 64 pixels
 *  — the pet turns into scattered noise.  A smoothed 1:8 resample keeps the
 *  silhouette readable.  Every other canvas draws at an integer up- or
 *  down-scale where `pixelated` is exactly right.
 *
 *  `deferBacking` 让元素先以 **1×1** 的 backing store 挂上（CSS 盒子仍然是最终尺寸，
 *  所以布局、可见性、像素比全都不变），真正的 160×160 由 `prepare()` 在**第一次真正
 *  要画**的时候分配。 工作台一屏能挂两百多块缩略图，每块 160×160×4 = 100KB 的
 *  backing store 是**挂载即分配**的 —— 那是 20MB 只为了给看不见的行留位置。 没缩略图
 *  被观察器证明可见之前，它们连时钟都没挂上，所以那 1×1 不会露出任何东西。 */
export function canvasAttrs(
  pixelW: number,
  pixelH: number,
  cssW: number,
  cssH: number,
  smooth?: boolean,
  deferBacking?: boolean,
): Record<string, unknown> {
  return {
    width: deferBacking ? 1 : pixelW,
    height: deferBacking ? 1 : pixelH,
    style: {
      display: 'block',
      width: cssW + 'px',
      height: cssH + 'px',
      imageRendering: smooth ? 'auto' : 'pixelated',
      pointerEvents: 'none',
      userSelect: 'none',
    },
  };
}

/** Start playing a pet surface on `canvas`.  Returns a callable disposer that
 *  also carries `wake()`. */
export function startSurface(
  canvas: HTMLCanvasElement,
  opts: SurfaceOptions,
): SurfaceHandle {
  const maybeCtx = canvas.getContext('2d');
  // A canvas without a 2D context (exhausted contexts, a stubbed DOM) degrades to
  // "nothing to draw" instead of throwing out of a mount effect.
  if (!maybeCtx) return noopHandle();
  const ctx: CanvasRenderingContext2D = maybeCtx;
  ctx.imageSmoothingEnabled = false;

  const skinFn = opts.skin;
  const stateRef = opts.state;
  const reducedRef = opts.reduced;
  const scaleFor = opts.scale;
  const zoom = opts.zoom || 1;
  const role: SurfaceRole = opts.roll || 'free';
  const onAction = opts.onAction;

  const playback: PlaybackState = createPlayback(performance.now());

  /** The resolved skin, held until something actually moves it. */
  let skin: ResolvedSkin | null = null;
  let skinValid = false;

  /** The geometry of the held skin: computed on a skin change, not per tick. */
  let scale = 1;
  let specW = 0;
  let specH = 0;
  let baseY = 0;
  let padX = 0;
  let cw = 0;
  let ch = 0;

  /** 状态 → 已解析动画表。 `ResolvedSkin.states` 上挂的是 getter（每次读都过一次
   *  Map 查找），而这条路径**每个 tick 每个表面**都要走一次。 缓存一个「上一次问的
   *  是哪个状态 + 答案」，因为绝大多数 tick 问的都是同一个状态。 */
  let stateKey: string | null = null;
  let stateEntry: ResolvedState | null = null;

  /** 复用的输入/输出草稿：逐帧零分配。 */
  const tickInput: TickInput = {
    now: 0,
    state: '',
    animations: [],
    minDwellMs: TUNING.stateMinDwellMs,
    reduced: false,
    policy: DEFAULT_POLICY,
    mirror: null,
  };
  const tickResult = {} as TickResult;

  let drawnSpriteId: object | null = null;
  let drawnScale = 0;
  /** The offset the last drawn frame had.  The sprite identity alone is NOT a
   *  sufficient dirty check: two frames may share one `Drawing` (the sprite cache
   *  is keyed by the drawing object) while differing in `dx`/`dy` — a hop authored
   *  as "same pixels, moved" would then never move. */
  let drawnDx = 0;
  let drawnDy = 0;
  /** 上一次真正画上去的那块矩形（画布坐标）。 重绘只需要把它清掉 —— 整幅
   *  `clearRect` 在 160×160 上多清 36%，而且每个表面每帧都清。 */
  let drawnW = 0;
  let drawnH = 0;
  let blanked = true;

  /** The last action reported to `onAction`, so a tick that rolled nothing is
   *  silent. */
  let reportedActionId: string | null = null;

  function currentSkin(): ResolvedSkin | null {
    if (!skinValid) {
      skin = skinFn();
      skinValid = true;
      prepare();
    }
    return skin;
  }

  /** The animations of the state being played, with the idle fallback — cached by
   *  state name so the per-tick path is one string compare. */
  function animationsFor(active: ResolvedSkin, name: string): ResolvedState | null {
    if (stateKey === name && stateEntry) return stateEntry;
    const entry = active.states[name as import('../behavior/vocabulary.ts').StateName]
      || active.states.idle;
    stateKey = name;
    stateEntry = entry || null;
    return stateEntry;
  }

  /** Fold the (possibly new) skin into the canvas: scale, spec, backing store,
   *  CSS box.  A backing-store resize clears the canvas, so the sprite identity
   *  is reset and the next tick paints.
   *
   *  这也是**唯一**分配 backing store 的地方：`deferBacking` 的画布挂载时只有 1×1，
   *  真正的 160×160 在这里（第一次真的要画的时候）才出现。 */
  function prepare(): void {
    if (!skin) return;
    drawnSpriteId = null;
    drawnDx = 0;
    drawnDy = 0;
    drawnW = 0;
    drawnH = 0;
    stateKey = null;
    stateEntry = null;
    // A skin change can move the action under the same id: report the new one even
    // if the id string happens to match, so the dock's tone never sticks.
    reportedActionId = null;
    blanked = false;
    scale = scaleFor(skin);
    const spec = FACE;
    specW = spec.canvasW;
    specH = spec.canvasH;
    baseY = spec.baseY;
    padX = spec.padX;
    cw = specW * scale;
    ch = specH * scale;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
      ctx.imageSmoothingEnabled = false;
    }
    const cssW = cw * zoom;
    const cssH = ch * zoom;
    if (canvas.style.width !== cssW + 'px' || canvas.style.height !== cssH + 'px') {
      canvas.style.width = cssW + 'px';
      canvas.style.height = cssH + 'px';
    }
  }

  function tick(now: number): number {
    const active = currentSkin();
    if (!active) {
      if (!blanked) {
        ctx.clearRect(0, 0, cw, ch);
        blanked = true;
        drawnSpriteId = null;
        drawnW = 0;
        drawnH = 0;
      }
      // 没有皮肤：画不出东西，等到有人 `wake()`（皮肤变化会）。
      return Infinity;
    }

    const currentState = stateRef.current;
    const entry = animationsFor(active, currentState);
    const animations = entry ? entry.animations : null;
    if (!animations || !animations.length) return Infinity;

    const mirrored = role === 'follow'
      ? leadTake(active.name, currentState, animations.length, now)
      : null;

    tickInput.now = now;
    tickInput.state = currentState;
    tickInput.animations = animations;
    tickInput.reduced = reducedRef.current;
    tickInput.mirror = mirrored;
    const result = stepPlayback(tickInput, playback, tickResult);

    if (role === 'lead') {
      publish(active.name, currentState, result.animationIndex, result.cycleStart, now);
    }

    // Report a ROLL, not a tick: the owner re-renders (it holds the tone), and
    // an animation is held for several plays, so this fires every few seconds.
    if (onAction) {
      const action = animations[result.animationIndex % animations.length];
      const actionId = action && action.id ? action.id : null;
      if (actionId && actionId !== reportedActionId) {
        reportedActionId = actionId;
        onAction(actionId);
      }
    }

    // 下一次唤醒：画面自己的节奏；跟随方还要保证不超过 LEAD_CHECK_MS —— 否则
    // leader 停了（那个标签页隐藏了）而它还在照旧镜像，自己接手要等太久。
    let next = result.nextChangeMs;
    if (mirrored && next > LEAD_CHECK_MS) next = LEAD_CHECK_MS;

    const frame = result.frame;
    if (!frame) return next;
    const dx = (padX + frame.dx) * scale;
    const dy = (baseY + frame.dy) * scale;
    if (frame.sprite === drawnSpriteId && scale === drawnScale && dx === drawnDx && dy === drawnDy) {
      return next;
    }

    const bitmap = spriteBitmap(frame.sprite, active.palette, scale);
    const bw = bitmap ? bitmap.width : frame.sprite.w * scale;
    const bh = bitmap ? bitmap.height : frame.sprite.h * scale;

    // 只清「上一次画上去的那块」和「这一次要画的那块」——精确的脏矩形，不是整幅。
    // 冻结 catalog 里没有任何一帧用到 dx/dy 也没有 prop（424/424 实测），所以这里
    // 的矩形就是位图矩形本身；`drawSprite` 的 prop 路径也画在同一张位图里。
    if (drawnW > 0 && drawnH > 0) ctx.clearRect(drawnDx, drawnDy, drawnW, drawnH);
    if (drawnDx !== dx || drawnDy !== dy || drawnW !== bw || drawnH !== bh) {
      ctx.clearRect(dx, dy, bw, bh);
    }

    drawnSpriteId = frame.sprite;
    drawnScale = scale;
    drawnDx = dx;
    drawnDy = dy;
    drawnW = bw;
    drawnH = bh;
    blanked = false;

    if (bitmap) {
      ctx.drawImage(bitmap, dx, dy);
    } else {
      drawSprite(ctx, frame.sprite, active.palette, scale, dx, dy);
    }
    return next;
  }

  // ── the three switches: "is it on screen?", "did the skin move?", "wake up" ──

  let waker: Waker | null = null;
  let disposed = false;

  function start(): void {
    if (waker || disposed) return;
    waker = addTicker(tick);
  }

  function stop(): void {
    if (!waker) return;
    waker();
    waker = null;
  }

  // NOTE the order: `disposed` must exist before `watchVisibility` runs, because a
  // host without IntersectionObserver calls its watcher SYNCHRONOUSLY (visible =
  // true → `start()`).
  const unwatch = watchVisibility(canvas, (visible) => {
    if (visible) start();
    else stop();
  });

  // A write (ours or another tab's), the artwork chunk landing, a skin switch —
  // all of it arrives here as one event, and re-resolving on it is exact: the
  // store cannot have changed without one.
  const offChange = onSkinChange(() => {
    skinValid = false;
    // Re-resolve now, so the frame that follows the event is already correct —
    // and wake the ticker, because a skin change moves the animations, the
    // geometry AND the next frame boundary.
    if (waker) {
      currentSkin();
      waker.wake();
    }
  });

  const handle = (() => {
    disposed = true;
    unwatch();
    offChange();
    stop();
  }) as SurfaceHandle;
  handle.wake = () => {
    if (waker) waker.wake();
  };

  return handle;
}

/** A canvas we cannot drive at all: a disposer that does nothing (and a `wake`
 *  that does nothing), so callers never branch. */
function noopHandle(): SurfaceHandle {
  const handle = (() => {}) as SurfaceHandle;
  handle.wake = () => {};
  return handle;
}
