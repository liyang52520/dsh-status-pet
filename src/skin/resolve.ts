// Resolution: an `Artwork` document → render-ready data.
//
// This is the hot end of the wardrobe.  A canvas asks for a skin every frame and
// the Workshop asks for eleven states plus up to 107 actions, so nothing here
// does work twice for artwork that did not change:
//
//   * `resolveSkin`/`resolveActionSkin` are memoized by (ARTWORK OBJECT, name).
//     Artwork is immutable, so an unchanged document gives back the very same
//     `ResolvedSkin` — the same state table, the same `Sprite` objects, and
//     therefore the same pre-rendered bitmaps in the renderer's cache.
//   * the per-state bodies stay LAZY (a canvas plays one state), and two states
//     that play the same actions SHARE one object by identity — the memo key is
//     the selection, not the state name.  An unassigned state IS the idle
//     resolution.
//   * a drawing is parsed through `spriteFor`, memoized per drawing object, so
//     re-resolving one skin re-uses every sprite.
//
// Pure: no storage, no registry, no events.  `session.ts` is what makes it live.

import { STATE_NAMES } from '../behavior/vocabulary.ts';
import type { StateName, Tone } from '../behavior/vocabulary.ts';
import { FACE } from './geometry.ts';
import { DEFAULT_FRAME_MS } from './model.ts';
import type { Action, Artwork, Sprite } from './model.ts';
import { actionById } from './library.ts';
import { blankRows, spriteFor } from './pixels.ts';
import { ACTION_TONES } from './tones.ts';

/** One frame, parsed and render-ready: its sprite plus the whole-frame offset
 *  (the renderer draws at `padX + dx`). */
export interface ResolvedFrame {
  ms: number;
  sprite: Sprite;
  dx: number;
  dy: number;
}

/** One action's whole loop, ready to play. */
export interface ResolvedAnimation {
  /** The action this was resolved from — what the surface reports to its owner
   *  so the dock can pick a speech line for the tone she is currently in.
   *  Optional: a hand-built animation (a fixture) carries no id. */
  id?: string;
  /** 这个动作的音区（见 skin/tones.ts）。 导演用它把相邻动作编成一个场景：
   *  同一音区的动作连着演几拍，再换主题。 没有标签的手搭动画为 undefined。 */
  tone?: Tone;
  frames: ResolvedFrame[];
  /** One full play-through, in ms.  Computed once here instead of re-summing
   *  the frame list on every tick (the reducer asks for it two or three times
   *  per frame, per surface).  Optional so a hand-built animation still works:
   *  `cycleMsOf` falls back to the sum. */
  totalMs?: number;
  /** 每帧的**累计起点**：`starts[i]` = 第 i 帧开始播放时已过去的 ms，`starts[0] = 0`。
   *  逐帧扫描定位本来就是 O(帧数)（≤60），但限期调度还得回答「**下一帧边界**离现在
   *  多远」，那需要一个能直接读的边界表。 同样只算一次。 */
  starts?: number[];
  /** 首尾相接、一直循环：乐句演完立刻从第 0 帧接着演，不进中性停顿。 只有"一个动作
   *  当成整张皮肤"（走路时弹窗演的那组迈步循环）会带上它；普通动作是演一遍歇一下。 */
  loop?: boolean;
}

/** One animation's cycle length in ms. */
export function cycleMsOf(animation: ResolvedAnimation): number {
  if (typeof animation.totalMs === 'number') return animation.totalMs;
  let sum = 0;
  for (let i = 0; i < animation.frames.length; i++) sum += animation.frames[i].ms;
  animation.totalMs = sum;
  return sum;
}

/** 帧起点表，按需补齐（手搭的动画也一样能用）。 */
export function frameStartsOf(animation: ResolvedAnimation): number[] {
  const cached = animation.starts;
  if (cached && cached.length === animation.frames.length) return cached;
  const starts = new Array<number>(animation.frames.length);
  let at = 0;
  for (let i = 0; i < animation.frames.length; i++) {
    starts[i] = at;
    at += animation.frames[i].ms;
  }
  animation.starts = starts;
  if (animation.totalMs === undefined) animation.totalMs = at;
  return starts;
}

/** One state's animations: what the player may roll between. */
export interface ResolvedState {
  animations: ResolvedAnimation[];
}

/** Render-ready skin data for one skin. */
export interface ResolvedSkin {
  name: string;
  palette: string[];
  /** Every state name, pre-filled from idle where the artwork is silent. */
  states: Record<StateName, ResolvedState>;
  canvasW: number;
  canvasH: number;
  baseY: number;
}

function animationOf(action: Action, tone?: Tone): ResolvedAnimation {
  let totalMs = 0;
  const frames: ResolvedFrame[] = new Array(action.frames.length);
  const starts: number[] = new Array(action.frames.length);
  for (let i = 0; i < action.frames.length; i++) {
    const frame = action.frames[i];
    const ms = frame.ms ?? action.frameMs;
    starts[i] = totalMs;
    totalMs += ms;
    frames[i] = {
      ms,
      sprite: spriteFor(frame.art),
      dx: frame.dx || 0,
      dy: frame.dy || 0,
    };
  }
  return { id: action.id, tone, frames, totalMs, starts };
}

/** The animation a state plays when the artwork names nothing (and what the pen
 *  shows before the chunk lands): one still, empty frame.  Module-level so its
 *  sprite is parsed once. */
const BLANK_ACTION: Action = {
  id: '\u0000blank',
  name: '',
  frameMs: DEFAULT_FRAME_MS,
  frames: [{ art: { rows: blankRows(FACE.size) } }],
};

function stateAnimations(art: Artwork, skinName: string): Record<StateName, ResolvedState> {
  const tones = ACTION_TONES[skinName];
  const byId = new Map(art.actions.map((action) => [action.id, action]));
  const selection = (name: string): { actions: Action[]; key: string } | null => {
    const ids = art.states[name as StateName];
    if (!Array.isArray(ids) || !ids.length) return null;
    const actions: Action[] = [];
    for (const id of ids) {
      const action = byId.get(id);
      if (action) actions.push(action);
    }
    return actions.length ? { actions, key: ids.join('\u0000') } : null;
  };
  const own = selection('idle');
  const idleSource = own ? own.actions : [BLANK_ACTION];
  const memo = new Map<string, ResolvedState>();
  const resolve = (actions: Action[]): ResolvedState => ({
    animations: actions.map((action) => {
      const tone = tones ? tones[action.id] : undefined;
      return animationOf(action, tone);
    }),
  });
  const lazily = (actions: Action[], key: string) => (): ResolvedState => {
    let hit = memo.get(key);
    if (!hit) {
      hit = resolve(actions);
      memo.set(key, hit);
    }
    return hit;
  };
  // The key is the SELECTION, not the state name: two states that play the same
  // actions — including one that names exactly what idle names — share one
  // resolved object, which is what the renderer caches on.
  const idle = lazily(idleSource, own ? own.key : '\u0000blank');
  const out = {} as Record<StateName, ResolvedState>;
  for (const name of STATE_NAMES) {
    const hit = selection(name);
    Object.defineProperty(out, name, {
      enumerable: true,
      configurable: true,
      get: hit ? lazily(hit.actions, hit.key) : idle,
    });
  }
  return out;
}

function buildSkin(name: string, art: Artwork): ResolvedSkin | null {
  // Only a document with pixels and a playable idle can be rendered at all.
  if (!art.actions.length) return null;
  if (!Array.isArray(art.states.idle) || !art.states.idle.length) return null;
  return {
    name,
    palette: art.palette.slice(),
    states: stateAnimations(art, name),
    canvasW: FACE.canvasW,
    canvasH: FACE.canvasH,
    baseY: FACE.baseY,
  };
}

/** Resolution memo, keyed by the artwork OBJECT and then by name.  Two entries
 *  can never describe the same artwork, and an entry can never outlive the
 *  document it was built from. */
const RESOLVED = new WeakMap<Artwork, Map<string, ResolvedSkin | null>>();

function memoFor(art: Artwork): Map<string, ResolvedSkin | null> {
  let byKey = RESOLVED.get(art);
  if (!byKey) {
    byKey = new Map();
    RESOLVED.set(art, byKey);
  }
  return byKey;
}

function memoized(art: Artwork, key: string, build: () => ResolvedSkin | null): ResolvedSkin | null {
  const byKey = memoFor(art);
  const hit = byKey.get(key);
  if (hit !== undefined || byKey.has(key)) return hit!;
  const value = build();
  byKey.set(key, value);
  return value;
}

/** Resolve a whole document. */
export function resolveSkin(art: Artwork, name: string): ResolvedSkin | null {
  return memoized(art, name, () => buildSkin(name, art));
}

/** Resolve ONE library action as a whole skin, so a preview can play any action
 *  — including one no state plays yet, which is exactly the action a user is
 *  deciding about.  Every state maps to that single action, so the preview is
 *  pinned whatever state name it is handed; null when the action is gone. */
export function resolveActionSkin(
  art: Artwork,
  name: string,
  actionId: string,
  loop = false,
): ResolvedSkin | null {
  return memoized(art, 'action|' + name + '|' + actionId + (loop ? '|loop' : ''), () => {
    const action = actionById(art, actionId);
    if (!action) return null;
    const tone = ACTION_TONES[name] ? ACTION_TONES[name][actionId] : undefined;
    const animation = animationOf(action, tone);
    if (loop) animation.loop = true;
    const state: ResolvedState = { animations: [animation] };
    const states = {} as Record<StateName, ResolvedState>;
    for (const stateName of STATE_NAMES) {
      Object.defineProperty(states, stateName, {
        enumerable: true,
        configurable: true,
        get: () => state,
      });
    }
    return {
      name,
      palette: art.palette.slice(),
      states,
      canvasW: FACE.canvasW,
      canvasH: FACE.canvasH,
      baseY: FACE.baseY,
    };
  });
}

/** A skin with no pixels at all: valid, renderable, and blank.  What the dock
 *  draws before the artwork chunk has landed, and what a name we cannot resolve
 *  falls back to, so a canvas draws instead of crashing. */
const BLANKS = new Map<string, ResolvedSkin>();
const EMPTY_ARTWORK: Artwork = { palette: ['transparent'], actions: [], states: {} };

export function blankSkin(name: string): ResolvedSkin {
  let hit = BLANKS.get(name);
  if (hit) return hit;
  hit = {
    name,
    palette: ['transparent'],
    states: stateAnimations(EMPTY_ARTWORK, name),
    canvasW: FACE.canvasW,
    canvasH: FACE.canvasH,
    baseY: FACE.baseY,
  };
  BLANKS.set(name, hit);
  return hit;
}
