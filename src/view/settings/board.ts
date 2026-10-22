// The 1:1 pixel board — the picture of one frame's drawing, exactly as
// authored.
//
// It is a PICTURE: no pointer handlers, no inline geometry.  A click does
// nothing — a built-in's artwork is frozen.
//
// It used to be 16,384 `<div>`s (one per cell of the 128×128 grid), each with
// its own inset hairline: re-rendering it built a quarter of a million style
// declarations in one commit and froze the pane for ~100 ms.  Now it is TWO
// nodes:
//
//   * a canvas at the drawing's own resolution, drawn once per (drawing, palette)
//     and upscaled by CSS with `image-rendering:pixelated` — the sprite is never
//     re-rasterized, the compositor does the scaling;
//   * a CSS graticule (`.status-pet-grid::after`) whose pitch is `100% / size`,
//     so the cell grid stays a 1 CSS px mesh at any board size.
//
// Same picture, four orders of magnitude fewer nodes, and drawing it is a paint
// instead of a layout of sixteen thousand boxes.
//
// There is exactly one face, so the board always has a drawing to show: the
// "this action has no body" empty state died with the second face.

import { h } from '../../platform/deps.ts';
import { FACE } from '../../skin/geometry.ts';
import type { Artwork, Drawing } from '../../skin/model.ts';
import { FrameCanvas } from './frame-canvas.ts';

export function PixelBoard(props: {
  /** The frame's one drawing. */
  drawing: Drawing;
  art: Artwork | null;
  t: (key: string) => string;
}) {
  const size = FACE.size;

  return h('div', { className: 'status-pet-board-wrap status-pet-board-readonly' },
    h('div', {
      className: 'status-pet-grid',
      style: { '--status-pet-grid-n': String(size) },
    },
      h(FrameCanvas, {
        drawing: props.drawing,
        palette: props.art ? props.art.palette : [],
        css: '100%',
      })
    )
  );
}
