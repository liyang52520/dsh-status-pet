// Sprite cache — pre-renders each frame into an offscreen canvas ONCE, so the
// animation loop's per-frame cost is a single drawImage instead of one fillRect
// per pixel (up to 16,384 at 128 px).
//
// The key is the SPRITE object itself, and the palette is part of the identity
// (a frame object can legitimately outlive a palette).
//
// It used to be a plain WeakMap, on the theory that "entries vanish with the
// sprites they describe".  They do not: the sprites come from the FROZEN catalog
// (src/skin/catalog.ts), which the module holds for the life of the page, so a
// WeakMap never releases anything a page has ever drawn.  Measured over the
// shipped catalog: 428 frames × 128×128 × 4 B = 27.8 MB of offscreen canvases,
// all resident.  Filling one bitmap costs ~22 µs (perf probe), so dropping one is
// essentially free — which is exactly what a byte budget is for.
//
// So: a byte-budgeted LRU.  A hit is moved to the most-recently-used end; an
// insertion evicts least-recently-used entries until the new bitmap fits.  An
// evicted bitmap is rebuilt on demand, identical to the original (drawSprite is
// deterministic), so eviction is invisible.
//
// Everything is measured in canvas backing-store bytes (w × h × 4).  The budget,
// the bitmap factory and the counters are all injectable/observable
// (`configureBitmapCache` / `bitmapStats` / `resetBitmapCache`) so the policy can
// be tested without a DOM — see test/bitmap.test.ts.

import type { Sprite } from '../skin/model.ts';
import { drawSprite } from './raster.ts';

/** Default resident budget for pre-rendered sprites: 8 MB ≈ 128 frames of the
 *  128×128 face (64 KB each), against 27.8 MB for the whole frozen catalog.  That
 *  covers any live loop with room to spare while bounding the pathological case. */
export const BITMAP_BUDGET_BYTES = 8 * 1024 * 1024;

/** One cached bitmap: the canvas plus what it costs, and an optional teardown
 *  hint the cache runs when the entry leaves (evicted, replaced or reset). */
export interface BitmapRecord {
  canvas: HTMLCanvasElement;
  /** Backing-store cost in bytes.  A record whose cost exceeds the whole budget
   *  is still returned, but never cached. */
  bytes: number;
  /** Called when the entry is dropped.  The default factory zeroes the canvas so
   *  the host can release its backing store immediately; a rebuild is a
   *  `drawSprite` away. */
  release?: () => void;
}

/** Builds a bitmap for one sprite at one integer scale, or null when the host
 *  has no canvas to build into (callers then fall back to `drawSprite`). */
export type BitmapFactory = (sprite: Sprite, palette: string[], scale: number) => BitmapRecord | null;

interface Entry extends BitmapRecord {
  key: number;
  sprite: Sprite;
  scale: number;
  palette: string[];
}

// ── the LRU ──
//
// One Map, keyed by a number that packs (sprite identity, scale).  JS Maps keep
// insertion order, so `keys().next()` IS the least-recently-used entry: a hit
// deletes and re-inserts the key to move it to the end, and a new entry is
// appended.  That gives O(1) touch, O(1) insert and O(1) eviction with no linked
// list and no per-frame allocation.

const cache = new Map<number, Entry>();
/** Stable numeric identity per sprite object.  Weak, so a throwaway sprite (a
 *  test fixture, an off-catalog drawing) can still be collected even though its
 *  id lives on.  Bounded: nextId is a number. */
const spriteIds = new WeakMap<Sprite, number>();
/** Scale is packed into the low bits of the key.  A scale outside 1..63 is not a
 *  legal value here (AGENTS: integer ratios only, and the shipped app always
 *  draws at 1) — such a call bypasses the cache and just builds. */
const MAX_SCALE = 64;

let nextSpriteId = 0;
let cachedBytes = 0;
let budgetBytes = BITMAP_BUDGET_BYTES;
let factory: BitmapFactory = defaultFactory;

let hits = 0;
let misses = 0;
let evictions = 0;

function bitmapKey(sprite: Sprite, scale: number): number | null {
  if (!Number.isInteger(scale) || scale < 1 || scale >= MAX_SCALE) return null;
  let id = spriteIds.get(sprite);
  if (id === undefined) {
    id = ++nextSpriteId;
    spriteIds.set(sprite, id);
  }
  return id * MAX_SCALE + scale;
}

/** Drop an entry from the cache and the byte count, running its release hint.
 *  A host that throws from the hint must not break the caller's draw. */
function drop(entry: Entry): void {
  cache.delete(entry.key);
  cachedBytes -= entry.bytes;
  try {
    entry.release?.();
  } catch {
    // A release hint is a memory courtesy, never a contract.
  }
}

function evictToFit(incoming: number): boolean {
  while (cachedBytes + incoming > budgetBytes && cache.size > 0) {
    const oldest = cache.keys().next().value as number | undefined;
    if (oldest === undefined) break;
    const entry = cache.get(oldest);
    if (!entry) break;
    drop(entry);
    evictions++;
  }
  return cachedBytes + incoming <= budgetBytes;
}

function defaultFactory(sprite: Sprite, palette: string[], scale: number): BitmapRecord | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const bitmap = document.createElement('canvas');
  bitmap.width = sprite.w * scale;
  bitmap.height = sprite.h * scale;
  const ctx = bitmap.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  drawSprite(ctx, sprite, palette, scale, 0, 0);
  return {
    canvas: bitmap,
    bytes: bitmap.width * bitmap.height * 4,
    // Hand the backing store back as soon as the cache stops describing it.
    release: () => {
      bitmap.width = 0;
      bitmap.height = 0;
    },
  };
}

/** The pre-rendered bitmap for one sprite at one integer scale, or null when
 *  there is no DOM canvas — callers fall back to `drawSprite` directly. */
export function spriteBitmap(
  sprite: Sprite,
  palette: string[],
  scale: number,
): HTMLCanvasElement | null {
  const key = bitmapKey(sprite, scale);

  if (key !== null) {
    const hit = cache.get(key);
    if (hit && hit.palette === palette) {
      hits++;
      // Move to the MRU end: delete + re-insert is the whole LRU touch.
      cache.delete(key);
      cache.set(key, hit);
      return hit.canvas;
    }
    misses++;
    // A different palette for the same sprite is a REPLACEMENT, not an
    // eviction — the old bitmap is stale, not squeezed out by the budget.
    if (hit) drop(hit);
  }

  const record = factory(sprite, palette, scale);
  if (!record) return null;
  if (key === null) return record.canvas;

  // Not cached when it cannot fit in an empty cache: caching it would evict
  // everything else and immediately blow the budget anyway.
  if (!evictToFit(record.bytes)) return record.canvas;

  cache.set(key, {
    key,
    sprite,
    scale,
    palette,
    canvas: record.canvas,
    bytes: record.bytes,
    release: record.release,
  });
  cachedBytes += record.bytes;
  return record.canvas;
}

/** An accounting snapshot for tests and perf observation.  `bytes` never exceeds
 *  `budgetBytes`. */
export function bitmapStats(): {
  entries: number;
  bytes: number;
  budgetBytes: number;
  hits: number;
  misses: number;
  evictions: number;
} {
  return { entries: cache.size, bytes: cachedBytes, budgetBytes, hits, misses, evictions };
}

/** Replace the budget and/or the bitmap factory.  `null` restores the shipped
 *  defaults (8 MB, the canvas factory).  Shrinking the budget evicts immediately,
 *  so the invariant holds at every observable moment. */
export function configureBitmapCache(
  config: { budgetBytes?: number; factory?: BitmapFactory } | null,
): void {
  const nextBudget = config && typeof config.budgetBytes === 'number' && config.budgetBytes >= 0
    ? config.budgetBytes
    : BITMAP_BUDGET_BYTES;
  const nextFactory = config && config.factory ? config.factory : defaultFactory;
  // Entries built by a different factory are not what the new one would return;
  // drop them rather than serving a bitmap from a cache the caller replaced.
  if (nextFactory !== factory) {
    for (const entry of [...cache.values()]) drop(entry);
    cache.clear();
    cachedBytes = 0;
  }
  budgetBytes = nextBudget;
  factory = nextFactory;
  evictToFit(0);
}

/** Drop every cached bitmap (running their release hints) and zero the counters.
 *  The budget and factory are kept — configure first, reset after, as tests do. */
export function resetBitmapCache(): void {
  for (const entry of [...cache.values()]) drop(entry);
  cache.clear();
  cachedBytes = 0;
  hits = 0;
  misses = 0;
  evictions = 0;
}
