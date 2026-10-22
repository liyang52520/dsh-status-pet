// The filmstrip — a row of still frame thumbnails that SELECTS one.
// Stepping through them is how an animation is read; each is a static
// `FrameCanvas` at the on-screen THUMB_CSS size.

import { React, h } from '../../platform/deps.ts';
import type { Drawing } from '../../skin/model.ts';
import type { Action } from '../../skin/model.ts';
import { FrameCanvas } from './frame-canvas.ts';

export const THUMB_CSS = 64;

function FrameThumb(props: {
  drawing: Drawing;
  palette: string[];
  index: number;
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return h('button', {
    type: 'button',
    className: 'status-pet-frame-thumb' + (props.active ? ' active' : ''),
    'aria-pressed': props.active ? 'true' : 'false',
    'aria-label': props.label,
    onClick: props.onClick,
  }, h(FrameCanvas, {
    drawing: props.drawing,
    palette: props.palette,
    css: THUMB_CSS,
  }));
}

export function Filmstrip(props: {
  action: Action;
  palette: string[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  t: (key: string, params?: Record<string, number | string>) => string;
}) {
  return h('div', { className: 'status-pet-filmstrip' },
    props.action.frames.map((frame, i) =>
      h(FrameThumb, {
        key: i,
        drawing: frame.art,
        palette: props.palette,
        index: i,
        active: i === props.selectedIndex,
        label: props.t('settings.frameN', { n: i + 1 }),
        onClick: () => props.onSelect(i),
      })
    )
  );
}
