// The click popup (Peek layer): the pet's little device — a Tamagotchi, in
// function rather than in silhouette.
//
// It is still the same anchored panel portal-ed to document.body by the dock
// pill, with the same three rules it always had:
//
//   · it shows THE SAME animation the dock is playing (`follow`), so the big
//     picture is not a second, independently rolled pet;
//   · it shows THE SAME LINE (`props.line`, handed down), so the two cannot
//     drift — there is no second rotation here;
//   · `props.status` is the TRUTH and only NAMES the dialog (the dock's always-
//     mounted live region does the announcing).
//
// What is new is a **screen with pages and three keys**, i.e. the mechanism of a
// virtual pet rather than a decoration that happens to look like one:
//
//   A 抚摸  → the petting reaction + the mood meter up (view/dock/care.ts)
//   B 状态  → the LCD flips to the info page: the real status, the action she
//             is playing right now, and both meters.  Nothing invented.
//   C 喂食  → she eats (a real `chi-*` action out of her own library) and the
//             tummy meter goes up.
//
// The two meters are the pet's OWN condition (饱食 / 心情) and are deliberately
// kept off the status page's job: the truth about the agent is `props.status`,
// the LCD's condition bars are about her.  Feeding is also the one moment the
// LCD stops mirroring the dock (a 2.2 s local animation) and then hands the
// take straight back — the caption never changes, because the dock still owns
// the line.
//
// And she **walks**: `behavior/roam.ts` decides where she is on the ground,
// `platform/roam.ts` writes that as a transform, and while her legs are moving
// the LCD plays one of her own walk actions instead of mirroring the dock
// (exactly the deal feeding makes).  She is held in place — not re-centred —
// while a reaction plays, while she eats, on the info page and while the dock
// says she is asleep, so petting her in the middle of a walk stops her where
// she stands and she carries on from there.  `prefers-reduced-motion` keeps her
// in the middle: that is the one switch that turns the walk off entirely.
//
// Geometry: the screen is the fixed-width line box plus a bezel, so the panel
// keeps the width it always had, and the pet inside shrinks (LCD_ZOOM) to make
// room for the meter row, the info page and the keys.

import { React, h } from '../../platform/deps.ts';
import { LCD_ZOOM } from '../../skin/geometry.ts';
import { POPUP_LINE_W } from '../../platform/theme.ts';
import { bestSkin, onSkinChange } from '../../skin/session.ts';
import { documentOf } from '../../skin/documents.ts';
import { actionById } from '../../skin/library.ts';
import { walkActionFor } from '../../skin/walk.ts';
import { translatorOrFallback } from '../../labels/index.ts';
import type { Translator } from '../../labels/index.ts';
import type { SkinSource } from '../pet-canvas.ts';
import { useReaction } from '../reaction.ts';
import { useReducedMotion } from '../reduce-motion.ts';
import { useLineScroll } from '../line-scroll.ts';
import { PetCanvas } from '../pet-canvas.ts';
import { startRoam } from '../../platform/roam.ts';
import type { RoamHandle } from '../../platform/roam.ts';
import { CARE, eatActionFor, noteFed, notePetted, readCare } from './care.ts';

/** Module-level so its identity is stable (see pet-canvas.ts). */
const BEST_SOURCE: SkinSource = { kind: 'best' };

/** 喂食动作演多久：吃的循环普遍 1.5~2.5s，这段刚好够看完一口。 到点把 take 交回
 *  给 dock —— 弹窗重新镜像 dock 那一帧，中间不留一个自己的播放器。 */
const FEED_MS = 2200;

/** 三颗键，A 在左：顺序固定，肌肉记忆才立得住。 */
const KEYS = [
  { id: 'pet', letter: 'A', label: 'tama.key.pet' },
  { id: 'status', letter: 'B', label: 'tama.key.status' },
  { id: 'feed', letter: 'C', label: 'tama.key.feed' },
] as const;

type TamaKey = (typeof KEYS)[number]['id'];
type TamaPage = 'pet' | 'status';

/** 一条仪表：标签 + 轨道 + 填充。 纯函数（不是组件），元素树因此是平的。 */
function meter(label: string, value: number, low: string, isLow: boolean) {
  const pct = Math.round(value);
  return h('span', {
    className: 'status-pet-tama-meter' + (isLow ? ' low' : ''),
    role: 'img',
    'aria-label': label + ' ' + pct + '%',
    title: low,
  },
    h('span', { className: 'status-pet-tama-meter-label' }, label),
    h('span', { className: 'status-pet-tama-meter-track' },
      h('i', { className: 'status-pet-tama-meter-fill', style: { width: pct + '%' } }))
  );
}

export function DockPopup(props: {
  panelRef: unknown;
  position: Record<string, unknown> | null;
  /** The status truth: the dialog's accessible name (announced by the dock). */
  status: string;
  /** The dock's current line.  null (an empty pool) falls back to the truth. */
  line?: string | null;
  state?: string;
  /** 此刻在演的动作 id —— dock 为了挑台词音区已经知道它了，顺手带下来，状态页就能
   *  说"在演什么"，而不是新开一条读动作的路径。 */
  actionId?: string | null;
  t?: Translator;
  /** Report a pet up to the dock, which owns the line and the animation. */
  onPet?: () => void;
}) {
  const t = translatorOrFallback(props.t);
  const { reaction, react } = useReaction();

  // Keyboard users land inside the panel when it opens: the dialog itself is
  // focusable (tabIndex -1) and takes focus on mount.  Closing never moves focus
  // back by force — an outside click must keep the focus the user aimed at.
  const panelRef = props.panelRef as { current: HTMLElement | null } | undefined;
  React.useEffect(() => {
    const node = panelRef ? panelRef.current : null;
    if (node && typeof node.focus === 'function') node.focus();
  }, []);

  // ── 换皮（或换分配）要重算两样东西：液晶的缩放，和"吃"该演哪个动作 ──
  // 订阅的是那一个 skin-changed 事件（同标签页写盘、跨标签页、artwork chunk 落地
  // 都走它），所以这里不会每帧重算，也不会在换皮后继续用旧皮肤的吃动作。
  const [skinRev, setSkinRev] = React.useState(0);
  React.useEffect(() => onSkinChange(() => setSkinRev((rev) => rev + 1)), []);

  const skin = bestSkin();
  // 全身那一张画按 1:4 → 32 CSS px 的画 —— 只有一张脸了，没有退路。
  const lcdZoom = LCD_ZOOM;
  const eatId = eatActionFor(skin.name);
  // 走路动作也来自她自己的库；没有迈腿动作的皮肤就不走（见 skin/walk.ts）。
  // `skinRev` 是依赖：artwork chunk 落地时皮肤**名字**没变，但库从空变成了有。
  const walkId = React.useMemo(() => walkActionFor(skin.name), [skin.name, skinRev]);

  // ── 仪表：按分钟动，所以不需要每帧算 ──
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CARE.tickMs);
    return () => clearInterval(timer);
  }, []);
  const meters = readCare(now);

  // ── 一页纸：宠物页（默认）和信息页 ──
  const [page, setPage] = React.useState<TamaPage>('pet');

  // ── 喂食：一段有开始有结束的本地动画 ──
  // 时间戳是"正在吃"的唯一真相：非 null 就切到吃动作 + 食物，到点自己收。
  const [feedAt, setFeedAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (feedAt === null) return;
    const timer = setTimeout(() => setFeedAt(null), FEED_MS);
    return () => clearTimeout(timer);
  }, [feedAt]);
  const feeding = feedAt !== null && eatId !== null;

  // ── 走路：位置每帧由 platform/roam.ts 写进 transform，这里只管"什么时候允许走" ──
  // 舞台和宠物是两层：舞台是量宽度的盒子，宠物那一层才是被位移的元素（它包着画布，
  // 而画布的 style 归 platform/surface.ts 管 —— 别去和它抢 transform）。
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const roamRef = React.useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  // 「腿在动」由驱动的回调报告（翻转才回调，不是每帧）—— 它同时决定画布演谁。
  const [walking, setWalking] = React.useState(false);

  // 什么时候**允许**走：睡着的宠物不该在屏上巡逻；信息页上她已经藏起来了（位置还在
  // 继续跑的话，翻回来她会出现在别处）；喂食和抚摸反应都要她站定。 这些全都只是
  // **暂停**而不是重置 —— 驱动保留她此刻站的地方（见 platform/roam.ts）。
  const roamActive = page === 'pet' && !feeding && !reaction
    && walkId !== null && props.state !== 'sleep';
  const roamHold = React.useRef(true);
  /** 驱动的唤醒器（可调用的 disposer + `wake()`）：暂停翻转时用。 存 ref 而不是
   *  state —— 它一辈子不变，进 state 只会多一次重渲染。 */
  const roamWakeRef = React.useRef<RoamHandle | null>(null);
  const useIsoLayoutEffect = React.useLayoutEffect || React.useEffect;
  // 布局 effect：必须在下面那个（被动）effect 启动驱动之前就把暂停状态写进去，否则
  // 挂载的那一帧她会先走一步。 翻转时还要**立刻唤醒**驱动：限期调度在她暂停期间
  // 把下一次唤醒排到了几百毫秒之后（`PAUSED_CHECK_MS`），不唤醒的话取消暂停这一下
  // 没人听见 —— 视觉上就是"摸完她站在原地发呆"。 这里只写 ref + wake()，**不做任何
  // 布局读**（读 clientWidth 会强制同步排版，正是驱动层刻意避开的东西）。
  useIsoLayoutEffect(() => {
    roamHold.current = !roamActive;
    const handle = roamWakeRef.current;
    if (handle) handle.wake();
  }, [roamActive]);

  // 驱动只随（走路动作 id / 缩放）重建：暂停状态走上面的 ref，所以被摸一下不会把她
  // 的位置推倒重来。 lcdZoom 变 = 画布的 CSS 尺寸变 = 可走范围变，所以它要重建。
  React.useEffect(() => {
    const element = roamRef.current;
    if (!walkId || !element) return;
    const handle = startRoam({
      element,
      container: stageRef.current,
      reduced,
      hold: roamHold,
      onWalking: setWalking,
    });
    roamWakeRef.current = handle;
    return () => {
      // 先摘 ref 再拆：拆的过程中（report(false)）她不该被当成"还活着"的驱动。
      roamWakeRef.current = null;
      handle();
    };
  }, [walkId, lcdZoom, reduced]);

  // 走路的这几十秒里，液晶演她自己的走路动作，而不是镜像 dock —— 跑起来的人不会同时
  // 在原地"待机呼吸"。 这和喂食是同一种交易：一段本地动画（这里是本地**位移**）结束
  // 就把 take 交回给 dock，dock 仍然独占台词。
  const walkSource: SkinSource | null = walking && roamActive && walkId
    ? { kind: 'action', skin: skin.name, actionId: walkId }
    : null;

  const caption = props.line || props.status;
  // 字幕也是固定宽度 + 溢出滚动（和 dock 的台词同一套）：面板锚在宠物上，字幕每
  // 一拍长短不一的话，面板会跟着一胀一缩。 框宽仍是 CSS 里的 `POPUP_LINE_W`，
  // 液晶的宽度由它加上边框决定 —— 两边各写一遍就会在改宽度时悄悄错开。
  const scroll = useLineScroll<HTMLDivElement>(caption, POPUP_LINE_W);

  // 状态页第二行：此刻在演的动作叫什么。 动作名在 catalog 里（冻结数据），按 id 查
  // 一次就够；查不到（皮肤里没有这个动作了）就老实说"此刻没有动作"。
  const actionName = React.useMemo(() => {
    if (!props.actionId) return null;
    const art = documentOf(skin.name);
    const action = art ? actionById(art, props.actionId) : undefined;
    return action ? action.name : null;
  }, [props.actionId, skin.name]);

  function pet() {
    const at = Date.now();
    react('petted');
    setNow(at);
    notePetted(at);
    if (props.onPet) props.onPet();
  }

  function onKey(id: TamaKey, e: { stopPropagation: () => void }) {
    // 面板自己就是一颗"摸她"的大按钮（连空白处也算）：按键如果不截住冒泡，B 和 C
    // 就会顺手摸一下，状态页一翻开就跳成害羞。
    e.stopPropagation();
    if (id === 'pet') {
      if (page === 'status') setPage('pet');
      pet();
      return;
    }
    if (id === 'status') {
      setPage((current) => (current === 'status' ? 'pet' : 'status'));
      return;
    }
    const at = Date.now();
    setNow(at);
    setPage('pet');
    // 先记饱食、再开动画：写盘会广播 skin-changed，这个弹窗因此立刻重渲染一次，
    // 仪表和食物是同一帧出现的。
    noteFed(at);
    if (eatId) setFeedAt(at);
  }

  function onPanelClick() {
    pet();
  }

  const hud = h('div', { className: 'status-pet-tama-hud' },
    meter(t('tama.meter.full'), meters.full, t('tama.hungry'), meters.hungry),
    meter(t('tama.meter.joy'), meters.joy, t('tama.lonely'), meters.lonely)
  );

  const stage = h('div', {
    ref: stageRef,
    className: 'status-pet-tama-stage' + (page === 'status' ? ' info' : ''),
  },
    // 宠物包一层：信息页翻开时只是把它**藏起来**（`visibility`），不卸载 —— 卸载会
    // 重绑 surface、把动画从头开始，回到宠物页还得等一拍才跟上 dock。
    h('div', { className: 'status-pet-tama-petwrap' + (page === 'status' ? ' hidden' : '') },
      // 再包一层给走路：位移写的 `transform` 归它独占，画布自己的 width/height 归
      // surface 管，两层互不打架。
      h('div', { ref: roamRef, className: 'status-pet-tama-roam' },
        h(PetCanvas, {
          source: feeding
            ? { kind: 'action', skin: skin.name, actionId: eatId } as SkinSource
            : walkSource || BEST_SOURCE,
          state: props.state,
          follow: !feeding && !walkSource,
          reaction: (!feeding && reaction) || undefined,
          zoom: lcdZoom,
          interactive: false,
          className: 'status-pet-tama-pet',
        }))),
    feeding ? h('span', { className: 'status-pet-tama-food', 'aria-hidden': 'true' }) : null,
    !feeding && reaction === 'petted'
      ? h('span', { className: 'status-pet-tama-hearts', 'aria-hidden': 'true' },
          h('i', { key: 'a' }), h('i', { key: 'b' }), h('i', { key: 'c' }))
      : null,
    page === 'status'
      ? h('div', { className: 'status-pet-tama-info' },
          h('div', { className: 'status-pet-tama-truth' }, props.status),
          h('div', { className: 'status-pet-tama-playing' },
            actionName ? t('tama.playing', { name: actionName }) : t('tama.playingNone')))
      : null
  );

  const keys = h('div', { className: 'status-pet-tama-keys' },
    ...KEYS.map((key) => {
      const label = t(key.label);
      const keyProps: Record<string, unknown> = {
        key: key.id,
        type: 'button',
        className: 'status-pet-tama-key'
          + (key.id === 'status' && page === 'status' ? ' active' : ''),
        'aria-label': label,
        title: label,
        onClick: (e: { stopPropagation: () => void }) => onKey(key.id, e),
      };
      // B 是一颗开关（信息页开着/关着），所以它报的是按下状态，不是弹出。
      if (key.id === 'status') keyProps['aria-pressed'] = page === 'status' ? 'true' : 'false';
      return h('button', keyProps,
        h('span', { className: 'status-pet-tama-key-letter', 'aria-hidden': 'true' }, key.letter),
        h('span', { className: 'status-pet-tama-key-label' }, label));
    })
  );

  return h('div', {
    ref: props.panelRef,
    className: 'status-pet-popup',
    role: 'dialog',
    'aria-modal': 'true',
    tabIndex: -1,
    'aria-label': props.status,
    style: props.position ? props.position : { visibility: 'hidden', left: 0, top: 0 },
    onClick: onPanelClick,
  },
    h('div', { className: 'status-pet-tama' },
      h('div', { className: 'status-pet-tama-screen' },
        hud,
        stage,
        h('div', { ref: scroll.boxRef, className: 'status-pet-popup-title' },
          h('span', {
            key: scroll.runKey,
            ref: scroll.runRef,
            className: 'status-pet-line-run' + (scroll.scrolling ? ' scrolling' : ''),
            style: scroll.style || undefined,
          }, caption))
      ),
      keys
    )
  );
}
