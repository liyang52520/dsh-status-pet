// Host dependency injection — the ONLY module that touches the loader's
// `require`.  The browser artifact is a classic script, so bare specifiers like
// 'react' cannot be imported by source modules at runtime; instead the plugin
// factory receives `require` and funnels the instances here.  Tests inject
// stubs through the same function.
//
// WHAT THIS PLUGIN ACTUALLY NEEDS FROM THE HOST
// ---------------------------------------------
//   react          MANDATORY — a clear throw at init beats a mysterious null later.
//   react-dom      `createPortal`, for the panel that must escape the dock's
//                  clipping/stacking context.  A host without it has no popup.
//   primitives     OPTIONAL, and only for `Tooltip`.  A host without it degrades
//                  to a native `title` tooltip.
//
// The popup's POSITIONING and its OUTSIDE-DISMISSAL used to come from the
// primitives package too (`useAnchoredPosition` / `useDismissOnOutsidePointer`).
// They live in `view/dock/anchor.ts` now, because DSH 0.2.2-alpha.2 removed the
// first of them outright (upgrade guide `css-anchored-menus`) and 0.3.0-rc.4 no
// longer exports it.  Gating `POPUP_OK` on that hook is exactly what broke the
// click after the upgrade: the flag went false, so the pill fell through to a
// plain `petted` reaction and the machine never opened.  A host helper moving
// must never be able to disable the popup again — the two mechanisms are this
// plugin's own code and have no host requirement at all.
//
// `POPUP_OK` is therefore now "can this host portal a panel": `createPortal`
// plus React.  Everything else the popup draws is plain DOM.

import type * as ReactNS from 'react';

export type ReactInstance = typeof ReactNS;
export type RequireFn = (spec: string) => any;

export let React: ReactInstance = null as unknown as ReactInstance;
/** The host's own `createElement`, TYPED as such: a component's props are
 *  checked at every call site, so a source object that names the wrong field is
 *  a compile error instead of a canvas that silently stays blank. */
type CreateElement = typeof ReactNS.createElement;
export let h: CreateElement = null as unknown as CreateElement;
/** What a component may render — the children type for the plain functions
 *  (`field`) that build element trees without being components themselves. */
export type ReactNode = ReactNS.ReactNode;
export let Tooltip: any = null;
export let createPortal: ((el: ReactNS.ReactNode, target: Element) => ReactNS.ReactNode) | null = null;

/** True when this host can host the click popup at all.  Frozen after `initHostDeps`. */
export let POPUP_OK = false;

function tryRequire(require: RequireFn, spec: string): any {
  try { return require(spec); } catch { return null; }
}

export function initHostDeps(require: RequireFn): void {
  // `require('react')` itself can throw (the loader reports "not provided"), so
  // it goes through the same guarded path: the caller must see the message
  // below, not the loader's generic miss.
  const react = tryRequire(require, 'react');
  if (!react || typeof react.createElement !== 'function') {
    throw new Error('status-pet: the host did not provide react — cannot initialise');
  }
  React = react;
  h = react.createElement;
  const primitives = tryRequire(require, '@deepseek-ai/dsh-client-ui-primitives');
  const reactDom = tryRequire(require, 'react-dom');
  Tooltip = primitives && primitives.Tooltip ? primitives.Tooltip : null;
  createPortal = reactDom && reactDom.createPortal ? reactDom.createPortal : null;
  // NOT gated on any primitives export: see the header.  Only `react-dom` can
  // legitimately deny the popup.
  POPUP_OK = !!(createPortal && typeof React.useState === 'function');
}
