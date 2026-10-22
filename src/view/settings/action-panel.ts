// The 动作 view — the skin's whole animation library, one action at a time,
// full width.  It LOOKS, never writes: the artwork is authored and frozen.
//
//   * the PICKER searches, previews and selects the action on the board;
//   * the BOARD is a 1:1 pixel grid beside the action's own live preview;
//   * the FILMSTRIP steps through the frames of the selected action.

import { React, h } from '../../platform/deps.ts';
import { LIVE_ZOOM } from '../../skin/geometry.ts';
import { documentOf, libraryOf } from '../../skin/documents.ts';
import type { ActionInfo } from '../../skin/library.ts';
import type { Action, Artwork } from '../../skin/model.ts';
import { translatorOrFallback } from '../../labels/index.ts';
import type { Translator } from '../../labels/index.ts';
import { PetCanvas } from '../pet-canvas.ts';
import { ActionPicker } from './action-picker.ts';
import { PixelBoard } from './board.ts';
import { Filmstrip } from './filmstrip.ts';
import { field } from './field.ts';

export function ActionViewer(props: {
  t?: Translator;
  skin: string;
  actionId?: string;
  onActionChange?: (id: string) => void;
}) {
  const t = translatorOrFallback(props.t);
  const skin = props.skin;

  const [frameIdx, setFrameIdx] = React.useState(0);
  React.useEffect(() => { setFrameIdx(0); }, [skin]);

  const library: ActionInfo[] = libraryOf(skin);
  const art: Artwork | null = documentOf(skin);
  const selectedId = library.some((a) => a.id === props.actionId)
    ? props.actionId!
    : (library[0]?.id || '');
  const action: Action | null = art ? art.actions.find((a) => a.id === selectedId) || null : null;
  const frames = action ? action.frames : [];
  const at = Math.min(frameIdx, Math.max(0, frames.length - 1));
  const frame = frames[at] || null;

  // The frame's one drawing, or null while there is no artwork at all (the
  // chunk has not landed): one face, so there is no face to pick and no gap.
  const drawing = frame ? frame.art : null;

  function select(id: string) {
    setFrameIdx(0);
    if (id !== selectedId && props.onActionChange) props.onActionChange(id);
  }

  return h('div', { className: 'status-pet-studio' },
    h('div', { className: 'status-pet-canvas-card' },

      // ── 动作 ──
      field('action', t('settings.region.action'), t('settings.actionHint'),
        h('div', { className: 'status-pet-action-row' },
          library.length
            ? h(ActionPicker, { t, skin, library, value: selectedId, onSelect: select })
            : h('span', { className: 'status-pet-hint' }, t('settings.emptyLibrary')),
        ),
      ),

      // ── 画布 ──
      field('canvas', t('settings.region.canvas'), undefined,
        h('div', { className: 'status-pet-stage' },
          h('div', { className: 'status-pet-stage-cell' },
            drawing ? h(PixelBoard, { drawing, art, t }) : null),
          h('div', { className: 'status-pet-stage-cell status-pet-inspect' },
            h(PetCanvas, {
              source: { kind: 'action', skin, actionId: selectedId },
              zoom: LIVE_ZOOM,
              interactive: false,
            }))
        )
      ),

      // ── 帧 ──
      action
        ? field('frames', t('settings.field.frames'), t('settings.region.frames'),
            h(Filmstrip, { action, palette: art?.palette || [], selectedIndex: at, onSelect: setFrameIdx, t }))
        : null
    )
  );
}
