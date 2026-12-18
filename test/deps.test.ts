// The host-dependency gate (src/platform/deps.ts).
//
// This file exists because of a real regression: DSH 0.2.2-alpha.2 removed
// `useAnchoredPosition` from `@deepseek-ai/dsh-client-ui-primitives` (upgrade
// guide `css-anchored-menus`) and 0.3.0-rc.4 no longer exports it.  The plugin
// gated its popup on that hook, so after the upgrade `POPUP_OK` was false and
// clicking the pet did nothing but play `petted`.  The tests below pin the
// contract that made that possible to get wrong: the popup may only be denied
// by a host that cannot PORTAL, never by one whose primitives table moved.

import test from 'node:test';
import assert from 'node:assert/strict';

import { initHostDeps, POPUP_OK } from '../src/platform/deps.ts';

/** The shape of the primitives table this plugin is allowed to care about. */
type PrimitivesTable = Record<string, unknown>;

/** A stand-in react: `initHostDeps` only checks `createElement` and `useState`. */
const REACT = {
  createElement: (...args: unknown[]) => ({ args }),
  useState: (init: unknown) => [init, () => {}],
  useRef: (init: unknown) => ({ current: init }),
  useEffect: () => {},
  useLayoutEffect: () => {},
  useMemo: (fn: () => unknown) => fn(),
  useCallback: (fn: unknown) => fn,
  Fragment: Symbol('Fragment'),
};

const REACT_DOM = { createPortal: (el: unknown) => el };

/**
 * Build a `require` over a fixed module table.  An absent entry throws, which
 * is exactly what the real loader does — and what `tryRequire` catches.
 */
function requireOver(table: Record<string, unknown>): (spec: string) => unknown {
  return (spec: string) => {
    if (!(spec in table)) throw new Error(`not provided: ${spec}`);
    return table[spec];
  };
}

/** A primitives table from BEFORE the removal: both popup hooks present. */
const OLD_PRIMITIVES: PrimitivesTable = {
  Tooltip: () => null,
  useAnchoredPosition: () => null,
  useDismissOnOutsidePointer: () => {},
  useAnchoredMaxHeight: () => 0,
};

/** DSH 0.3.0-rc.4's table: `useAnchoredPosition` is GONE, the rest remains. */
const NEW_PRIMITIVES: PrimitivesTable = {
  Tooltip: () => null,
  useDismissOnOutsidePointer: () => {},
  useAnchoredMaxHeight: () => 0,
};

test('deps: the popup opens on a 0.3.0-rc.4 host (no useAnchoredPosition)', () => {
  // THE REGRESSION.  This table is what the upgraded host actually provides;
  // POPUP_OK must still be true or the click is dead.
  initHostDeps(requireOver({ react: REACT, 'react-dom': REACT_DOM, '@deepseek-ai/dsh-client-ui-primitives': NEW_PRIMITIVES }));
  assert.equal(POPUP_OK, true, 'a host whose primitives lost useAnchoredPosition must still get the popup');
});

test('deps: an older host with the removed hook keeps working too', () => {
  initHostDeps(requireOver({ react: REACT, 'react-dom': REACT_DOM, '@deepseek-ai/dsh-client-ui-primitives': OLD_PRIMITIVES }));
  assert.equal(POPUP_OK, true);
});

test('deps: a host WITHOUT primitives still gets the popup (only the tooltip degrades)', () => {
  // The panel is plain DOM; `Tooltip` is the one optional nicety.
  initHostDeps(requireOver({ react: REACT, 'react-dom': REACT_DOM }));
  assert.equal(POPUP_OK, true);
});

test('deps: no createPortal means no popup — that one is a real requirement', () => {
  initHostDeps(requireOver({ react: REACT, 'react-dom': {}, '@deepseek-ai/dsh-client-ui-primitives': NEW_PRIMITIVES }));
  assert.equal(POPUP_OK, false);
});

test('deps: react is mandatory, and its absence throws at init', () => {
  assert.throws(
    () => initHostDeps(requireOver({ 'react-dom': REACT_DOM })),
    /did not provide react/,
  );
});
