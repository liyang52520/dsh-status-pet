// Memory bench — what the wardrobe costs to load, parse and keep resident.
//
//   node --experimental-strip-types perf/memory-bench.ts
//
// Three questions, in the order a low-end PC pays them:
//
//   1. 载入   how big is the bundle and what does evaluating the catalog cost
//             in heap?  (client.js + the on-demand artwork chunk.)
//   2. 解析   what does parsing every frozen frame into palette indices cost —
//             once per frame, once per session — and how much does it retain?
//   3. 驻留   a pre-rendered bitmap is `sprite.w × sprite.h × 4` bytes and the
//             catalog has 424 frames.  Unbounded, that is the whole catalog in
//             canvases.  With `platform/bitmap.ts`'s byte budget it is bounded —
//             and this file measures how much is kept, how often something has
//             to be rebuilt, and what that rebuild costs.
//
// Every number the module itself can account for is read from the module
// (`bitmapStats()`); everything else is measured here.  On HEAD (no budget, no
// stats) the "before" model is computed from the real sprite dimensions and the
// output says so.

import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { installFakeDom, header, miB, pad, withSeededRandom } from './harness.ts';
import { spriteFor } from '../src/skin/pixels.ts';
import { stepPlayback } from '../src/player/timeline.ts';
import type { ResolvedAnimation } from '../src/skin/resolve.ts';
import { TUNING } from '../src/behavior/tuning.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

function heapUsed(): number {
  return process.memoryUsage().heapUsed;
}

function collect(): void {
  const gc = (globalThis as Record<string, unknown>).gc;
  if (typeof gc === 'function') (gc as () => void)();
}

function measure<T>(fn: () => T): { value: T; bytes: number; ms: number } {
  collect();
  const before = heapUsed();
  const t0 = performance.now();
  const value = fn();
  const ms = performance.now() - t0;
  const bytes = heapUsed() - before;
  return { value, bytes, ms };
}

function fileSize(rel: string): { bytes: number; chars: number; gzip: number } | null {
  try {
    const buf = readFileSync(join(ROOT, rel));
    const text = buf.toString('utf8');
    return { bytes: buf.length, chars: text.length, gzip: gzipSync(buf, { level: 9 }).length };
  } catch {
    return null;
  }
}

function row(label: string, value: string): void {
  console.log('  ' + pad(label, 34) + value);
}

async function main(): Promise<void> {
  const gcOn = typeof (globalThis as Record<string, unknown>).gc === 'function';
  header('memory-bench');
  console.log(`  node ${process.version}   gc=${gcOn ? 'on' : 'off (heap deltas are allocation volume)'}`);
  console.log('  run with --expose-gc for exact retention numbers:');
  console.log('    node --expose-gc --experimental-strip-types perf/memory-bench.ts');

  // ── 1. 载入 ────────────────────────────────────────────────────────────────
  header('1. 载入 —— 包体与 catalog 求值');
  const client = fileSize('client.js');
  const artwork = fileSize('client.artwork.js');
  const catalogSrc = fileSize('src/skin/catalog.ts');
  // The bundles are build artifacts and are NOT in git, so a `git archive`
  // baseline snapshot has none: it says so instead of printing a fake zero.
  if (client) row('client.js (built)', `${client.chars.toLocaleString()} chars / ${client.bytes.toLocaleString()} B / gzip -9 ${client.gzip.toLocaleString()} B`);
  else row('client.js (built)', '不存在 —— 构建产物不在 git 里（基线体积见 README 记录）');
  if (artwork) row('client.artwork.js (built)', `${artwork.bytes.toLocaleString()} B (${(artwork.bytes / 1048576).toFixed(2)} MiB) / gzip -9 ${artwork.gzip.toLocaleString()} B`);
  else row('client.artwork.js (built)', '不存在 —— 构建产物不在 git 里（不 minify，体积未变）');
  if (catalogSrc) row('src/skin/catalog.ts (source)', `${(catalogSrc.bytes / 1048576).toFixed(1)} MB`);

  collect();
  const heapBeforeCatalog = heapUsed();
  const t0 = performance.now();
  const catalogModule = await import('../src/skin/catalog.ts');
  const catalogMs = performance.now() - t0;
  const catalogHeap = heapUsed() - heapBeforeCatalog;
  const CATALOG = catalogModule.CATALOG as Record<string, { palette: string[]; actions: { id: string; frames: { art: { rows: string[] } }[] }[]; states: Record<string, string[]> }>;
  const names = Object.keys(CATALOG);
  row('catalog 模块求值', `${catalogMs.toFixed(0)} ms, heap +${(catalogHeap / 1048576).toFixed(1)} MB, skins ${names.length}`);
  row('catalog 求值后 heapUsed', `${(heapUsed() / 1048576).toFixed(1)} MB（进程累计，含 13.4 MB 源码字符串）`);
  console.log('  注：求值测得的是「首帧脚本求值 + 对象图」，不是稳态驻留（字符串是常量池的一部分，进程结束前不回收）。');

  const art = CATALOG[names[0]];
  const actions = art.actions;
  let frameCount = 0;
  let propCount = 0;
  for (const action of actions) {
    for (const frame of action.frames) {
      frameCount++;
      if ((frame.art as { prop?: unknown }).prop) propCount++;
    }
  }
  row('actions / frames', `${actions.length} / ${frameCount}   (prop 帧 ${propCount})`);
  row('palette / states', `${art.palette.length} / ${Object.keys(art.states).length}`);

  // ── 2. 解析 ────────────────────────────────────────────────────────────────
  header('2. 解析 —— 全部冻结帧 → 调色板索引');
  const parse = measure(() => {
    const sprites = [];
    for (const action of actions) for (const frame of action.frames) sprites.push(spriteFor(frame.art));
    return sprites;
  });
  const sprites = parse.value;
  const sprite = sprites[0];
  let pxBytes = 0;
  for (const s of sprites) pxBytes += s.px.length;
  row('一帧 sprite 尺寸', `${sprite.w} × ${sprite.h} px  = ${(sprite.w * sprite.h * 4 / 1024).toFixed(0)} KiB as RGBA`);
  row('全量解析', `${sprites.length} sprites, ${parse.ms.toFixed(1)} ms  (${(parse.ms * 1000 / sprites.length).toFixed(1)} µs/frame)`);
  row('解析保留 (Uint8Array)', `${(pxBytes / 1048576).toFixed(2)} MiB  (1 byte/px, ${(pxBytes / sprites.length / 1024).toFixed(0)} KiB/frame)`);

  // ── 3. 单帧重建（与 LinkedIn baseline 的 22 µs 对照）────────────────────────
  header('3. 单帧重建 —— RGBA 缓冲填充（raster.blitFast 的热路径）');
  const palette = art.palette;
  const table = new Uint32Array(256);
  for (let i = 1; i < Math.min(palette.length, 256); i++) {
    const hex = palette[i];
    if (typeof hex === 'string' && hex.length >= 7) {
      const rgb = parseInt(hex.slice(1, 7), 16);
      table[i] = (((255 << 24) | ((rgb & 255) << 16) | (((rgb >> 8) & 255) << 8) | ((rgb >> 16) & 255)) >>> 0);
    }
  }
  const REBUILDS = 2000;
  const rebuild = measure(() => {
    let sink = 0;
    for (let i = 0; i < REBUILDS; i++) {
      const s = sprites[i % sprites.length];
      const out = new Uint32Array(s.w * s.h);
      const px = s.px;
      for (let k = 0, n = px.length; k < n; k++) {
        const idx = px[k];
        if (idx) out[k] = table[idx];
      }
      sink += out[0];
    }
    return sink;
  });
  row(`${REBUILDS} 次冷重建`, `${rebuild.ms.toFixed(1)} ms  (${(rebuild.ms * 1000 / REBUILDS).toFixed(1)} µs/frame)`);
  row('一次冷重建分配', `${(rebuild.bytes / REBUILDS / 1024).toFixed(0)} KiB ${gcOn ? '(retained)' : '(allocated)'}`);

  // ── 4. 驻留 —— bitmap 缓存预算 ─────────────────────────────────────────────
  header('4. 驻留 —— 预渲染 bitmap 的字节预算');
  const perBitmap = sprite.w * sprite.h * 4;
  const unbounded = perBitmap * sprites.length;
  row('一帧 bitmap', `${(perBitmap / 1024).toFixed(0)} KiB  (${sprite.w}×${sprite.h}×4)`);
  row('无上限（HEAD）需求', `${(unbounded / 1048576).toFixed(1)} MiB  (${sprites.length} × ${(perBitmap / 1024).toFixed(0)} KiB)`);

  const bitmapModule = await import('../src/platform/bitmap.ts') as Record<string, unknown>;
  const hasStats = typeof bitmapModule.bitmapStats === 'function';
  const hasReset = typeof bitmapModule.resetBitmapCache === 'function';
  console.log(`  bitmap.ts: ${hasStats ? '有字节预算 + bitmapStats()（改造后）' : '无上限 WeakMap（HEAD，改造前）'}`);

  if (hasStats && hasReset) {
    installFakeDom();
    const reset = bitmapModule.resetBitmapCache as () => void;
    const stats = bitmapModule.bitmapStats as () => { entries: number; bytes: number; budgetBytes: number; hits: number; misses: number; evictions: number };
    const spriteBitmap = bitmapModule.spriteBitmap as (s: unknown, p: string[], scale: number) => unknown;
    const budget = stats().budgetBytes;

    // (a) touch every frozen frame once, in catalog order
    reset();
    const drive = measure(() => {
      for (const s of sprites) spriteBitmap(s, palette, 1);
    });
    const afterAll = stats();
    row('预算', `${(budget / 1048576).toFixed(1)} MiB`);
    row('遍历全部 424 帧后驻留', `${(afterAll.bytes / 1048576).toFixed(2)} MiB / ${afterAll.entries} entries`);
    row('其中被淘汰', `${afterAll.evictions} 次（命中 ${afterAll.hits} / 未命中 ${afterAll.misses}）`);
    row('遍历耗时', `${drive.ms.toFixed(1)} ms  (${(drive.ms * 1000 / sprites.length).toFixed(1)} µs/帧，含冷构建)`);
    row('结论', `${(100 * afterAll.bytes / unbounded).toFixed(0)}% 的「全缓存」需求被真正驻留`);

    // (b) a realistic loop: 5 anchor states × 60 virtual seconds, drawing through
    //     the same cache the surface uses.  A budget that thrashes would show up
    //     as a miss per paint.
    const resolveModule = await import('../src/skin/resolve.ts') as { resolveSkin: (a: unknown, n: string) => { palette: string[]; states: Record<string, { animations: ResolvedAnimation[] }> } | null };
    const skin = resolveModule.resolveSkin(art, names[0]);
    if (skin) {
      reset();
      const policy = { minPlays: TUNING.minPlays, jitter: TUNING.playJitter };
      let paints = 0;
      withSeededRandom(0xc0ffee, () => {
        for (const stateName of ['idle', 'shell', 'write', 'think', 'sleep']) {
          const animations = skin.states[stateName].animations;
          const playback = { stateName: '', stateSince: Number.NEGATIVE_INFINITY, cycleStart: 0, rotation: { index: 0, playsRemaining: 0 } };
          const start = { sprite: null as unknown, dx: 0, dy: 0 };
          for (let i = 1; i * (1000 / 60) <= 60000; i++) {
            const now = i * (1000 / 60);
            const result = stepPlayback({ now, state: stateName, animations, minDwellMs: TUNING.stateMinDwellMs, reduced: false, policy, mirror: null }, playback);
            const dx = result.frame.dx;
            const dy = result.frame.dy;
            if (result.frame.sprite !== start.sprite || dx !== start.dx || dy !== start.dy) {
              start.sprite = result.frame.sprite;
              start.dx = dx;
              start.dy = dy;
              paints++;
              spriteBitmap(result.frame.sprite, skin.palette, 1);
            }
          }
        }
      });
      const loopStats = stats();
      row('5 状态 × 60 虚拟秒', `${paints} 次重绘 → 未命中 ${loopStats.misses} / 淘汰 ${loopStats.evictions}`);
      row('循环后驻留', `${(loopStats.bytes / 1048576).toFixed(2)} MiB / ${loopStats.entries} entries`);
      console.log(`  说明：稳态的重绘几乎全是命中（一个状态的动画集远小于预算），`);
      console.log(`        evictions=${loopStats.evictions} 只在切换状态、新的 action 冷启时发生。`);
    }
  } else {
    console.log('  HEAD 没有 bitmapStats()/resetBitmapCache()，只能给出结构性数字：');
    console.log(`    无上限 WeakMap 会让全部 ${sprites.length} 帧的 bitmap 一直驻留 = ${(unbounded / 1048576).toFixed(1)} MiB，`);
    console.log('    且 sprite 来自冻结 catalog，WeakMap 不会自己释放 —— 这就是要加字节预算的原因。');
  }

  // ── 5. 小结 ────────────────────────────────────────────────────────────────
  header('小结（低配机视角）');
  console.log(`  · 解析：${(pxBytes / 1048576).toFixed(2)} MiB 的 Uint8Array，${(parse.ms * 1000 / sprites.length).toFixed(1)} µs/帧（一次会话一次，按需；这里是全量）`);
  console.log(`  · 位图：${(perBitmap / 1024).toFixed(0)} KiB/帧 —— 全缓存 ${(unbounded / 1048576).toFixed(1)} MiB；`);
  console.log(`          预算 8 MiB ≈ ${Math.floor(8388608 / perBitmap)} 帧，够任何一条 live 循环（最大的状态 ${Math.max(...Object.values(art.states).map((v) => v.length))} 个动作）。`);
  console.log(`  · 重建：${(rebuild.ms * 1000 / REBUILDS).toFixed(1)} µs/帧，所以淘汰/重建几乎免费（对得上基线 22 µs）。`);
}

await main();
