// The artwork gate.  `skin/validate.ts` had NO caller after the test suite was
// deleted, so a hand-edit to the 37 MB catalog shipped unchecked — this is the
// caller.  It is the slowest test file (the catalog is huge); that is the price of
// checking the data that the renderer trusts.

import test from 'node:test';
import assert from 'node:assert/strict';

import { validateArtwork } from '../src/skin/validate.ts';
import { CATALOG } from '../src/skin/catalog.ts';
import { BUILTIN_SKINS, DEFAULT_SKIN, installCatalog, artworkOf, isBuiltin } from '../src/skin/registry.ts';
import { ACTION_TONES } from '../src/skin/tones.ts';
import { STATE_NAMES } from '../src/behavior/vocabulary.ts';
import { MAX_FRAMES, MAX_SELECTION, MIN_FRAME_MS, MAX_FRAME_MS } from '../src/skin/model.ts';
import type { Action } from '../src/skin/model.ts';
import { resolveSkin, resolveActionSkin, blankSkin } from '../src/skin/resolve.ts';
import type { ResolvedState } from '../src/skin/resolve.ts';
import { parseRows, spriteFor } from '../src/skin/pixels.ts';
import { FACE, RESIDENT_CROP } from '../src/skin/geometry.ts';

test('the shipped catalog passes its own invariant check', () => {
  assert.ok(Object.keys(CATALOG).length > 0, 'the catalog is empty');
  for (const [name, art] of Object.entries(CATALOG)) {
    const problems = validateArtwork(art);
    assert.deepEqual(problems, [], `${name} fails validation: ${problems.join('; ')}`);
  }
});

test('packed frames: the rows getter and the sprite fast path decode the same pixels', () => {
  // `catalog.ts` stores frames packed; `rows` (used by validators / spreads) and
  // `spriteFor` (the renderer's path) are two decoders over the same stream.
  for (const art of Object.values(CATALOG)) {
    for (const action of art.actions) {
      for (const frame of [action.frames[0], action.frames[action.frames.length - 1]]) {
        const parsed = parseRows(frame.art.rows);
        const sprite = spriteFor(frame.art);
        assert.deepEqual(parsed.px, sprite.px, `${action.id}: packed rows 与 sprite 解码不一致`);
      }
    }
  }
});

/** One action's content extent on the ONE face, in CANVAS px: the union over its
 *  frames of everything the renderer actually blits — the sprite AND its `prop`
 *  accent — with each frame's `dx`/`dy` applied.  It walks the renderer's own
 *  path (`frame.art` IS the drawing now; the prop is blitted at `(prop.x, prop.y)`
 *  and clipped to the sprite bitmap, exactly as `platform/raster.ts` does) rather
 *  than re-deriving the layout, so the numbers below cannot drift from what is
 *  drawn.  null when the action draws nothing. */
function actionExtent(action: Action) {
  const spec = FACE;
  const size = spec.size;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;

  /** Fold one pixel grid drawn at (gx, gy) into the frame's local bbox.  `clip`
   *  mirrors the browser clipping a prop to the sprite's own bitmap. */
  const scan = (
    rows: string[],
    gx: number,
    gy: number,
    clip: boolean,
    local: { x0: number; y0: number; x1: number; y1: number },
  ) => {
    for (let y = 0; y < rows.length; y++) {
      const py = gy + y;
      if (clip && (py < 0 || py >= size)) continue;
      const row = rows[y];
      const width = Math.min(size, row.length >> 1); // rows are square today; the codec is not required to be
      for (let x = 0; x < width; x++) {
        if (row[2 * x] === '.' && row[2 * x + 1] === '.') continue;
        const px = gx + x;
        if (clip && (px < 0 || px >= size)) continue;
        if (px < local.x0) local.x0 = px;
        if (px > local.x1) local.x1 = px;
        if (py < local.y0) local.y0 = py;
        if (py > local.y1) local.y1 = py;
      }
    }
  };

  for (const frame of action.frames) {
    const drawing = frame.art;
    const local = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    scan(drawing.rows, 0, 0, false, local);
    if (drawing.prop) scan(drawing.prop.rows, drawing.prop.x, drawing.prop.y, true, local);
    if (local.x1 < 0) continue;
    const ox = spec.padX + (frame.dx || 0);
    const oy = spec.baseY + (frame.dy || 0);
    x0 = Math.min(x0, ox + local.x0);
    x1 = Math.max(x1, ox + local.x1);
    y0 = Math.min(y0, oy + local.y0);
    y1 = Math.max(y1, oy + local.y1);
  }
  if (x1 < 0) return null;
  return { x0, y0, x1, y1 };
}

test('the Resident window trims prop edges, and never becomes a butcher', () => {
  // 状态栏只画画布中间那 3/5（RESIDENT_CROP）—— 这一条**不是**"永不裁切"：用户明确
  // 要的是"有损但看得清"。 它钉住的是损失的**量级**。 冻结素材实测：
  //   角色本人（含手持物）在 ±48 以内，窗口正好 ±48 —— 她一刀不切；
  //   70/107 个动作的道具/特效被切，最狠 16 px（窗口的 1/6，约 3.3 CSS px）。
  // 60 帧/动作比旧的 4 帧采样多露出了动作中段的道具/特效，被切的动作从 51 个变成
  // 69 个；再加"摔倒趴地"（趴姿比站着宽）变成 70 个，但最狠的一刀没有变（仍是 16 px）。
  // 哪天重新烘焙素材、把角色或道具铺得更开，这一条会先失败 —— 那时要么放宽
  // RESIDENT_CROP，要么承认会被切掉一大块，别让它悄悄发生。
  const spec = FACE;
  const center = spec.canvasW / 2;
  const half = (spec.canvasW * RESIDENT_CROP) / 2; // 3/5 → ±48
  let clipped = 0;
  let worst = 0;
  let widest = 0;
  for (const art of Object.values(CATALOG)) {
    for (const action of art.actions) {
      const box = actionExtent(action);
      if (!box) continue;
      const need = Math.max(center - box.x0, box.x1 + 1 - center, center - box.y0, box.y1 + 1 - center);
      widest = Math.max(widest, need);
      if (need > half) {
        clipped += 1;
        worst = Math.max(worst, need - half);
      }
    }
  }
  // 素材自己的边界：一个动作最多铺满整个画布（validate.ts 允许 dx/dy 用满 padX）。
  assert.ok(widest <= center, `content reached ${widest}px from the centre, past the canvas edge`);
  assert.ok(widest > half, 'nothing reaches the window edge — the trim would be pointless');
  assert.ok(worst <= 16, `the window now cuts ${worst}px into an action (allowed: 16)`);
  assert.ok(clipped <= 70, `${clipped} actions lose pixels (allowed: 70)`);
  assert.ok(clipped > 0, 'if nothing is clipped any more, tighten RESIDENT_CROP and update this gate');
});

test('every built-in name has artwork, and the default is one of them', () => {
  assert.ok(BUILTIN_SKINS.length >= 1);
  assert.ok(BUILTIN_SKINS.includes(DEFAULT_SKIN));
  for (const name of BUILTIN_SKINS) {
    assert.ok(CATALOG[name], `${name} is advertised but ships no artwork`);
    assert.equal(isBuiltin(name), true);
    assert.equal(isBuiltin('nope'), false);
  }
});

test('the registry only installs a document it can read', () => {
  installCatalog({ [DEFAULT_SKIN]: { notAnArtwork: true }, junk: null, alsojunk: 3 });
  assert.equal(artworkOf(DEFAULT_SKIN), undefined, 'a malformed document must be skipped, not half-installed');
  installCatalog(CATALOG);
  assert.notEqual(artworkOf(DEFAULT_SKIN), undefined, 'the real catalog installs');
  assert.equal(artworkOf('not-a-skin'), undefined);
});

test('the assignment table covers every state with actions the library owns', () => {
  for (const [name, art] of Object.entries(CATALOG)) {
    const ids = new Set(art.actions.map((a) => a.id));
    const assigned = new Set<string>();
    for (const [state, list] of Object.entries(art.states)) {
      assert.ok(STATE_NAMES.includes(state as never), `${name}: ${state} is not a state name`);
      assert.ok(Array.isArray(list) && list.length > 0, `${name}: ${state} plays nothing`);
      assert.ok(list.length <= MAX_SELECTION, `${name}: ${state} exceeds MAX_SELECTION`);
      for (const id of list) {
        assert.ok(ids.has(id), `${name}: ${state} names the missing action ${id}`);
        assigned.add(id);
      }
    }
    assert.ok(art.states.idle && art.states.idle.length, `${name}: idle is the anchor and must play something`);
    for (const state of STATE_NAMES) {
      assert.ok(art.states[state], `${name}: ${state} has no assignment (it would silently follow idle)`);
    }
    // An action nothing plays is dead weight in a 37 MB chunk.
    const orphans = [...ids].filter((id) => !assigned.has(id));
    assert.deepEqual(orphans, [], `${name}: actions no state plays`);
  }
});

test('every action is tone-tagged, and no tone names a missing action', () => {
  for (const [name, art] of Object.entries(CATALOG)) {
    const tones = ACTION_TONES[name];
    assert.ok(tones, `${name} has no tone table`);
    const ids = new Set(art.actions.map((a) => a.id));
    for (const id of ids) {
      assert.ok(tones[id], `${name}: action ${id} has no tone (it cannot narrow the copy)`);
      assert.ok(['calm', 'bright', 'busy', 'formal', 'worry'].includes(tones[id]),
        `${name}: ${id} has the unknown tone ${tones[id]}`);
    }
    for (const id of Object.keys(tones)) {
      assert.ok(ids.has(id), `${name}: the tone table names the missing action ${id}`);
    }
  }
});

test('frames are within the authored limits', () => {
  for (const [name, art] of Object.entries(CATALOG)) {
    for (const action of art.actions) {
      assert.ok(action.frames.length >= 1 && action.frames.length <= MAX_FRAMES,
        `${name}/${action.id}: ${action.frames.length} frames`);
      assert.ok(action.frameMs >= MIN_FRAME_MS && action.frameMs <= MAX_FRAME_MS,
        `${name}/${action.id}: frameMs ${action.frameMs}`);
      for (const frame of action.frames) {
        if (frame.ms === undefined) continue;
        assert.ok(frame.ms >= MIN_FRAME_MS && frame.ms <= MAX_FRAME_MS, `${name}/${action.id}: ms ${frame.ms}`);
      }
      assert.ok(action.name && action.name.length > 0, `${name}/${action.id}: no human label`);
    }
  }
});

test('resolution is total: every state of every skin renders', () => {
  for (const name of BUILTIN_SKINS) {
    const art = CATALOG[name];
    const skin = resolveSkin(art, name);
    assert.ok(skin, `${name} did not resolve`);
    for (const state of STATE_NAMES) {
      const entry: ResolvedState | undefined = skin!.states[state];
      assert.ok(entry && entry.animations.length > 0, `${name}: ${state} has nothing to play`);
      for (const animation of entry.animations) {
        assert.ok(animation.frames.length > 0, `${name}: an animation has no frames`);
        for (const frame of animation.frames) {
          assert.ok(frame.sprite, `${name}: a frame has no sprite`);
          assert.ok(Number.isFinite(frame.ms) && frame.ms > 0, `${name}: a frame has no duration`);
        }
      }
    }
  }
});

test('resolution is memoized by artwork identity', () => {
  const art = CATALOG[BUILTIN_SKINS[0]];
  assert.equal(resolveSkin(art, 'x'), resolveSkin(art, 'x'));
  const action = art.actions[0].id;
  assert.equal(resolveActionSkin(art, 'x', action), resolveActionSkin(art, 'x', action));
  assert.equal(resolveActionSkin(art, 'x', 'no-such-action'), null);
});

test('resolveActionSkin: loop is opt-in and memoized separately', () => {
  const art = CATALOG[BUILTIN_SKINS[0]];
  const action = art.actions[0].id;
  const plain = resolveActionSkin(art, 'x', action);
  const looped = resolveActionSkin(art, 'x', action, true);
  assert.ok(plain && looped);
  assert.notEqual(plain, looped, 'looping and non-looping previews are different objects');
  assert.equal(plain!.states.idle.animations[0].loop, undefined);
  assert.equal(looped!.states.idle.animations[0].loop, true);
  assert.equal(resolveActionSkin(art, 'x', action), plain);
  assert.equal(resolveActionSkin(art, 'x', action, true), looped);
});

test('a blank skin is always renderable (what the dock shows before the chunk lands)', () => {
  const blank = blankSkin('whatever');
  for (const state of STATE_NAMES) assert.ok(blank.states[state].animations.length > 0);
  assert.equal(blank.name, 'whatever');
});

test('validateArtwork rejects a half-migrated frame whose art still carries a face key', () => {
  // The 37 MB catalog is rewritten in place from `{ avatar, body? }` to a plain
  // drawing.  A half-finished migration — the body moved to `art` but the old
  // wrapper key left behind — must be an ERROR, not a shape the validator quietly
  // tolerates: `Frame.art` is a `Drawing` now and `validate.ts` keeps a closed key
  // set (`rows` / `prop`).  Built from a real frozen frame so the fixture cannot
  // drift from the shipped shape.
  const [name, art] = Object.entries(CATALOG)[0];
  const action = art.actions[0];
  const drawing = action.frames[0].art;
  const rest = action.frames.slice(1);

  for (const stale of ['avatar', 'body'] as const) {
    const halfMigrated: unknown = {
      ...art,
      actions: [
        {
          ...action,
          frames: [
            { ...action.frames[0], art: { ...(drawing as unknown as Record<string, unknown>), [stale]: drawing } },
            ...rest,
          ],
        },
        ...art.actions.slice(1),
      ],
    };
    const problems = validateArtwork(halfMigrated);
    assert.ok(
      problems.some((p) => p.includes('unknown key ' + stale + ' in art')),
      `${name}: a frame re-carrying art.${stale} must be rejected; got: ${problems.join('; ') || '(no problems)'}`,
    );
  }
});
