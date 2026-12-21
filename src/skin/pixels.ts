// The pixel format: strings in, flat palette indices out.
//
// A row is a string of TWO-character pixels: `..` is transparent, and any other
// pair is a hex index into the artwork palette (1–255).  Two characters instead
// of one is what buys a real colour per pixel — a one-character row caps a whole
// artwork at 15 inks.
//
// This module owns the whole codec (encode, read, parse, memoize, serialize) and
// knows nothing about skins or states.  `validate.ts` reuses the same nibble
// table so a pixel is decoded in exactly one way, and `resolve.ts` reuses
// `blankRows` so "a blank canvas" has exactly one definition.
//
// Built-in actions are PACKED in `catalog.ts` as a frame sequence: frame 0 is
// absolute run-length pairs (base64), each later frame is a per-row span delta
// against the previous one (base64).  `packedFrames` returns ordinary `Frame`
// objects whose drawings lazily materialize the canonical two-character `rows`
// and whose `spriteFor` fast path decodes the sequence straight into a
// `Uint8Array`; 60-frame native-speed actions stay ~37 MB instead of ~70 MB.

import type { Drawing, Frame, PixelSource, Prop, Sprite } from './model.ts';
import { FACE } from './geometry.ts';

/** How many characters one pixel takes in a row. */
export const PIXEL_CHARS = 2;
/** The one token that means "no pixel here". */
export const TRANSPARENT = '..';

/** Encode a palette index as one pixel (1–255; index 0 is transparency). */
export function hexPixel(index: number): string {
  return index.toString(16).padStart(PIXEL_CHARS, '0');
}

/** One pixel of a row, by column. */
export function pixelAt(row: string, x: number): string {
  return row.slice(x * PIXEL_CHARS, (x + 1) * PIXEL_CHARS);
}

/** How many pixels a row holds. */
export function rowPixels(row: string): number {
  return row ? row.length / PIXEL_CHARS : 0;
}

/** Hex digit → value, or −1 for anything a pixel may not hold.  '0'-'9' and
 *  'a'-'f' only — the format has no uppercase digits, so the charset check and
 *  the colour check are the same lookup. */
export const NIBBLE = new Int8Array(128).fill(-1);
for (let i = 0; i < 10; i++) NIBBLE[48 + i] = i;       // '0'-'9'
for (let i = 0; i < 6; i++) NIBBLE[97 + i] = 10 + i;   // 'a'-'f'

/** One empty face of `size × size` pixels.  The one definition of "nothing
 *  here" — used by `resolve.ts` for the blank skin, and by validation. */
export function blankRows(size: number): string[] {
  return Array.from({ length: size }, () => TRANSPARENT.repeat(size));
}

/** Parse pixel rows into a flat Uint8Array of palette indices.
 *
 *  The hot path of the whole wardrobe: one 128px face is 16,384 pixels and a
 *  skin carries ~2100 frames, so this reads a pixel's two characters straight out
 *  of the string through the nibble table — no per-pixel `slice`, no `parseInt`
 *  — and allocates nothing per pixel. */
export function parseRows(rows: string[]): { w: number; h: number; px: Uint8Array } {
  const h = rows.length;
  const w = rowPixels(rows[0]);
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    const base = y * w;
    // Anything that is not a legal hex pair stays 0 (transparent), which is
    // what the row format means by '..'.
    for (let x = 0, at = 0; x < w; x++, at += PIXEL_CHARS) {
      const a = row.charCodeAt(at);
      const b = row.charCodeAt(at + 1);
      const hi = a < 128 ? NIBBLE[a] : -1;
      const lo = b < 128 ? NIBBLE[b] : -1;
      if (hi < 0 || lo < 0) continue;
      px[base + x] = (hi << 4) | lo;
    }
  }
  return { w, h, px };
}

// ── packed built-in frames ──
//
// One frame is encoded row by row as pairs of bytes: `(run length 1..size,
// palette index 0..255)`, then base64'd.  The face is 128 px, so a run fits in
// a byte and a palette index fits in a byte; decoding is a single fill per run.
//
// The packed source is held in a WeakMap keyed by the `Drawing` object, while
// `rows` stays a normal enumerable getter so validation, spreads and any
// consumer that expects `string[]` keep working.  Decoding is deliberately not
// memoized on the getter: `spriteFor` uses the packed fast path and caches the
// parsed `Sprite`, so the row strings only exist while a validator walks them.

interface PackedEntry {
  encoded: readonly string[];
  cursor: { index: number; px: Uint8Array };
  index: number;
}

const PACKED = new WeakMap<object, PackedEntry>();

const B64 = new Int16Array(128).fill(-1);
{
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < alphabet.length; i++) B64[alphabet.charCodeAt(i)] = i;
}

function decodeBase64(text: string): Uint8Array {
  const out = new Uint8Array(Math.ceil((text.length * 3) / 4));
  let at = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 61) break; // '='
    const value = code < 128 ? B64[code] : -1;
    if (value < 0) continue;
    acc = (acc << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (acc >> bits) & 255;
      acc &= (1 << bits) - 1;
    }
  }
  return out.subarray(0, at);
}

/** Frame 0: absolute run-length pairs over a `size`-pixel square. */
function decodeBaseFrame(encoded: string, px: Uint8Array): void {
  const size = FACE.size;
  const bytes = decodeBase64(encoded);
  let p = 0;
  for (let y = 0; y < size; y++) {
    const base = y * size;
    let x = 0;
    while (x < size) {
      const run = bytes[p++];
      const value = bytes[p++];
      if (!(run > 0) || x + run > size || value === undefined) throw new Error('packed frame is corrupt');
      px.fill(value, base + x, base + x + run);
      x += run;
    }
  }
}

/** Later frames: per row, a span count then `(startX, len, values…)` spans. */
function applyDeltaFrame(encoded: string, px: Uint8Array): void {
  const size = FACE.size;
  const bytes = decodeBase64(encoded);
  let p = 0;
  for (let y = 0; y < size; y++) {
    const base = y * size;
    const spans = bytes[p++];
    if (spans === undefined) throw new Error('packed frame is corrupt');
    for (let s = 0; s < spans; s++) {
      const start = bytes[p++];
      const len = bytes[p++];
      if (start === undefined || len === undefined || len < 1 || start + len > size) {
        throw new Error('packed frame is corrupt');
      }
      for (let j = 0; j < len; j++) {
        const value = bytes[p++];
        if (value === undefined) throw new Error('packed frame is corrupt');
        px[base + start + j] = value;
      }
    }
  }
}

/** Decode `entry`'s frame, walking the shared per-action cursor so sequential
 *  reads (validation, resolution, playback) touch each delta exactly once. */
function decodeFrame(entry: PackedEntry): Uint8Array {
  const { encoded, cursor, index: target } = entry;
  if (cursor.px.length && cursor.index === target) return cursor.px;
  const size = FACE.size;
  if (!cursor.px.length || target < cursor.index) {
    cursor.px = new Uint8Array(size * size);
    if (!encoded.length) {
      cursor.index = 0;
      return cursor.px;
    }
    decodeBaseFrame(encoded[0], cursor.px);
    cursor.index = 0;
  }
  for (let k = cursor.index + 1; k <= target; k++) {
    const step = encoded[k];
    if (step === undefined) throw new Error('packed frame is missing');
    applyDeltaFrame(step, cursor.px);
    cursor.index = k;
  }
  return cursor.px;
}

const HEX_PIXEL: string[] = Array.from({ length: 256 }, (_, i) => (i === 0 ? TRANSPARENT : hexPixel(i)));

function rowsFromIndices(px: Uint8Array): string[] {
  const size = FACE.size;
  const rows = new Array<string>(size);
  for (let y = 0; y < size; y++) {
    const base = y * size;
    let row = '';
    let x = 0;
    while (x < size) {
      const value = px[base + x];
      let run = 1;
      while (x + run < size && px[base + x + run] === value) run++;
      row += HEX_PIXEL[value].repeat(run);
      x += run;
    }
    rows[y] = row;
  }
  return rows;
}

/** Build the `Frame` list for one packed action.  Every drawing is an ordinary
 *  `Drawing` whose `rows` materializes on read; `spriteFor` takes the fast path. */
export function packedFrames(encoded: readonly string[]): Frame[] {
  const cursor = { index: -1, px: new Uint8Array(0) };
  const frames = new Array<Frame>(encoded.length);
  for (let index = 0; index < encoded.length; index++) {
    const entry: PackedEntry = { encoded, cursor, index };
    const drawing = {} as Drawing;
    Object.defineProperty(drawing, 'rows', {
      enumerable: true,
      configurable: true,
      get() {
        return rowsFromIndices(decodeFrame(entry));
      },
    });
    PACKED.set(drawing, entry);
    frames[index] = { art: drawing };
  }
  return frames;
}

function parseProp(prop: Prop): NonNullable<Sprite['prop']> {
  const p = parseRows(prop.rows);
  return { w: p.w, h: p.h, px: p.px, x: prop.x, y: prop.y };
}

/** Parse one face into a flat sprite. */
export function parseSprite(source: PixelSource): Sprite {
  const packed = PACKED.get(source as object);
  const parsed = packed === undefined
    ? parseRows(source.rows)
    : { w: FACE.size, h: FACE.size, px: decodeFrame(packed).slice() };
  const sprite: Sprite = { ...parsed, dx: source.dx || 0, dy: source.dy || 0 };
  if (source.prop) sprite.prop = parseProp(source.prop);
  return sprite;
}

/** `parseSprite`, memoized by the SOURCE object.
 *
 *  A frame is immutable and shared by reference, so the same object always
 *  parses to the same sprite — and keeping that identity is worth more than the
 *  parse: the renderer's bitmap cache is keyed by the sprite, so an untouched
 *  frame keeps its pre-rendered bitmap across a skin switch and a re-resolve. */
const SPRITES = new WeakMap<object, Sprite>();

export function spriteFor(source: PixelSource): Sprite {
  const hit = SPRITES.get(source as object);
  if (hit) return hit;
  const sprite = parseSprite(source);
  SPRITES.set(source as object, sprite);
  return sprite;
}

/** Serialize a sprite back into rows (the inverse of `parseSprite`). */
export function spriteToRows(sprite: Sprite): string[] {
  const rows: string[] = [];
  for (let y = 0; y < sprite.h; y++) {
    let row = '';
    for (let x = 0; x < sprite.w; x++) {
      const index = sprite.px[y * sprite.w + x];
      row += index === 0 ? TRANSPARENT : hexPixel(index);
    }
    rows.push(row);
  }
  return rows;
}
