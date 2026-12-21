#!/usr/bin/env node
// Re-extract src/skin/catalog.ts from the source preview GIFs.
//
// Usage:
//   node --experimental-strip-types tools/reextract-artwork.mjs <previewDir> [fps=6]
//
// <previewDir> is the directory holding `<origin>.gif` files (the action `origin`
// in catalog.ts names the source GIF). The script:
//   · decodes each GIF frame with a dependency-free pure-Node decoder and sums
//     the GIF's own frame delays (the source loops are 10.0 s; one is 4.91 s);
//   · samples at `fps` (default 6, half the GIFs' native 12 fps): frame count =
//     round(duration × fps), `frameMs` = round(duration / count), so playback
//     lasts exactly as long as the source GIF;
//   · crops the 128×128 face at BODY_BOX (46,4,174,132) and keys out the green
//     screen (g - r > 40 && g - b > 40), exactly like the original extraction;
//   · maps pixels to the existing frozen 255-colour palette (nearest RGB);
//   · preserves the hand-rebaked game actions (`yuandi-zuozhuan-benpao` 8-frame run
//     cycle, `yuandi-shuai-dao-pa-di` fall-and-lie death animation) and the
//     palette / ids / names / state table verbatim;
//   · packs each action as a base64 sequence understood by `skin/pixels.ts`
//     (`packedFrames`): absolute RLE for frame 0, per-row spans for later frames,
//     so 60-frame actions cost ~37 MB instead of ~70 MB as independent RLE.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CATALOG_PATH = path.join(ROOT, 'src', 'skin', 'catalog.ts');
const previewDir = process.argv[2] || process.env.PET_PREVIEW_DIR;
const FPS = Number(process.argv[3] || 6);
if (!previewDir) {
  console.error('usage: node --experimental-strip-types tools/reextract-artwork.mjs <previewDir> [fps]');
  process.exit(2);
}
if (!Number.isFinite(FPS) || FPS <= 0 || FPS > 12) {
  console.error('fps must be in (0, 12]');
  process.exit(2);
}

const GRID = 128;
const MAX_FRAMES = 60;
const BODY_BOX = [46, 4, 46 + GRID, 4 + GRID];
const BG_TOL = 40;
const SPECIAL = new Set(['yuandi-zuozhuan-benpao', 'yuandi-shuai-dao-pa-di']);

// ── GIF decoder (LZW + disposal compositing), no dependencies ──

function readSubBlocks(buf, p) {
  const chunks = [];
  while (true) {
    const len = buf[p++];
    if (!len) break;
    chunks.push(buf.subarray(p, p + len));
    p += len;
  }
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return { data: out, next: p };
}

function lzwDecode(minCodeSize, data, pixelCount) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const out = new Uint8Array(pixelCount);
  let outPos = 0;
  let codeSize = minCodeSize + 1;
  let next = eoi + 1;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i++) { prefix[i] = -1; suffix[i] = i; }
  let bitPos = 0;
  const readCode = () => {
    if (bitPos + codeSize > data.length * 8) return eoi;
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      const bit = (data[(bitPos + i) >> 3] >> ((bitPos + i) & 7)) & 1;
      code |= bit << i;
    }
    bitPos += codeSize;
    return code;
  };
  let prev = -1;
  let firstChar = 0;
  while (outPos < pixelCount) {
    const code = readCode();
    if (code === clear) {
      codeSize = minCodeSize + 1;
      next = eoi + 1;
      prev = -1;
      continue;
    }
    if (code === eoi) break;
    let cur = code;
    let sp = 0;
    if (code >= next) {
      if (prev < 0) break;
      stack[sp++] = firstChar;
      cur = prev;
    }
    while (cur >= 0) {
      stack[sp++] = suffix[cur];
      cur = prefix[cur];
    }
    firstChar = stack[sp - 1];
    while (sp > 0 && outPos < pixelCount) out[outPos++] = stack[--sp];
    if (prev >= 0 && next < 4096) {
      prefix[next] = prev;
      suffix[next] = firstChar;
      next++;
      if (next === (1 << codeSize) && codeSize < 12) codeSize++;
    }
    prev = code;
  }
  return out;
}

function decodeGif(file) {
  const buf = fs.readFileSync(file);
  const sig = buf.toString('ascii', 0, 6);
  if (sig !== 'GIF89a' && sig !== 'GIF87a') throw new Error('not a GIF: ' + file);
  let p = 6;
  const width = buf.readUInt16LE(p);
  const height = buf.readUInt16LE(p + 2);
  const packed = buf[p + 4];
  p += 7;
  let gct = null;
  if (packed & 0x80) {
    const n = 1 << ((packed & 7) + 1);
    gct = buf.subarray(p, p + n * 3);
    p += n * 3;
  }
  const frames = [];
  let gce = { delay: 0, disposal: 0, transparent: -1 };
  while (p < buf.length) {
    const b = buf[p++];
    if (b === 0x21) {
      const label = buf[p++];
      if (label === 0xf9) {
        const size = buf[p++];
        const flags = buf[p];
        gce = {
          disposal: (flags >> 2) & 7,
          transparent: flags & 1 ? buf[p + 3] : -1,
          delay: buf.readUInt16LE(p + 1),
        };
        p += size + 1;
      } else {
        p = readSubBlocks(buf, p).next;
      }
    } else if (b === 0x2c) {
      const left = buf.readUInt16LE(p);
      const top = buf.readUInt16LE(p + 2);
      const fw = buf.readUInt16LE(p + 4);
      const fh = buf.readUInt16LE(p + 6);
      const lpacked = buf[p + 8];
      p += 9;
      let ct = gct;
      if (lpacked & 0x80) {
        const n = 1 << ((lpacked & 7) + 1);
        ct = buf.subarray(p, p + n * 3);
        p += n * 3;
      }
      const interlaced = !!(lpacked & 0x40);
      const minCodeSize = buf[p++];
      const sub = readSubBlocks(buf, p);
      p = sub.next;
      const indices = lzwDecode(minCodeSize, sub.data, fw * fh);
      const rows = new Array(fh);
      if (interlaced) {
        const order = [0, 4, 2, 1];
        const steps = [8, 8, 4, 2];
        let row = 0;
        for (let pass = 0; pass < 4; pass++) {
          for (let y = order[pass]; y < fh; y += steps[pass]) rows[y] = row++;
        }
      } else {
        for (let y = 0; y < fh; y++) rows[y] = y;
      }
      frames.push({
        left, top, fw, fh, ct, indices, rows,
        disposal: gce.disposal, transparent: gce.transparent, delay: gce.delay,
      });
      gce = { delay: 0, disposal: 0, transparent: -1 };
    } else if (b === 0x3b) {
      break;
    } else {
      throw new Error('unknown GIF block 0x' + b.toString(16) + ' at ' + p);
    }
  }
  // Composite frames into RGBA (disposal 2 clears the frame rect to transparent;
  // disposal 3 restores the previous canvas).
  const canvas = new Uint8Array(width * height * 4);
  const out = [];
  for (const f of frames) {
    const prev = f.disposal === 3 ? canvas.slice() : null;
    for (let y = 0; y < f.fh; y++) {
      const srcRow = f.rows[y];
      const dy = f.top + y;
      if (dy < 0 || dy >= height) continue;
      for (let x = 0; x < f.fw; x++) {
        const dx = f.left + x;
        if (dx < 0 || dx >= width) continue;
        const idx = f.indices[srcRow * f.fw + x];
        if (idx === f.transparent) continue;
        const o = (dy * width + dx) * 4;
        canvas[o] = f.ct[idx * 3];
        canvas[o + 1] = f.ct[idx * 3 + 1];
        canvas[o + 2] = f.ct[idx * 3 + 2];
        canvas[o + 3] = 255;
      }
    }
    out.push({ rgba: canvas.slice(), delay: f.delay, disposal: f.disposal });
    if (f.disposal === 2) {
      for (let y = 0; y < f.fh; y++) {
        const dy = f.top + y;
        if (dy < 0 || dy >= height) continue;
        for (let x = 0; x < f.fw; x++) {
          const dx = f.left + x;
          if (dx < 0 || dx >= width) continue;
          canvas.fill(0, (dy * width + dx) * 4, (dy * width + dx) * 4 + 4);
        }
      }
    } else if (f.disposal === 3 && prev) {
      canvas.set(prev);
    }
  }
  return { width, height, frames: out };
}

// ── extraction ──

const current = (await import(pathToFileURL(CATALOG_PATH).href)).CATALOG['whale-chan'];
const palette = current.palette.slice(1).map((h) => [
  parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16),
]);
const exact = new Map();
palette.forEach((p, i) => exact.set((p[0] << 16) | (p[1] << 8) | p[2], i + 1));
const nearCache = new Map();
function nearest(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  const hit = exact.get(key);
  if (hit) return hit;
  const cached = nearCache.get(key);
  if (cached) return cached;
  let best = 1;
  let bestD = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i];
    const d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2;
    if (d < bestD) { bestD = d; best = i + 1; }
  }
  nearCache.set(key, best);
  return best;
}

function frameIndices(gif, fi) {
  const { width, height } = gif;
  const rgba = gif.frames[fi].rgba;
  const out = new Uint8Array(GRID * GRID);
  for (let y = 0; y < GRID; y++) {
    const sy = BODY_BOX[1] + y;
    if (sy >= height) break;
    for (let x = 0; x < GRID; x++) {
      const sx = BODY_BOX[0] + x;
      if (sx >= width) break;
      const si = (sy * width + sx) * 4;
      if (rgba[si + 3] <= 127) continue;
      const r = rgba[si], g = rgba[si + 1], b = rgba[si + 2];
      if (g - r > BG_TOL && g - b > BG_TOL) continue;
      out[y * GRID + x] = nearest(r, g, b);
    }
  }
  return out;
}

function parseRows(rows) {
  const out = new Uint8Array(GRID * GRID);
  for (let y = 0; y < GRID; y++) {
    const row = rows[y];
    for (let x = 0; x < GRID; x++) {
      const a = row[2 * x], b = row[2 * x + 1];
      if (a === '.' && b === '.') continue;
      out[y * GRID + x] = parseInt(a + b, 16);
    }
  }
  return out;
}

function encodeAbsolute(px) {
  const bytes = [];
  for (let y = 0; y < GRID; y++) {
    let x = 0;
    while (x < GRID) {
      const v = px[y * GRID + x];
      let run = 1;
      while (x + run < GRID && px[y * GRID + x + run] === v) run++;
      bytes.push(run, v);
      x += run;
    }
  }
  return Buffer.from(bytes).toString('base64');
}

function encodeDelta(prev, cur) {
  const bytes = [];
  for (let y = 0; y < GRID; y++) {
    const base = y * GRID;
    const spans = [];
    let x = 0;
    while (x < GRID) {
      while (x < GRID && cur[base + x] === prev[base + x]) x++;
      if (x >= GRID) break;
      const start = x;
      while (x < GRID && cur[base + x] !== prev[base + x]) x++;
      spans.push(start, x - start);
      for (let i = start; i < x; i++) spans.push(cur[base + i]);
    }
    let spanCount = 0;
    for (let i = 0; i < spans.length; ) {
      spanCount++;
      i += 2 + spans[i + 1];
    }
    bytes.push(spanCount);
    for (const v of spans) bytes.push(v);
  }
  return Buffer.from(bytes).toString('base64');
}

function encodeSequence(pxFrames) {
  const out = [encodeAbsolute(pxFrames[0])];
  for (let i = 1; i < pxFrames.length; i++) out.push(encodeDelta(pxFrames[i - 1], pxFrames[i]));
  return out;
}

const actions = [];
let totalB64 = 0;
let totalFrames = 0;
for (const action of current.actions) {
  let frames;
  let frameMs = action.frameMs;
  if (SPECIAL.has(action.id)) {
    frames = encodeSequence(action.frames.map((f) => parseRows(f.art.rows)));
  } else {
    const gifPath = path.join(previewDir, action.origin + '.gif');
    if (!fs.existsSync(gifPath)) throw new Error('missing source GIF: ' + gifPath);
    const gif = decodeGif(gifPath);
    const n = gif.frames.length;
    const durationMs = gif.frames.reduce((sum, f) => sum + f.delay, 0) * 10;
    const count = Math.max(1, Math.min(MAX_FRAMES, Math.round((durationMs * FPS) / 1000)));
    const picks = Array.from({ length: count }, (_, i) => Math.round((i * n) / count) % n);
    if (new Set(picks).size !== picks.length) throw new Error(action.id + ': duplicate sampled frames');
    frames = encodeSequence(picks.map((fi) => frameIndices(gif, fi)));
    frameMs = Math.max(16, Math.round(durationMs / count));
  }
  totalB64 += frames.reduce((sum, f) => sum + f.length, 0);
  totalFrames += frames.length;
  actions.push({ id: action.id, name: action.name, origin: action.origin, frameMs, frames });
}

// ── emit catalog.ts ──

const lines = [];
lines.push('// Built-in artwork catalog — extracted from the source preview GIFs');
lines.push('// (`assets/preview/*.gif`) at their native duration × ' + FPS + ' fps (60 frames per');
lines.push('// 10 s action), plus the hand-rebaked 8-frame run cycle used by the game.');
lines.push('// The source GIFs are raw material; THIS FILE is the frozen source of truth.');
lines.push('//');
lines.push('// Each action is packed as a frame sequence (see skin/pixels.ts): frame 0 is');
lines.push('// absolute base64 RLE, later frames are base64 per-row deltas against the');
lines.push('// previous frame.  `packedFrames` returns normal frames whose `rows` getter');
lines.push('// materializes canonical two-character pixels, while `spriteFor` decodes the');
lines.push('// packed stream directly into a sprite.');
lines.push('//');
lines.push('// Regenerate with:');
lines.push('//   node --experimental-strip-types tools/reextract-artwork.mjs <previewDir> ' + FPS);
lines.push('//');
lines.push('// See skin/model.ts for the shape, skin/validate.ts for the invariant check.');
lines.push('');
lines.push("import type { Artwork } from './model.ts';");
lines.push("import { packedFrames } from './pixels.ts';");
lines.push('');
lines.push('export const CATALOG: Record<string, Artwork> = {');
lines.push('  "whale-chan": {');
lines.push('    "palette": ' + JSON.stringify(current.palette) + ',');
lines.push('    "actions": [');
for (let ai = 0; ai < actions.length; ai++) {
  const a = actions[ai];
  lines.push('      {');
  lines.push('        "id": ' + JSON.stringify(a.id) + ',');
  lines.push('        "name": ' + JSON.stringify(a.name) + ',');
  lines.push('        "origin": ' + JSON.stringify(a.origin) + ',');
  lines.push('        "frameMs": ' + a.frameMs + ',');
  lines.push('        "frames": packedFrames([');
  for (let fi = 0; fi < a.frames.length; fi++) {
    lines.push('          "' + a.frames[fi] + '"' + (fi < a.frames.length - 1 ? ',' : ''));
  }
  lines.push('        ])');
  lines.push('      }' + (ai < actions.length - 1 ? ',' : ''));
}
lines.push('    ],');
lines.push('    "states": ' + JSON.stringify(current.states));
lines.push('  }');
lines.push('};');
lines.push('');
fs.writeFileSync(CATALOG_PATH, lines.join('\n'));
console.log(
  'wrote ' + path.relative(ROOT, CATALOG_PATH) + ': ' + actions.length + ' actions, ' +
  totalFrames + ' frames, ' + (totalB64 / 1048576).toFixed(2) + ' MB packed'
);
