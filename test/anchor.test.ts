// The popup's placement rule and its outside-dismissal predicate
// (src/view/dock/anchor.ts).  Both are pure, so they are pinned here without a
// DOM — which matters, because this module exists precisely to replace two host
// hooks that were removed out from under the plugin.

import test from 'node:test';
import assert from 'node:assert/strict';

import { placeAnchoredPanel, isOutsideTarget, ANCHOR } from '../src/view/dock/anchor.ts';

const viewport = { width: 1280, height: 800 };

/** The dock pet: a 20 px box near the bottom of the window. */
function petAt(left: number, top: number, size = 20) {
  return { left, right: left + size, top, bottom: top + size };
}

const PANEL = { width: 146, height: 128 };

test('placement: the panel sits ABOVE the pet, centred on it', () => {
  const anchor = petAt(600, 700);
  const p = placeAnchoredPanel({ anchor, panel: PANEL, viewport, gap: 8, margin: 12 });
  assert.equal(p.side, 'top');
  // top = anchor.top - gap - height
  assert.equal(p.top, 700 - 8 - 128);
  // left centres the panel on the pet: (600 + 620 - 146) / 2 = 537
  assert.equal(p.left, (600 + 620 - 146) / 2);
});

test('placement: no room above flips the panel BELOW the pet', () => {
  const anchor = petAt(600, 20);
  const p = placeAnchoredPanel({ anchor, panel: PANEL, viewport, gap: 8, margin: 12 });
  assert.equal(p.side, 'bottom');
  assert.equal(p.top, 20 + 20 + 8);
});

test('placement: when neither side fits it stays above, bounded by the viewport', () => {
  // A 700 px panel in an 800 px window, with the pet low enough that the panel
  // would run off the bottom below it: neither side has room, so the panel is
  // pulled inside by the clamp instead of being placed off-screen.
  const tall = { width: 146, height: 700 };
  const anchor = petAt(600, 80);
  const p = placeAnchoredPanel({ anchor, panel: tall, viewport, gap: 8, margin: 12 });
  assert.equal(p.side, 'top');
  assert.equal(p.top, 12, 'clamped to the top margin');
  assert.ok(p.top + tall.height <= viewport.height - 12 + 0.0001, 'never past the bottom margin');
});

test('placement: a panel TALLER than the window is pinned to the top margin', () => {
  // Nothing can fit; the honest answer is the top margin, where its header and
  // the keys stay reachable, rather than a negative offset above the viewport.
  const tall = { width: 146, height: 2000 };
  const p = placeAnchoredPanel({ anchor: petAt(600, 40), panel: tall, viewport, gap: 8, margin: 12 });
  assert.equal(p.top, 12);
});

test('placement: a pet at the left edge pushes the panel inside, not off-screen', () => {
  const anchor = petAt(0, 700);
  const p = placeAnchoredPanel({ anchor, panel: PANEL, viewport, gap: 8, margin: 12 });
  assert.equal(p.left, 12, 'clamped to the left margin');
  assert.ok(p.left + PANEL.width <= viewport.width - 12);
});

test('placement: a pet at the right edge clamps the other way', () => {
  const anchor = petAt(1270, 700);
  const p = placeAnchoredPanel({ anchor, panel: PANEL, viewport, gap: 8, margin: 12 });
  assert.equal(p.left, viewport.width - 12 - PANEL.width);
});

test('placement: a panel wider than the window is capped, never negative', () => {
  const wide = { width: 5000, height: 100 };
  const p = placeAnchoredPanel({ anchor: petAt(600, 700), panel: wide, viewport, gap: 8, margin: 12 });
  assert.ok(Number.isFinite(p.left) && Number.isFinite(p.top));
  assert.ok(p.left >= 12);
});

test('placement: non-finite measurements never produce NaN in an inline style', () => {
  const cases = [
    { left: NaN, right: NaN, top: NaN, bottom: NaN },
    { left: Infinity, right: Infinity, top: -Infinity, bottom: -Infinity },
  ];
  for (const anchor of cases) {
    const p = placeAnchoredPanel({ anchor, panel: PANEL, viewport, gap: 8, margin: 12 });
    assert.ok(Number.isFinite(p.left), 'left must be finite');
    assert.ok(Number.isFinite(p.top), 'top must be finite');
  }
  const zero = placeAnchoredPanel({
    anchor: petAt(0, 0),
    panel: { width: NaN, height: Infinity },
    viewport: { width: 0, height: 0 },
    gap: 8,
    margin: 12,
  });
  assert.ok(Number.isFinite(zero.left) && Number.isFinite(zero.top));
});

test('placement: the defaults are the numbers the dock used to pass', () => {
  // The old call was `{ side: 'top', gap: 8, margin: 12 }`.
  assert.equal(ANCHOR.gap, 8);
  assert.equal(ANCHOR.margin, 12);
});

// ── outside-dismissal ──────────────────────────────────────────────────────

/** A minimal `Node`-shaped stand-in: `contains` is all the predicate reads. */
function box(children: object[] = []) {
  return { children, contains: (n: Node) => children.includes(n as unknown as object) };
}

test('dismissal: the trigger root counts as inside', () => {
  const target = {};
  assert.equal(isOutsideTarget(target as unknown as Node, box([target]), null), false);
});

test('dismissal: the PORTALED panel counts as inside, even though it is outside the root', () => {
  // This is the rule that keeps a click on the popup from closing it: the panel
  // is portaled to document.body, so `root.contains(panel)` is false.
  const target = {};
  assert.equal(isOutsideTarget(target as unknown as Node, box([]), box([target])), false);
});

test('dismissal: a pointer elsewhere on the page closes it', () => {
  const target = {};
  assert.equal(isOutsideTarget(target as unknown as Node, box([]), box([])), true);
});

test('dismissal: a non-node target never closes the panel', () => {
  // A synthetic event or a detached shadow root must not dismiss on the very
  // click that opened the panel.
  assert.equal(isOutsideTarget(null, box([]), box([])), false);
});

test('dismissal: missing containers do not throw', () => {
  const target = {};
  assert.equal(isOutsideTarget(target as unknown as Node, null, null), true);
});
