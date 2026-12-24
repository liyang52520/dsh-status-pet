// <PetCanvas> — the ONE animated element.  The dock, the popup, the skin cards
// and the row thumbnails all render through it.
//
//   source   where the skin comes from, discriminately:
//              {kind:'active'}     the dock's own skin
//              {kind:'best'}       the popup — the same live skin
//              {kind:'skin',name}        a named skin (the skin cards)
//              {kind:'action',skin,actionId}  one action (thumbs, 动作 preview)
//   state    the state or reaction to play (default: 'idle')
//   reaction an owner-driven transient reaction (the popup feeds this)
//   follow   mirror the dock's take and phase (the popup)
//   zoom     CSS scale applied to the finished canvas (RESIDENT_ZOOM / LCD_ZOOM
//            for the live layers; 1 for the Workshop).  The sprite is never
//            re-rendered smaller — only the element shrinks, so `pixelated`
//            stays crisp.
//   smooth   the one canvas that is NOT `pixelated`: a very large downscale
//            (the Resident layer's 1:8) is a resample, not a pixel-perfect
//            scale — see platform/surface.ts's canvasAttrs.
//   scale    canvas px per sprite px (default 1 — there is one face, the whole
//            character; the old 4× avatar default died with the avatar)
//   interactive  when false the canvas is bare — no button, no tooltip, no
//                click-to-pet — for cards and rows that sit inside their own
//                clickable wrappers.

import { React, h, Tooltip } from '../platform/deps.ts';
import { FACE } from '../skin/geometry.ts';
import type { ResolvedSkin } from '../skin/resolve.ts';
import { activeSkin, bestSkin, skinFor, actionSkinFor } from '../skin/session.ts';
import { startSurface, canvasAttrs } from '../platform/surface.ts';
import type { MutableRef, SurfaceHandle } from '../platform/surface.ts';
import { useReaction } from './reaction.ts';
import { useReducedMotion } from './reduce-motion.ts';
import { translatorOrFallback } from '../labels/index.ts';
import type { Translator } from '../labels/index.ts';

// ── skin source ──

export type SkinSource =
  | { kind: 'active' }
  | { kind: 'best' }
  | { kind: 'skin'; name: string }
  | { kind: 'action'; skin: string; actionId: string; loop?: boolean };

/** The live read for one source.  A source whose kind and fields disagree resolves
 *  to `null`, which is a blank canvas with no error to show for it — so the mapping
 *  is exported to be exercised directly. */
export function resolveSource(source: SkinSource): () => ResolvedSkin | null {
  switch (source.kind) {
    case 'active':
      return () => activeSkin();
    case 'best':
      return () => bestSkin();
    case 'skin':
      return () => skinFor(source.name);
    case 'action':
      return () => actionSkinFor(source.skin, source.actionId, source.loop === true);
  }
}

/** The re-bind key for a source: its CONTENT, cheaply.
 *
 *  This used to be `JSON.stringify(source)`, which the Workshop paid 200+ times
 *  per keystroke — every row's canvas rebuilt the same string.  The key only has
 *  to distinguish sources that behave differently, and the fields below are
 *  exactly the ones `resolveSource` reads. */
export function sourceKeyOf(source: SkinSource): string {
  switch (source.kind) {
    case 'action':
      return 'a\u0000' + source.skin + '\u0000' + source.actionId + (source.loop ? '\u0000loop' : '');
    case 'skin':
      return 's\u0000' + source.name;
    default:
      return source.kind;
  }
}

// ── the component ──

export interface PetCanvasProps {
  source?: SkinSource;
  state?: string;
  reaction?: string;
  /** Mirror the dock's take — the popup. */
  follow?: boolean;
  /** Publish the take for followers — the dock. */
  lead?: boolean;
  scale?: number;
  zoom?: number;
  /** Draw the scaled canvas with smoothing instead of nearest neighbour.  Only
   *  the Resident layer asks for it (a 1:8 downscale). */
  smooth?: boolean;
  interactive?: boolean;
  className?: string;
  /** Report a roll of the animation (the dock picks a speech line for that
   *  action's tone).  Fires on a roll only, never per frame. */
  onAction?: (actionId: string) => void;
  t?: Translator;
}

export function PetCanvas(props: PetCanvasProps) {
  const source = props.source || { kind: 'active' };
  const pinnedState = props.state;
  const interactive = props.interactive !== false;
  const t = translatorOrFallback(props.t);
  const zoom = props.zoom || 1;

  const { reaction, react } = useReaction();
  const outerReaction = props.reaction;

  const stateRef = React.useRef('idle');
  // 表面句柄：状态一变要**叫醒**它。 限期驱动的时钟在画面不变时会睡过去（这正是
  // 它省下 18~43× 唤醒的地方），所以「输入变了」必须由改输入的人负责唤醒 —— 否则
  // 摸她一下、状态翻一页，画面要等下一次自己该醒的时候才跟上。
  const handleRef = React.useRef<SurfaceHandle | null>(null);
  React.useEffect(() => {
    stateRef.current = outerReaction || reaction || pinnedState || 'idle';
    if (handleRef.current) handleRef.current.wake();
  }, [outerReaction, reaction, pinnedState]);

  const reducedRef = useReducedMotion();

  // The surface's scale function: one face, the whole character, so the default
  // is 1 canvas px per sprite px and a caller may still override it.
  //
  // Stable identity is load-bearing: the effect below re-binds on a scale change,
  // so a fresh closure per render would tear the surface down — and restart the
  // animation from frame 0 — every time the owner re-renders (which the dock now
  // does whenever a new speech line or a new action lands).
  const scaleFor = React.useCallback(
    (_skin: ResolvedSkin): number => props.scale ?? 1,
    [props.scale],
  );

  // Same reason: the source object is written inline at every call site, so its
  // IDENTITY changes on every render while its CONTENT does not.  Re-bind on the
  // serialized content, and read the live object from a ref.
  //
  // The refs are written in a LAYOUT effect (before the surface effect below
  // runs), not during render: a discarded concurrent render must not leave an
  // uncommitted source behind for the surface to read.
  const sourceRef = React.useRef(source);
  const onActionRef = React.useRef(props.onAction);
  const useIsoLayoutEffect = React.useLayoutEffect || React.useEffect;
  useIsoLayoutEffect(() => {
    sourceRef.current = source;
    onActionRef.current = props.onAction;
  });
  const sourceKey = sourceKeyOf(source);

  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Re-bind whenever the source CONTENT changes (that is what `sourceKey` is):
    // the closure built by `resolveSource` reads the session's live value, and the
    // surface calls it once per change, not once per frame.
    const skinFn = resolveSource(sourceRef.current);
    const roll = props.lead ? 'lead' as const : props.follow ? 'follow' as const : 'free' as const;
    const handle = startSurface(canvas, {
      skin: skinFn,
      state: stateRef,
      reduced: reducedRef,
      scale: scaleFor,
      zoom,
      roll,
      onAction: (id) => { const fn = onActionRef.current; if (fn) fn(id); },
    });
    handleRef.current = handle;
    return () => {
      handleRef.current = null;
      handle();
    };
    // `interactive` swaps the element between a bare <canvas> and a <button><canvas>:
    // the canvas node changes, so the surface must re-bind or it keeps ticking a
    // detached node while the visible one stays blank.
  }, [sourceKey, scaleFor, zoom, props.follow, props.lead, interactive]);

  function onClick() { react('petted'); }

  // The initial canvas size, before the surface has resolved anything.  It must be
  // the SAME geometry the surface will pick (FACE + the same scale), or React's
  // width/height attributes and `prepare()` disagree and the first frames get
  // cleared.  There is one face now, so there is nothing to ask the session about.
  //
  // 预览画布（工作台一屏两百多块缩略图）挂载时只拿一个 **1×1** 的 backing store：
  // CSS 盒子还是最终尺寸（布局、可见性、pixelated 全不变），真正的 160×160 由 surface
  // 在**第一次真要画**时分配 —— 那时它已经被观察器证明可见了。 挂载即分配的 200 块
  // 画布是 200 × 100KB ≈ 20MB，只为了给看不见的行留位置。
  //
  // 这一档必须是**挂载时定死的**：`follow`/`lead` 会在走路、换页时翻转，跟着变
  // 的话 React 会把 width/height 属性改回 1×1 —— 等于每翻一次页白清一次画布。
  const initScale = props.scale ?? 1;
  const pw = FACE.canvasW * initScale;
  const ph = FACE.canvasH * initScale;
  const deferBacking = React.useRef(!(props.lead || props.follow)).current;
  const attr = canvasAttrs(pw, ph, pw * zoom, ph * zoom, props.smooth, deferBacking);

  if (!interactive) {
    return h('canvas', { ref: canvasRef, 'aria-hidden': true, ...attr });
  }

  const label = t('settings.previewHint');
  const buttonProps: Record<string, unknown> = {
    type: 'button',
    className: props.className || 'status-pet-preview-button',
    'aria-label': label,
    onClick,
  };
  if (!Tooltip) buttonProps.title = label;
  const button = h('button', buttonProps,
    h('canvas', { ref: canvasRef, 'aria-hidden': true, ...attr })
  );
  return Tooltip ? h(Tooltip, { label, side: 'top', delayMs: 0 }, button) : button;
}
