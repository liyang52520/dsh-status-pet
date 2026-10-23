// The sprite cache's POLICY — the byte-budgeted LRU in platform/bitmap.ts.
//
// This file deliberately does NOT fake a canvas.  The cache takes an injectable
// bitmap factory, so the budget, the LRU order, the hit/miss accounting and the
// release hooks are all tested as plain data in/out — the DOM only ever appears
// as "there is none", which is exactly the degrading path node can exercise.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BITMAP_BUDGET_BYTES,
  bitmapStats,
  configureBitmapCache,
  resetBitmapCache,
  spriteBitmap,
} from '../src/platform/bitmap.ts';
import type { BitmapFactory, BitmapRecord } from '../src/platform/bitmap.ts';
import type { Sprite } from '../src/skin/model.ts';

// ── fixtures ──

/** A sprite is only ever used as an IDENTITY by the cache (the factory gets it
 *  and the key is the object), so a stub with the sprite's shape is the real
 *  thing as far as this module is concerned. */
function sprite(tag: string): Sprite {
  return { w: 4, h: 4, px: new Uint8Array(16), dx: 0, dy: 0, tag } as unknown as Sprite;
}

interface FakeCanvas {
  width: number;
  height: number;
  /** Deterministic per SPRITE, so a rebuilt bitmap can be compared byte for
   *  byte with the one eviction dropped. */
  data: number[];
}

interface Harness {
  factory: BitmapFactory;
  builds: (s: Sprite) => number;
  released: Sprite[];
  totalBuilds: () => number;
}

function harness(bytesPer = 100): Harness {
  const counts = new Map<Sprite, number>();
  const released: Sprite[] = [];
  let total = 0;
  const factory: BitmapFactory = (s: Sprite): BitmapRecord => {
    const n = (counts.get(s) ?? 0) + 1;
    counts.set(s, n);
    total++;
    const canvas: FakeCanvas = { width: s.w, height: s.h, data: [s.w, s.h, 0xabc] };
    return {
      canvas: canvas as unknown as HTMLCanvasElement,
      bytes: bytesPer,
      release: () => released.push(s),
    };
  };
  return {
    factory,
    builds: (s) => counts.get(s) ?? 0,
    released,
    totalBuilds: () => total,
  };
}

/** Every test starts from a clean, explicitly configured cache. */
function configure(h: Harness, budgetBytes: number): void {
  configureBitmapCache({ budgetBytes, factory: h.factory });
  resetBitmapCache();
}

const PAL = ['transparent', '#ffffff'];

// ── the budget ──

test('the shipped default is a finite budget, not an unbounded cache', () => {
  configureBitmapCache(null);
  resetBitmapCache();
  assert.equal(BITMAP_BUDGET_BYTES, 8 * 1024 * 1024);
  assert.equal(bitmapStats().budgetBytes, BITMAP_BUDGET_BYTES);
  assert.deepEqual(bitmapStats(), {
    entries: 0, bytes: 0, budgetBytes: BITMAP_BUDGET_BYTES, hits: 0, misses: 0, evictions: 0,
  });
});

test('the byte budget is never exceeded, and cold sprites evict the old ones', () => {
  const h = harness(100);
  configure(h, 300);

  const sprites = Array.from({ length: 10 }, (_, i) => sprite('s' + i));
  for (const s of sprites) spriteBitmap(s, PAL, 1);

  const stats = bitmapStats();
  assert.equal(stats.bytes, 300, 'exactly three 100-byte bitmaps fit');
  assert.equal(stats.entries, 3);
  assert.equal(stats.evictions, 7);
  assert.ok(stats.bytes <= stats.budgetBytes);
  assert.equal(h.totalBuilds(), 10, 'every cold request had to build');
});

test('a bitmap bigger than the whole budget is served but never cached', () => {
  const h = harness(500);
  configure(h, 100);

  const canvas = spriteBitmap(sprite('big'), PAL, 1);
  assert.notEqual(canvas, null, 'the caller still gets its bitmap');
  const stats = bitmapStats();
  assert.equal(stats.entries, 0);
  assert.equal(stats.bytes, 0);
  assert.ok(stats.bytes <= stats.budgetBytes);
});

// ── the LRU order ──

test('a hit moves a sprite to the MRU end: the least recently used is evicted first', () => {
  const h = harness(100);
  configure(h, 300);

  const a = sprite('a');
  const b = sprite('b');
  const c = sprite('c');
  const d = sprite('d');
  spriteBitmap(a, PAL, 1);
  spriteBitmap(b, PAL, 1);
  spriteBitmap(c, PAL, 1);

  // Touch `a` — without the LRU move, `a` would be the one evicted next.
  spriteBitmap(a, PAL, 1);
  spriteBitmap(d, PAL, 1);

  assert.equal(h.builds(a), 1, 'the touched sprite stayed resident');
  assert.equal(h.builds(b), 1, 'still resident until something asks for it');
  spriteBitmap(b, PAL, 1);
  assert.equal(h.builds(b), 2, 'the untouched, oldest sprite is the one that was evicted');
  assert.equal(bitmapStats().entries, 3);
  assert.ok(bitmapStats().bytes <= 300);
});

// ── hits and misses ──

test('a hit is served from the cache, not rebuilt', () => {
  const h = harness(100);
  configure(h, 1000);
  const s = sprite('s');

  const first = spriteBitmap(s, PAL, 1);
  const second = spriteBitmap(s, PAL, 1);
  assert.equal(first, second, 'the same canvas comes back');
  assert.equal(h.builds(s), 1);
  assert.deepEqual(bitmapStats(), {
    entries: 1, bytes: 100, budgetBytes: 1000, hits: 1, misses: 1, evictions: 0,
  });
});

test('the palette is part of the identity: a new palette replaces the bitmap', () => {
  const h = harness(100);
  configure(h, 1000);
  const s = sprite('s');
  const other = ['transparent', '#000000'];

  spriteBitmap(s, PAL, 1);
  spriteBitmap(s, other, 1);
  spriteBitmap(s, other, 1);

  assert.equal(h.builds(s), 2);
  const stats = bitmapStats();
  assert.equal(stats.entries, 1, 'a replacement is not a second entry');
  assert.equal(stats.bytes, 100);
  assert.equal(stats.hits, 1, 'only the second `other` call was a hit');
  assert.equal(stats.evictions, 0, 'a stale palette is not a budget eviction');
});

test('the scale is part of the identity', () => {
  const h = harness(100);
  configure(h, 1000);
  const s = sprite('s');
  spriteBitmap(s, PAL, 1);
  spriteBitmap(s, PAL, 2);
  assert.equal(h.builds(s), 2);
  assert.equal(bitmapStats().entries, 2);
});

// ── eviction is invisible ──

test('an evicted bitmap is rebuilt on demand with identical content', () => {
  const h = harness(100);
  configure(h, 100); // room for exactly one

  const a = sprite('a');
  const first = spriteBitmap(a, PAL, 1) as unknown as FakeCanvas;
  const firstData = [...first.data];

  spriteBitmap(sprite('b'), PAL, 1); // pushes `a` out
  assert.equal(bitmapStats().evictions, 1);
  assert.deepEqual(h.released, [a], 'the evicted bitmap got its release hint');

  const rebuilt = spriteBitmap(a, PAL, 1) as unknown as FakeCanvas;
  assert.equal(h.builds(a), 2, 'rebuilt, not served stale');
  assert.deepEqual(rebuilt.data, firstData, 'same pixels as the dropped bitmap');
  assert.ok(bitmapStats().bytes <= bitmapStats().budgetBytes);
});

test('reset drops every entry, releases them, and zeroes the counters', () => {
  const h = harness(100);
  configure(h, 1000);
  const a = sprite('a');
  const b = sprite('b');
  spriteBitmap(a, PAL, 1);
  spriteBitmap(b, PAL, 1);
  // A hit, which also moves `a` to the MRU end — reset must still release both,
  // whatever order they sit in.
  spriteBitmap(a, PAL, 1);

  resetBitmapCache();

  assert.deepEqual(bitmapStats(), {
    entries: 0, bytes: 0, budgetBytes: 1000, hits: 0, misses: 0, evictions: 0,
  });
  const releasedTags = (h.released as unknown as { tag: string }[]).map((s) => s.tag).sort();
  assert.deepEqual(releasedTags, ['a', 'b'], 'both bitmaps were released');
  spriteBitmap(a, PAL, 1);
  assert.equal(h.builds(a), 2, 'the first call after a reset is a miss');
});

test('shrinking the budget evicts down to it immediately', () => {
  const h = harness(100);
  configure(h, 1000);
  for (const tag of ['a', 'b', 'c', 'd', 'e']) spriteBitmap(sprite(tag), PAL, 1);
  assert.equal(bitmapStats().entries, 5);

  configureBitmapCache({ budgetBytes: 200, factory: h.factory });
  const stats = bitmapStats();
  assert.equal(stats.entries, 2);
  assert.equal(stats.bytes, 200);
  assert.ok(stats.bytes <= stats.budgetBytes);
});

test('replacing the factory drops the bitmaps the old one built', () => {
  const first = harness(100);
  const second = harness(100);
  configure(first, 1000);
  const s = sprite('s');
  spriteBitmap(s, PAL, 1);

  // Same budget, different factory: the cached canvas is not the new factory's.
  configureBitmapCache({ budgetBytes: 1000, factory: second.factory });
  assert.equal(bitmapStats().entries, 0, 'the old entries were dropped with the old factory');
  spriteBitmap(s, PAL, 1);
  assert.equal(second.builds(s), 1, 'the new factory built it');
  assert.equal(first.builds(s), 1, 'the old one built it exactly once');
});

test('a release hint that throws never breaks a draw', () => {
  const sprites: Sprite[] = [];
  const factory: BitmapFactory = (s) => ({
    canvas: { width: s.w, height: s.h } as unknown as HTMLCanvasElement,
    bytes: 100,
    release: () => { throw new Error('host refused the hint'); },
  });
  configureBitmapCache({ budgetBytes: 100, factory });
  resetBitmapCache();
  sprites.push(sprite('a'), sprite('b'));
  spriteBitmap(sprites[0], PAL, 1);
  assert.doesNotThrow(() => spriteBitmap(sprites[1], PAL, 1));
  assert.equal(bitmapStats().entries, 1);
});

// ── the degrading paths ──

test('an uncacheable scale is built every time and never pollutes the cache', () => {
  const h = harness(100);
  configure(h, 1000);
  const s = sprite('s');

  spriteBitmap(s, PAL, 0.5);
  spriteBitmap(s, PAL, 0.5);
  spriteBitmap(s, PAL, 64);

  assert.equal(h.builds(s), 3, 'no caching for a non-integer / out-of-range scale');
  assert.deepEqual(bitmapStats(), {
    entries: 0, bytes: 0, budgetBytes: 1000, hits: 0, misses: 0, evictions: 0,
  });
});

test('without a document the cache degrades to null, with no canvas faked', () => {
  configureBitmapCache(null);
  resetBitmapCache();
  assert.equal(typeof document, 'undefined', 'node must not have a document for this test to mean anything');
  assert.equal(spriteBitmap(sprite('s'), PAL, 1), null);
  const stats = bitmapStats();
  assert.equal(stats.entries, 0);
  assert.equal(stats.misses, 1, 'a lookup that could not be served is a miss');
});
