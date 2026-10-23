// ActionThumb — a PLAYING thumbnail of one action, at row size.
//
// The library is 106 different animations and a still of frame 0 is the least
// informative frame there is — a bob, a blink and a prop arrive later.  So a
// row plays its action, on the shared ticker, with the dirty check keeping it
// cheap: 212 of these cost ~0.016 ms per rAF tick.
//
// The row used to be drawn at 1:1 — a **160 CSS px** canvas — which made one
// library row taller than five lines of its own text and left ~2 actions
// visible inside a 360 px scroller.  It is now the Workshop's standard preview
// (`LIVE_ZOOM` 1/2): the SAME rendered pixels, the element scaled to **80 CSS
// px**, so `pixelated` still resolves one destination pixel to exactly two
// source pixels — the row is half as tall and the 106-item library is a list
// again, not a gallery.  One token to change it (`LCD_ZOOM` = 40 px is the
// popup's own size) — nothing else reads this number.

import { h } from '../../platform/deps.ts';
import { LIVE_ZOOM } from '../../skin/geometry.ts';
import { PetCanvas } from '../pet-canvas.ts';

export function ActionThumb(props: { skin: string; actionId: string }) {
  return h(PetCanvas, {
    source: { kind: 'action', skin: props.skin, actionId: props.actionId },
    scale: 1,
    zoom: LIVE_ZOOM,
    interactive: false,
  });
}
