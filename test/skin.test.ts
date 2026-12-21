// The wardrobe's pure core: the pixel codec, the single-face geometry, the
// assignment diff, the action library and the store document.
// No DOM, no React, no canvas — every module here is plain data in/out.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  blankRows,
  hexPixel,
  parseRows,
  parseSprite,
  pixelAt,
  rowPixels,
  spriteToRows,
  TRANSPARENT,
} from '../src/skin/pixels.ts';
import {
  FACE, LCD_ZOOM, LIVE_ZOOM, RESIDENT_CROP, RESIDENT_ZOOM, residentCanvasZoom,
} from '../src/skin/geometry.ts';
import { applyDiff } from '../src/skin/overrides.ts';
import { assign, setSelection, usageIndex, usedBy } from '../src/skin/library.ts';
import { MAX_SELECTION } from '../src/skin/model.ts';
import type { Action, Artwork, StateTable } from '../src/skin/model.ts';

// ── fixtures ──

function makeAction(id: string, opts: { rows?: string } = {}): Action {
  return { id, name: id, frameMs: 100, frames: [{ art: { rows: [opts.rows ?? '..'] } }] };
}

function actions(count: number): Action[] {
  return Array.from({ length: count }, (_, i) => makeAction('a' + i));
}

/** Three actions; only `a1` is played (by idle and tool). */
function makeArtwork(over: Partial<Artwork> = {}): Artwork {
  return {
    palette: ['transparent', '#ffffff'],
    actions: [makeAction('a1'), makeAction('a2'), makeAction('a3')],
    states: { idle: ['a1'], tool: ['a1'] },
    ...over,
  };
}

// ── pixels ──

test('pixels: parseRows decodes two-char pixels into palette indices', () => {
  const parsed = parseRows(['0102', '..03']);
  assert.equal(parsed.w, 2);
  assert.equal(parsed.h, 2);
  assert.ok(parsed.px instanceof Uint8Array);
  assert.deepEqual([...parsed.px], [1, 2, 0, 3], '`..` is transparency (index 0)');
});

test('pixels: illegal pixels and ragged rows decode to 0 instead of throwing', () => {
  // 'zz' is out of the charset, 'G' is uppercase (the format is lowercase-only),
  // and a non-ASCII char is not a hex digit either.
  assert.deepEqual([...parseRows(['zz0G']).px], [0, 0]);
  assert.deepEqual([...parseRows(['0A..']).px], [0, 0]);
  assert.deepEqual([...parseRows(['鲸鲸']).px], [0]);

  // A row shorter than row 0 reads past its end → transparency, no throw; a
  // longer row is truncated to the width row 0 established.
  const ragged = parseRows(['010203', '01']);
  assert.equal(ragged.w, 3);
  assert.equal(ragged.h, 2);
  assert.deepEqual([...ragged.px], [1, 2, 3, 1, 0, 0]);

  // An ODD-length row is tolerated but not really handled: `rowPixels` halves
  // the character count without checking parity, so the reported width becomes
  // fractional and the typed-array length is silently truncated by V8.
  // (NOTE: this is the actual behaviour — per spec ToIndex would reject a
  // fractional length, so the guard is the engine's, not the codec's.)
  const odd = parseRows(['011']);
  assert.equal(odd.w, 1.5, 'nothing rounds the odd row to a pixel count');
  assert.equal(odd.px.length, 1);

  assert.doesNotThrow(() => parseRows([]));
  assert.deepEqual([...parseRows([]).px], []);
  assert.equal(parseRows([]).w, 0);
});

test('pixels: hexPixel / rowPixels / pixelAt / spriteToRows round-trip', () => {
  assert.equal(hexPixel(1), '01');
  assert.equal(hexPixel(15), '0f');
  assert.equal(hexPixel(255), 'ff');
  assert.equal(hexPixel(0), '00');

  assert.equal(rowPixels('0102'), 2);
  assert.equal(rowPixels(''), 0);
  assert.equal(pixelAt('0102', 0), '01');
  assert.equal(pixelAt('0102', 1), '02');

  assert.equal(TRANSPARENT, '..');
  // `blankRows(size)` is a size×size square: `..` repeated `size` times per row.
  assert.deepEqual(blankRows(2), ['....', '....']);
  assert.equal(blankRows(2).length, 2);
  assert.equal(rowPixels(blankRows(2)[0]), 2);

  const rows = ['01..', 'abff'];
  assert.deepEqual(spriteToRows(parseSprite({ rows })), rows);

  const sprite = parseSprite({
    rows,
    dx: 2,
    dy: -3,
    prop: { x: 1, y: 1, rows: ['..0f'] },
  });
  assert.equal(sprite.w, 2);
  assert.equal(sprite.h, 2);
  assert.equal(sprite.dx, 2);
  assert.equal(sprite.dy, -3);
  assert.equal(sprite.prop?.w, 2);
  assert.equal(sprite.prop?.x, 1);
  assert.deepEqual([...(sprite.prop?.px ?? [])], [0, 15]);
});

// ── geometry ──

test('geometry: the face keeps maxOffset === padX and the canvas is face + headroom on both axes', () => {
  // ONE face now — the whole character.  The old 32 px avatar crop and the 4×
  // body fallback are gone, so there is nothing left to compare against: the
  // invariants below are the face's own.
  assert.equal(FACE.size, 128);
  assert.equal(FACE.maxOffset, FACE.padX);
  assert.equal(FACE.canvasW, FACE.size + FACE.padX * 2);
  assert.equal(FACE.canvasH, FACE.size + FACE.baseY * 2);
  // The headroom is REAL on both axes (a frame's dx/dy needs somewhere to go)
  // and the backing store is bigger than the face.
  assert.ok(FACE.padX > 0 && FACE.baseY > 0, 'a face with no headroom cannot carry dx/dy');
  assert.ok(FACE.canvasW > FACE.size && FACE.canvasH > FACE.size);
  assert.equal(LIVE_ZOOM, 1 / 2);
  assert.equal(LCD_ZOOM, 1 / 4);
  assert.equal(RESIDENT_ZOOM, 1 / 8);
});

test('geometry: the Resident layer shows the whole body in a box that never moves', () => {
  // 状态栏从"头像裁切"换成"全身"时，**盒子必须一模一样大** —— 状态栏是宿主的一行，
  // 它因为她换了张脸而长高或变宽都是回归。 20 CSS px 就是那个不变的盒子。
  const box = FACE.canvasW * RESIDENT_ZOOM;
  assert.equal(box, 20);
  // 1:8 是一次重采样（所以那一层画布不开 pixelated）；液晶那层仍是整数比。
  assert.equal(Number.isInteger(1 / RESIDENT_ZOOM), true);
  assert.equal(Number.isInteger(1 / LCD_ZOOM), true);
});

test('geometry: the Resident window is the middle RESIDENT_CROP of the canvas, in a box that never moves', () => {
  assert.equal(RESIDENT_CROP, 3 / 5);
  const box = FACE.canvasW * RESIDENT_ZOOM;                       // the pill's box, unchanged
  const canvas = FACE.canvasW * residentCanvasZoom(RESIDENT_ZOOM); // the element inside it
  assert.equal(box, 20, 'the status bar\'s box must stay 20 CSS px');
  assert.ok(canvas > box, 'the canvas must be BIGGER than the box — that is the zoom-in');
  // 窗口 = 画布的 RESIDENT_CROP = 盒子（多出来的部分正好被 overflow:hidden 裁掉）
  assert.ok(Math.abs(canvas * RESIDENT_CROP - box) < 1e-9);
  // 被裁掉的那一圈，在**素材像素**里有多少：32 px，必须吃得进 padX(16)，
  // 否则裁的只是余量、角色一点没变大。
  const trimmed = (FACE.canvasW * (1 - RESIDENT_CROP)) / 2;
  assert.equal(trimmed, 32);
  assert.ok(trimmed > FACE.padX, 'the trim must eat into the face, or there is no gain');
  // 画布上每一个像素在屏幕上占多少：裁了之后是没裁的 1/RESIDENT_CROP 倍 ——
  // 这就是这次改动的全部收益（角色 11.6 → 19.4 CSS px 高）。
  const perPxPlain = 20 / FACE.canvasW;
  const perPxCropped = 20 / (FACE.canvasW * RESIDENT_CROP);
  assert.ok(Math.abs(perPxCropped / perPxPlain - 1 / RESIDENT_CROP) < 1e-9);
  assert.equal((1 / RESIDENT_CROP).toFixed(2), '1.67');
});

// ── overrides ──

test('overrides: unknown states and non-list values are ignored entirely', () => {
  const art = makeArtwork();
  const diff = { nope: ['a1'], tool: 'a1' as unknown as string[] };
  // Nothing the sanitiser recognises changed ⇒ the very same document comes back,
  // so every downstream identity-keyed cache stays hot.
  assert.equal(applyDiff(art, diff), art);
  assert.equal(applyDiff(art, null), art);
  assert.equal(applyDiff(art, {}), art);
  assert.equal(applyDiff(undefined, { tool: ['a1'] }), undefined);
});

test('overrides: unknown ids are dropped and duplicates collapse', () => {
  const art = makeArtwork();

  const dropped = applyDiff(art, { tool: ['ghost'] })!;
  assert.equal(dropped.states.tool, undefined, 'an emptied state follows idle, rather than playing nothing');

  const collapsed = applyDiff(art, { tool: ['a2', 'a2', 'a3', 'a2'] })!;
  assert.deepEqual(collapsed.states.tool, ['a2', 'a3']);
  assert.equal(collapsed.states.idle, art.states.idle, 'untouched states keep the authored assignment');
  assert.equal(collapsed.actions, art.actions, 'a diff can never reach the pixels');
  assert.equal(collapsed.palette, art.palette);
});

test('overrides: a selection is capped at MAX_SELECTION', () => {
  const library = actions(65);
  const art: Artwork = {
    palette: ['transparent'],
    actions: library,
    states: { idle: library.slice(0, 3).map((a) => a.id) },
  };
  const out = applyDiff(art, { idle: library.map((a) => a.id) })!;
  assert.equal(out.states.idle?.length, MAX_SELECTION);
  assert.deepEqual(
    out.states.idle,
    library.slice(0, MAX_SELECTION).map((a) => a.id),
  );
});

test('overrides: an empty idle falls back to the authored idle — never a blank pet', () => {
  const art = makeArtwork();
  const out = applyDiff(art, { idle: [] })!;
  assert.ok(Array.isArray(out.states.idle) && out.states.idle.length > 0);
  assert.deepEqual(out.states.idle, art.states.idle);

  // Even an artwork that never carried an idle is given one (its first action),
  // because the renderer refuses a skin it cannot anchor.
  const orphan: Artwork = { palette: ['transparent'], actions: [makeAction('a1')], states: {} };
  const rescued = applyDiff(orphan, { idle: [] })!;
  assert.deepEqual(rescued.states.idle, ['a1']);
  const rescuedToo = applyDiff(orphan, { tool: ['a1'] })!;
  assert.deepEqual(rescuedToo.states.idle, ['a1']);
});

test('overrides: the result is memoized by (artwork, diff) identity', () => {
  const art = makeArtwork();
  const diff = { tool: ['a2'] };
  const once = applyDiff(art, diff)!;
  assert.equal(applyDiff(art, diff), once, 'same artwork + same diff object ⇒ same document');
  assert.notEqual(applyDiff(art, { tool: ['a3'] }), once);
  assert.notEqual(applyDiff(makeArtwork(), diff), once);
});

// ── library ──

test('library: usageIndex / usedBy report who plays what', () => {
  const art = makeArtwork();
  const index = usageIndex(art);

  assert.deepEqual(index.get('a2'), [], 'an action nothing plays maps to the empty list');
  assert.deepEqual(usedBy(art, 'a2'), []);
  assert.deepEqual(usedBy(art, 'a1'), ['idle', 'tool'], 'players come back in canonical state order');
  assert.equal(usageIndex(art), index, 'the index is memoized by artwork identity');
  assert.deepEqual(usedBy(art, 'ghost'), [], 'an unknown id is not an error');
});

test('library: assign refuses unknown ids and the cap; setSelection de-dupes', () => {
  const art = makeArtwork();
  assert.equal(assign(art, 'tool', 'ghost', true), art, 'an id the library does not carry cannot be assigned');

  const on = assign(art, 'tool', 'a2', true);
  assert.deepEqual(on.states.tool, ['a1', 'a2']);
  assert.equal(assign(on, 'tool', 'a2', true), on, 'already assigned ⇒ no-op');
  const off = assign(on, 'tool', 'a2', false);
  assert.deepEqual(off.states.tool, ['a1']);
  assert.equal(assign(off, 'tool', 'a2', false), off);

  // The cap: a state that already holds MAX_SELECTION cannot grow.
  const library = actions(MAX_SELECTION + 1);
  const full: Artwork = {
    palette: ['transparent'],
    actions: library,
    states: { idle: library.slice(0, MAX_SELECTION).map((a) => a.id) },
  };
  assert.equal(assign(full, 'idle', library[MAX_SELECTION].id, true), full);
  assert.equal(full.states.idle?.length, MAX_SELECTION);

  // setSelection: unknown dropped, duplicates collapsed, capped.
  assert.deepEqual(setSelection(art, 'tool', ['a2', 'a2', 'ghost', 'a3', 'a2']).states.tool, ['a2', 'a3']);
  const cleared = setSelection(art, 'tool', []);
  assert.equal('tool' in cleared.states, false, 'an empty selection is stored as "follow idle"');
  assert.deepEqual(setSelection(full, 'idle', library.map((a) => a.id)).states.idle?.length, MAX_SELECTION);

  // An unknown state is refused outright (symmetry with `applyDiff`, which drops
  // it on the way back in) — it used to be written into the table.
  const bogusState = assign(art, 'not-a-state', 'a2', true);
  assert.equal(bogusState, art, 'an unknown state must be a no-op');
  assert.equal('not-a-state' in bogusState.states, false);
});

test('library: withStates-style edits are immutable', () => {
  const art = makeArtwork();
  const before: StateTable = art.states;
  const next = assign(art, 'tool', 'a2', true);
  assert.notEqual(next, art);
  assert.equal(art.states, before, 'the source artwork is untouched');
  assert.deepEqual(art.states.tool, ['a1']);
});

// ── storage ──
//
// The module reads `window` lazily, so the fake is installed BEFORE the dynamic
// import and torn down after the whole group.

test('storage', async (t) => {
  let raw: string | null = null;
  let throwOnSet = false;
  let throwOnGet = false;
  const localStorage = {
    getItem(_key: string): string | null {
      if (throwOnGet) throw new Error('storage denied');
      return raw;
    },
    setItem(_key: string, value: string): void {
      if (throwOnSet) throw new Error('QuotaExceededError');
      raw = value;
    },
  };
  (globalThis as { window?: unknown }).window = { localStorage };
  t.after(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  const { readStored, writeStored, onWrite, KEY, SCHEMA } = await import('../src/skin/storage.ts');

  await t.test('a valid schema-1 document is parsed', () => {
    assert.equal(KEY, 'status-pet:skin');
    assert.equal(SCHEMA, 1);
    raw = JSON.stringify({
      v: 1,
      skin: 'whale-chan',
      assignments: { 'whale-chan': { tool: ['a1'] } },
      game: { best: 42 },
      // 老版本写的几个键：不再是 schema 的一部分，读出来也**没人认领**
      // （skin/display.ts 整个删掉了，状态栏只演动画；care 随两只仪表一起撤掉）。
      dockText: 'left',
      dockLineWidth: 'wide',
      care: { full: 60, fullAt: 1000, joy: 70, joyAt: 1000 },
    });
    const doc = readStored();
    assert.equal(doc.v, 1);
    assert.equal(doc.skin, 'whale-chan');
    assert.deepEqual(doc.assignments?.['whale-chan']?.tool, ['a1']);
    assert.deepEqual(doc.game, { best: 42 }, 'the game record rides in the same document');
    // 那几个键既不进类型、也没有任何读者。 它们会原样留在 JSON 里（写入是"合并补丁"，
    // 从不重建整份文档），这没有代价 —— 只是没人看。
    assert.equal('care' in doc, true, 'an old document keeps the dead key…');
    assert.equal((doc as { care?: unknown }).care === undefined, false, '…and nothing strips it');
  });

  await t.test('foreign, malformed and non-object payloads read as an empty store', () => {
    const bad = [
      '{"v":2,"skin":"someone-elses-document"}',
      '{"skin":"whale-chan"}', // right shape, no version
      'not json at all{',
      '[1,2,3]',
      '"just a string"',
      '42',
      'null',
      '',
    ];
    for (const text of bad) {
      raw = text;
      assert.deepEqual(readStored(), {}, `payload: ${JSON.stringify(text)}`);
    }
    raw = null;
    assert.deepEqual(readStored(), {});

    // A storage that throws on read is an empty store too, not a crash.
    throwOnGet = true;
    assert.deepEqual(readStored(), {});
    throwOnGet = false;
  });

  await t.test('unchanged raw text yields the very same object', () => {
    raw = JSON.stringify({ v: 1, skin: 'whale-chan' });
    const first = readStored();
    assert.equal(readStored(), first, 'identity, not just deep equality');

    raw = JSON.stringify({ v: 1, skin: 'other' });
    const second = readStored();
    assert.notEqual(second, first, 'a changed payload is noticed');
    assert.equal(second.skin, 'other');
  });

  await t.test('a refused write does not keep a lie in memory', () => {
    raw = JSON.stringify({ v: 1, skin: 'whale-chan' });
    assert.equal(readStored().skin, 'whale-chan');

    let notified = 0;
    onWrite(() => {
      notified += 1;
    });

    const written = writeStored({ skin: 'other' });
    assert.equal(written.skin, 'other');
    assert.equal(written.v, SCHEMA);
    assert.equal(notified, 1);
    assert.equal(JSON.parse(raw as string).skin, 'other', 'the write went straight through');
    assert.equal(readStored().skin, 'other');

    // Now storage refuses the write (quota / private mode).
    throwOnSet = true;
    const refused = writeStored({ skin: 'third' });
    assert.equal(refused.skin, 'third', 'the returned document is the attempted merge …');
    assert.equal(readStored().skin, 'other', '… but the store re-reads what storage actually holds');
    assert.notEqual(readStored(), refused);
    assert.equal(notified, 2);
    throwOnSet = false;
  });
});
