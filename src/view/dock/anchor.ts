// The popup's two mechanisms, owned here because the host no longer provides
// them: where the panel sits, and when a pointer outside it closes it.
//
// WHY THIS MODULE EXISTS
// ----------------------
// DSH 0.2.2-alpha.2 removed `useAnchoredPosition` from
// `@deepseek-ai/dsh-client-ui-primitives` (upgrade guide `css-anchored-menus`:
// "remove imports of `useAnchoredPosition` and `AnchoredPositionOptions`"), and
// 0.3.0-rc.4 — the release this plugin now runs on — no longer exports it at
// all.  The dock used that hook for its `POPUP_OK` gate, so after the upgrade
// `POPUP_OK` was false: clicking the pet fell through to a plain `petted`
// reaction and the machine never opened.  The panel is portaled to
// `document.body` and positioned with plain viewport arithmetic, which is all
// the old hook ever did for this surface (the host's remaining CSS-anchor
// machinery is for `Menu`, a component we do not render).
//
// The placement rule is a PURE function so it can be pinned by the suite
// (`test/anchor.test.ts`): above the pet, flipped below when there is no room
// above, and clamped into the viewport when neither side fits — a fixed panel
// that lands off-screen is worse than one that overlaps its anchor.
//
// Outside-dismissal is local for the same reason: the host's hook is still
// exported today, but it is pre-stable API and this plugin's popup must not
// disappear again because a helper moved.  Both the dock popup and the
// Workshop's action picker use this one implementation.

import { React } from '../../platform/deps.ts';

/** Distance from the pet to the panel, and the minimum gap to the viewport edge.
 *  `ANCHOR.gap` matches the old call (`gap: 8`), `ANCHOR.margin` its `margin: 12`. */
export const ANCHOR = { gap: 8, margin: 12 } as const;

export interface AnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface PanelSize {
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface PlacePanelInput {
  /** The trigger's border box, in viewport coordinates (`getBoundingClientRect`). */
  anchor: AnchorRect;
  /** The panel's border box, in viewport coordinates. */
  panel: PanelSize;
  viewport: ViewportSize;
  gap: number;
  margin: number;
}

export interface PanelPlacement {
  /** Inline `left`, in viewport px (the panel is `position: fixed`). */
  left: number;
  /** Inline `top`, in viewport px. */
  top: number;
  /** Which side of the anchor won; `'top'` is also the bounded fallback. */
  side: 'top' | 'bottom';
}

function num(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function clamp(value: number, min: number, max: number): number {
  const hi = max < min ? min : max;
  return value < min ? min : value > hi ? hi : value;
}

/**
 * Place the anchored panel: preferred side is ABOVE the trigger (the dock sits
 * at the bottom of the window), flipped below when the panel does not fit
 * above, and bounded by the viewport otherwise.
 *
 * The panel is centred on the trigger and clamped into the viewport
 * horizontally, so a narrow window pushes it sideways instead of off-screen.
 * Non-finite measurements (a detached element, a zero-size viewport) collapse
 * to 0 rather than producing `NaN` in an inline style, which browsers drop
 * silently — the panel would then sit at the document origin.
 *
 * @param input - Trigger and panel rects, the viewport, and the two gaps.
 * @returns `left` / `top` in viewport px, plus the side that was chosen.
 */
export function placeAnchoredPanel(input: PlacePanelInput): PanelPlacement {
  const margin = num(input.margin);
  const gap = num(input.gap);
  const viewportWidth = num(input.viewport.width);
  const viewportHeight = num(input.viewport.height);
  const anchorLeft = num(input.anchor.left);
  const anchorRight = num(input.anchor.right);
  const anchorTop = num(input.anchor.top);
  const anchorBottom = num(input.anchor.bottom);

  // The panel can never be wider or taller than the room the margins leave.
  const width = clamp(num(input.panel.width), 0, Math.max(0, viewportWidth - margin * 2));
  const height = clamp(num(input.panel.height), 0, Math.max(0, viewportHeight - margin * 2));

  const bottom = viewportHeight - margin - height;
  const above = anchorTop - gap - height;
  const below = anchorBottom + gap;

  let side: 'top' | 'bottom' = 'top';
  let top: number;
  if (above >= margin) {
    // The normal case: the whole panel clears the viewport's top margin.
    top = above;
  } else if (below + height <= viewportHeight - margin) {
    // No room above (a tall panel, a short window): flip under the pet.
    side = 'bottom';
    top = below;
  } else {
    // Neither side fits — stay above and let the clamp pull it inside.
    top = clamp(above, margin, bottom);
  }

  const centred = (anchorLeft + anchorRight - width) / 2;
  const left = clamp(centred, margin, Math.max(margin, viewportWidth - margin - width));

  return { left, top, side };
}

/** What the placement hook needs from a ref: a mutable box around one element. */
export interface ElementRef<T extends Element> {
  readonly current: T | null;
}

export interface AnchoredPanelOptions {
  /** Only an open panel is measured; a closed one reports `null`. */
  open: boolean;
  /** The trigger.  The dock passes its `.status-pet-anchor` span, not the pill. */
  anchorRef: ElementRef<Element>;
  /** The portaled panel; measured AFTER it commits (see the layout effect). */
  panelRef: ElementRef<HTMLElement>;
  gap?: number;
  margin?: number;
}

/** A style object for the panel, or `null` while it has not been measured yet —
 *  the popup renders itself `visibility: hidden` in that state, so the first
 *  paint never flashes at the document origin. */
export type PanelStyle = { left: string; top: string };

/**
 * Measure and place the anchored panel, re-fitting on resize, on any scroll
 * (capture, so a scrolling conversation counts), and whenever the panel itself
 * changes size (a page flip must not leave it half off-screen).
 *
 * A LAYOUT effect, not a passive one: the state it sets is applied before the
 * browser paints, so the panel's first visible frame is already in place.  The
 * popup commits before this runs (layout effects fire children-first), so the
 * panel ref is populated by the time we measure it.
 *
 * @param options - open flag, both refs, and the two gaps (defaults in `ANCHOR`).
 * @returns the inline `left`/`top`, or `null` when closed or not yet measured.
 */
export function useAnchoredPanel(options: AnchoredPanelOptions): PanelStyle | null {
  const { open, anchorRef, panelRef } = options;
  const gap = options.gap === undefined ? ANCHOR.gap : options.gap;
  const margin = options.margin === undefined ? ANCHOR.margin : options.margin;
  const [pos, setPos] = React.useState<PanelPlacement | null>(null);
  // Same fallback the other layout effects in this plugin use: a host whose
  // react has no `useLayoutEffect` still gets a (one-frame-late) placement
  // instead of a crash.  The hook COUNT never changes either way.
  const useIsoLayoutEffect = React.useLayoutEffect || React.useEffect;

  const fit = React.useCallback(() => {
    const anchorEl = anchorRef.current;
    const panelEl = panelRef.current;
    if (!anchorEl || !panelEl) return;
    // No window (a host that renders without a DOM) means nothing to measure
    // against; the panel stays hidden rather than being placed at 0,0.
    if (typeof window === 'undefined') return;
    const a = anchorEl.getBoundingClientRect();
    const p = panelEl.getBoundingClientRect();
    const next = placeAnchoredPanel({
      anchor: { left: a.left, right: a.right, top: a.top, bottom: a.bottom },
      panel: { width: p.width, height: p.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      gap,
      margin,
    });
    setPos((prev) => (prev && prev.left === next.left && prev.top === next.top ? prev : next));
  }, [anchorRef, panelRef, gap, margin]);

  useIsoLayoutEffect(() => {
    if (!open) {
      // Drop the stale measurement: reopening on a moved pet must re-fit rather
      // than show last time's coordinates for a frame.
      setPos(null);
      return;
    }
    fit();
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => fit())
      : null;
    const panelEl = panelRef.current;
    if (observer && panelEl) observer.observe(panelEl);
    // A host that renders without a DOM has no window to listen on.  The
    // observer above is still worth installing (jsdom-style hosts have one),
    // and `fit` bails out on its own when there is nothing to measure against.
    if (typeof window === 'undefined') return () => { if (observer) observer.disconnect(); };
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, true);
    return () => {
      if (observer) observer.disconnect();
      window.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit, true);
    };
  }, [open, fit, panelRef]);

  if (!open || pos === null) return null;
  return { left: pos.left + 'px', top: pos.top + 'px' };
}

/** The minimal shape outside-dismissal needs from a container. */
export interface ContainsNode {
  contains(node: Node): boolean;
}

/**
 * Whether a pointer landed outside both the trigger's root and the portaled
 * panel.  Pure so the rule — "the panel counts as inside" — is testable
 * without a DOM.
 *
 * A non-node target (a synthetic event, a detached shadow root) never closes
 * the panel: guessing would dismiss it on the very click that opened it.
 *
 * @param target - the event target, or null.
 * @param root - the element containing the trigger.
 * @param portal - the portaled panel, which is outside the root but still "in".
 * @returns true when the pointer is genuinely elsewhere on the page.
 */
export function isOutsideTarget(
  target: Node | null,
  root: ContainsNode | null,
  portal: ContainsNode | null,
): boolean {
  if (target === null) return false;
  if (root && root.contains(target)) return false;
  if (portal && portal.contains(target)) return false;
  return true;
}

/**
 * Close an open popover when a `pointerdown` lands outside its root.
 *
 * The listener runs in the CAPTURE phase on purpose: any ancestor that stops
 * propagation of a pointerdown (a scroll surface, a drag handle) would
 * otherwise keep the panel open with no way to dismiss it.
 *
 * @param root - element containing the trigger.
 * @param open - whether the surface is showing; false detaches the listener.
 * @param setOpen - state setter invoked with false on an outside pointerdown.
 * @param portal - the portaled panel that also counts as inside.
 */
export function useDismissOnOutsidePointer(
  root: ElementRef<Element>,
  open: boolean,
  setOpen: (open: boolean) => void,
  portal?: ElementRef<HTMLElement> | null,
): void {
  React.useEffect(() => {
    if (!open) return;
    // No document, no pointer events to listen for (a non-DOM host renders this
    // tree once and never mounts it, but the guard costs nothing).
    if (typeof document === 'undefined') return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      // `Node` is not always a global in a non-browser host; without it the
      // `isOutsideTarget` call below treats a non-node as "not outside".
      if (typeof Node !== 'function' || !(target instanceof Node)) return;
      if (isOutsideTarget(target, root.current, portal ? portal.current : null)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [root, open, setOpen, portal]);
}
