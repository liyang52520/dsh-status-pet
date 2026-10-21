// The dock pill (Resident layer): a button holding the live pet — the WHOLE
// character (RESIDENT_ZOOM), not the avatar crop — plus its click popup.  The
// status comes from the seat props through `usePetStatus` and `deriveState`; the
// popup mechanism is the same anchored panel the host's "context used" meter uses.
//
// Two pieces of text live here, and they are deliberately different things:
//
//   ① the STATUS (the tooltip, the accessible name, and the one live region) —
//      what the agent is doing, derived from facts, short and true.  A skin
//      change must never move it.
//   ② the LINE — the pet's voice, drawn from the pool of the state she is in,
//      narrowed by the tone of the action she is currently playing, and
//      **rendered with the real context** (`{file}`, `{cmd}`, `{secs}`, …) so she
//      talks about the thing you are actually doing.  The DOCK owns it and hands
//      the popup the very same string, so the two can never drift apart — but
//      the dock no longer DISPLAYS it (状态栏只留动画): the caption on the device
//      is where the line is read.
//
// The line engine therefore runs unconditionally.  There is no 关闭台词 switch
// any more and there must never be one again: the popup's caption is not a
// function of anything in the status bar.

import {
  React,
  h,
  Tooltip,
  createPortal,
  useAnchoredPosition,
  useDismissOnOutsidePointer,
  POPUP_OK,
} from '../../platform/deps.ts';
import { deriveState } from '../../behavior/facts.ts';
import type { PetFacts } from '../../behavior/facts.ts';
import { renderLine, varsForFacts } from '../../behavior/context.ts';
import { STATES } from '../../behavior/vocabulary.ts';
import type { Tone } from '../../behavior/vocabulary.ts';
import { BODY_FACE, FACES, LIVE_ZOOM, RESIDENT_ZOOM, residentCanvasZoom } from '../../skin/geometry.ts';
import { activeSkin } from '../../skin/session.ts';
import { ACTION_TONES } from '../../skin/tones.ts';
import { translatorOrFallback } from '../../labels/index.ts';
import { THEME } from '../../platform/theme.ts';
import { useReaction } from '../reaction.ts';
import { usePetStatus } from '../seat.ts';
import type { DockSeatProps } from '../seat.ts';
import { PetCanvas } from '../pet-canvas.ts';
import type { SkinSource } from '../pet-canvas.ts';
import { useLine } from '../line.ts';
import { DockPopup } from './popup.ts';

/** Module-level so its identity is stable: a fresh source object per render
 *  re-binds the surface and restarts the animation (see pet-canvas.ts). */
const ACTIVE_SOURCE: SkinSource = { kind: 'active' };

/** 弹窗 primitives 缺席时的替身。 有了它们，两个 hook 就**无条件**被调用 ——
 *  `POPUP_OK` 在 init 之后就冻住了，但"条件式 hook 调用"本身仍然是规则违反。 */
const NO_ANCHORED_POSITION = (): Record<string, unknown> | null => null;
const NO_DISMISS = (): void => {};

/** 「状态 + 事实」签名：它一变就立即换一条台词。 刻意**不含** `{secs}` ——
 *  时间流逝不该把话头打断，秒数会在下一次重抽时刷新。 */
function lineKey(facts: PetFacts): string {
  const first = facts.tools[0];
  return [
    first ? first.name : '',
    first && first.turn !== undefined ? first.turn : '',
    first && first.step !== undefined ? first.step : '',
    facts.tools.length,
    facts.pending ? facts.pending.kind : '',
    facts.queued > 0 ? 'q' : '',
    facts.errored ? 'e' : '',
    facts.stream || '',
  ].join('|');
}

export function DockPet(props: DockSeatProps | null) {
  props = props || {};
  const t = translatorOrFallback(props.t);

  // ── What is the agent doing? ──
  const { facts, toolName, events: factEvents, eventSeq } = usePetStatus(props);
  const state = deriveState(facts);
  const skin = activeSkin();
  // 状态栏演**全身**：160 的全身脸按 1:8 缩 = 20 CSS px 的盒子，和从前那个头像裁切
  // 按 1:2 缩出来的盒子一样大 —— 换了张脸，状态栏不长高（几何见 skin/geometry.ts）。
  // 没有全身脸的皮肤退回头像脸，那就用工作台那一档 1:2：盒子同样是 20px。
  const residentBody = skin.face === BODY_FACE;
  const boxZoom = residentBody ? RESIDENT_ZOOM : LIVE_ZOOM;
  const boxPx = FACES[skin.face].canvasW * boxZoom;
  // 盒子 20px 里只放**中间 3/4** 那扇窗（RESIDENT_CROP）：画布元素因此比盒子大
  // （26.67px），由盒子 `overflow:hidden` 裁掉多出来的部分。 指令里说得明白：在状态
  // 栏上"有损但看得清"是划算的 —— 裁掉的那一圈本来就是位移余量（冻结素材里 106 个
  // 动作没有一个用过 dx/dy），代价只是 25 个动作的道具毛边被切掉 ≤4 px。
  const residentZoom = residentCanvasZoom(boxZoom);

  // ── Interactions ──
  const { reaction, react } = useReaction();
  const [open, setOpen] = React.useState(false);

  // The dock leads; the popup follows.  The face is the reaction while one is
  // playing, else the derived state.  It governs the artwork AND the line.
  const face = reaction || state;

  // The action she is playing right now → its tone.  Reported by the surface on
  // a roll (every few seconds), never per frame.
  const [actionId, setActionId] = React.useState<string | null>(null);
  const skinTones = ACTION_TONES[skin.name];
  const tone: Tone | null = actionId && skinTones ? skinTones[actionId] || null : null;

  // ── The line ──
  // 词条里的 `{file}` `{cmd}` `{secs}` … 在这里换成这次会话真实的值；同一批变量也
  // 告诉她"你现在在哪个目标上"（话题连续），以及这是这一轮的第几步。
  const vars = varsForFacts(facts, toolName);
  // 内容签名当依赖：调用方每次渲染都会新建对象，引用当依赖会让引擎每渲染重跑一次。
  const topic = React.useMemo(
    () => ({ file: vars.file, cmd: vars.cmd, pat: vars.pat, q: vars.q }),
    [vars.file, vars.cmd, vars.pat, vars.q],
  );
  const turn = facts.tools[0] ? facts.tools[0].turn : undefined;

  // 界面边沿：你点开/关上了她。 事实边沿由 seat 检测，这里只补 UI 这一半 ——
  // 它带**自己的序号**，否则它会把上一条事实边沿重新当成新事件喂给引擎。
  const [uiEvent, setUiEvent] = React.useState<{ kind: string; seq: number } | null>(null);
  const uiSeqRef = React.useRef(0);
  const seenOpenRef = React.useRef(open);
  React.useEffect(() => {
    if (seenOpenRef.current === open) return;
    seenOpenRef.current = open;
    uiSeqRef.current += 1;
    setUiEvent({ kind: open ? 'popupOpen' : 'popupClose', seq: uiSeqRef.current });
  }, [open]);

  const lineId = useLine({
    state: face,
    key: lineKey(facts),
    tone,
    topic,
    turn,
    events: factEvents,
    eventSeq,
    uiEvents: uiEvent ? [uiEvent.kind] : [],
    uiSeq: uiEvent ? uiEvent.seq : undefined,
    running: facts.running,
  });
  // 这一行只交给弹窗当字幕（dock 自己不画）。 空串（池子空）时弹窗回落到真话，
  // 所以字幕永远不会没有内容。
  const line = lineId ? renderLine(t(lineId), vars) : null;

  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const buttonRef = React.useRef<HTMLButtonElement | null>(null);
  // Anchored popup mechanics, exactly as the host meter uses them.  Both hooks are
  // called on every render; only their input differs when the primitives are missing.
  const rootRef = React.useRef<Element | null>(null);
  const panelRef = React.useRef<HTMLElement | null>(null);
  const anchoredPosition = useAnchoredPosition || NO_ANCHORED_POSITION;
  const dismissOnOutside = useDismissOnOutsidePointer || NO_DISMISS;
  const position = POPUP_OK
    ? anchoredPosition({ open, anchorRef: rootRef, panelRef, side: 'top', gap: 8, margin: 12 })
    : null;
  dismissOnOutside(rootRef, open, setOpen, panelRef);
  React.useEffect(() => {
    if (!POPUP_OK || !open) return;
    const onKeyDown = (e: { key: string }) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      // Escape离场：焦点还给触发它的那颗按钮，键盘用户不会掉到页面顶部。
      if (buttonRef.current) buttonRef.current.focus();
    };
    document.addEventListener('keydown', onKeyDown as unknown as EventListener);
    return () => document.removeEventListener('keydown', onKeyDown as unknown as EventListener);
  }, [open]);

  function onClick() {
    if (POPUP_OK) { setOpen(!open); return; }
    react('petted');
  }
  function onWake() { if (state === 'sleep') react('woken'); }

  // ① the status: the tooltip, the accessible name, and — through the one live
  //     region below — the announcement.  Only the fallback category needs the
  //     tool's own name: every named category has a status label of its own
  //     ("在读文件…"), which is the more honest thing to say.
  //
  //     The live region lives HERE, not in the popup: the dock is always mounted,
  //     so a state change is announced once whether or not the popup is open (it
  //     used to be announced only while the popup happened to be open).  The
  //     rotating LINE never enters it.
  const named = face === 'tool' && toolName;
  const status = named ? t('toolNamed', { name: toolName }) : t(face);
  const pill = (STATES[state] && STATES[state].pill) || '';

  const buttonProps: Record<string, unknown> = {
    type: 'button',
    ref: buttonRef,
    className: 'status-pet-pill' + pill,
    'aria-label': status,
    onClick,
    onMouseEnter: onWake,
    onFocus: onWake,
  };
  if (POPUP_OK) {
    buttonProps['aria-haspopup'] = 'dialog';
    buttonProps['aria-expanded'] = open ? 'true' : 'false';
  }
  if (!Tooltip) buttonProps.title = status;

  // ② the line: **not drawn here any more.**  It used to be a fixed-width box beside
  // the pet with a 关闭/左侧/右侧 setting; the status bar is now animation only, and
  // the line is read on the device (the popup caption, handed the same string below).
  // It is still rendered with the REAL context and still hidden from assistive tech
  // where it matters: the button already announces the truth through the one live
  // region below, and a string that changes on a timer must never be a live region.
  const pet = h(PetCanvas, {
    source: ACTIVE_SOURCE,
    state: face,
    zoom: residentZoom,
    scale: 1,
    // 1:8（裁完是 1:6）是一次重采样，不是像素级缩放：这么小的画上最近邻只会碎成噪点。
    smooth: residentBody,
    interactive: false,
    lead: true,
    onAction: setActionId,
  });
  // 20×20 的窗：盒子自己的尺寸是**显式**的（画布被绝对定位、不占流），露出来的是它
  // 正中那 3/4；`.status-pet-resident>canvas` 负责把画布居中。
  const windowBox = h('span', {
    className: 'status-pet-resident',
    style: { width: boxPx + 'px', height: boxPx + 'px' },
  }, pet);
  const button = h('button', buttonProps, windowBox);

  const anchor = h('span', { ref: rootRef, className: 'status-pet-anchor' },
    Tooltip ? h(Tooltip, { label: status, side: 'top', delayMs: 0, disabled: open }, button) : button,
    // The truth, announced once per state change.  Visually hidden, always mounted,
    // and separate from the rotating line (a timer-driven line must never be live).
    h('span', { className: 'status-pet-sr', role: 'status' }, status)
  );

  return h(React.Fragment, null,
    h('style', null, THEME),
    anchor,
    open && POPUP_OK && createPortal
      ? createPortal(h(DockPopup, {
          panelRef,
          position,
          state,
          status,
          line,
          // 此刻在演的动作 id：dock 为了挑台词音区已经知道它，弹窗的状态页就用它说
          // "在演什么" —— 不新开一条读动作的路径，屏上和 dock 说的永远是同一个动作。
          actionId,
          t,
          // Petting in the popup pets the DOCK too, so the animation and the
          // caption change in the same tick (the dock draws no text any more).
          onPet: () => react('petted'),
        }), document.body as unknown as Element)
      : null
  );
}
