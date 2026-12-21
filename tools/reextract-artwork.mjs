#!/usr/bin/env node
// Re-extract src/skin/catalog.ts from the source preview GIFs.
//
// Usage:
//   node --experimental-strip-types tools/reextract-artwork.mjs <previewDir> [frames=20]
//
// <previewDir> is the directory holding `<origin>.gif` files (the action `origin`
// in catalog.ts names the source GIF). The script:
//   · decodes each GIF frame with a dependency-free pure-Node decoder;
//   · samples `frames` evenly across the whole loop (round(i * n / frames) % n);
//   · crops the 128×128 face at BODY_BOX (46,4,174,132) and keys out the green
//     screen (g - r > 40 && g - b > 40), exactly like the original extraction;
//   · maps pixels to the existing frozen 255-colour palette (nearest RGB);
//   · retunes playback pacing for 20-frame actions: old 300/350/500/550/850 ms
//     groups map to 140/150/160/170/220 ms per frame (see PACE below);
//   · preserves `yuandi-zuozhuan-benpao` (the hand-rebaked 8-frame game run cycle)
//     and the palette / ids / names / state table verbatim;
//   · packs every frame as base64 run-length pairs understood by `skin/pixels.ts`
//     (`packedDrawing`) and rewrites src/skin/catalog.ts.
//
// The runtime model is untouched: each frame is still a `Drawing` with 128×128
// two-character rows; the packed form only keeps the source small enough to ship
// 20 frames per action (~24 MB instead of ~80 MB of raw rows).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CATALOG_PATH = path.join(ROOT, 'src', 'skin', 'catalog.ts');
const previewDir = process.argv[2] || process.env.PET_PREVIEW_DIR;
const FRAMES = Number(process.argv[3] || 20);
if (!previewDir) {
  console.error('usage: node --experimental-strip-types tools/reextract-artwork.mjs <previewDir> [frames]');
  process.exit(2);
}
if (!Number.isInteger(FRAMES) || FRAMES < 1 || FRAMES > 20) {
  console.error('frames must be an integer in 1..20 (skin/model.ts MAX_FRAMES)');
  process.exit(2);
}

const GRID = 128;
const BODY_BOX = [46, 4, 46 + GRID, 4 + GRID];
const BG_TOL = 40;
const SPECIAL = 'yuandi-zuozhuan-benpao';
// Playback pacing for 20-frame actions (the original 4-frame `frameMs` groups).
// Replacing 4 held poses with 20 smooth ones at the same total loop length played
// as 4.5–8.3× the source GIF speed; these targets slow it to ~2.3–3.6×.
const PACE = new Map([[300, 140], [350, 150], [500, 160], [550, 170], [850, 220]]);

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

function encodeRle(px) {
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

const actions = [];
let totalB64 = 0;
let totalFrames = 0;
for (const action of current.actions) {
  let frames;
  let frameMs = action.frameMs;
  if (action.id === SPECIAL) {
    frames = action.frames.map((f) => encodeRle(parseRows(f.art.rows)));
  } else {
    const gifPath = path.join(previewDir, action.origin + '.gif');
    if (!fs.existsSync(gifPath)) throw new Error('missing source GIF: ' + gifPath);
    const gif = decodeGif(gifPath);
    const n = gif.frames.length;
    const picks = Array.from({ length: FRAMES }, (_, i) => Math.round((i * n) / FRAMES) % n);
    frames = picks.map((fi) => encodeRle(frameIndices(gif, fi)));
    if (PACE.has(action.frameMs) && action.frames.length !== FRAMES) {
      frameMs = PACE.get(action.frameMs);
    } else if (action.frames.length === FRAMES) {
      frameMs = action.frameMs;
    } else {
      frameMs = Math.max(50, Math.round((action.frameMs * action.frames.length) / FRAMES));
    }
  }
  totalB64 += frames.reduce((sum, f) => sum + f.length, 0);
  totalFrames += frames.length;
  actions.push({ id: action.id, name: action.name, origin: action.origin, frameMs, frames });
}

// ── emit catalog.ts ──

const lines = [];
lines.push('// Built-in artwork catalog — extracted from the source preview GIFs');
lines.push('// (`assets/preview/*.gif`), ' + FRAMES + ' frames per action sampled evenly across');
lines.push('// the loop at the palette/popup crop, plus the hand-rebaked 8-frame run');
lines.push('// cycle used by the game.  The source GIFs are raw material; THIS FILE');
lines.push('// is the frozen source of truth at runtime.');
lines.push('//');
lines.push('// Each frame is packed in `art` as base64 run-length pairs (see');
lines.push('// skin/pixels.ts): `packedDrawing` returns a normal `Drawing` whose');
lines.push('// `rows` getter materializes the canonical two-character pixels, while');
lines.push('// `spriteFor` decodes the packed stream directly into a sprite.');
lines.push('//');
lines.push('// Regenerate with:');
lines.push('//   node --experimental-strip-types tools/reextract-artwork.mjs <previewDir> ' + FRAMES);
lines.push('//');
lines.push('// See skin/model.ts for the shape, skin/validate.ts for the invariant check.');
lines.push('');
lines.push("import type { Artwork } from './model.ts';");
lines.push("import { packedDrawing } from './pixels.ts';");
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
  lines.push('        "frames": [');
  for (let fi = 0; fi < a.frames.length; fi++) {
    lines.push('          { "art": packedDrawing("' + a.frames[fi] + '") }' + (fi < a.frames.length - 1 ? ',' : ''));
  }
  lines.push('        ]');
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
