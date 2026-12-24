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
//   A 抚摸  → the petting reaction (the petted animation + hearts), reported
//             back to the dock so the animation and the caption stay in step
//   B 状态  → the LCD flips to the info page: the real status and the action
//             she is playing right now.  Nothing invented.
//   C 游戏  → 原版完整 Super Mario Bros 复刻（FullScreenMario，MIT）：32 关地图、
//             板栗仔/乌龟/食人花/炮弹、蘑菇/火焰花/无敌星/金币、大小形态与火球、分数/
//             生命/倒计时全部原版；屏幕放大到 560×464 保证人物和场景比例。 只把主角换成
//             当前皮肤的鲸鱼娘（src/platform/fullscreen-mario.ts）。
//
// There are no care meters: 饱食 / 心情 were taken off the device, and feeding
// (which lived on the 饱食 bar) went with them.  Petting is the one interaction
// the toy keeps, and it changes nothing but the animation — there is no level
// to raise, no decay to race.
//
// And she **walks**: `behavior/roam.ts` decides where she is on the ground,
// `platform/roam.ts` writes that as a transform, and while her legs are moving
// the LCD plays one of her own walk actions instead of mirroring the dock.
// She is held in place — not re-centred — while a reaction plays, on the info
// page and while the dock says she is asleep, so petting her in the middle of a
// walk stops her where she stands and she carries on from there.
// `prefers-reduced-motion` keeps her in the middle: that is the one switch that
// turns the walk off entirely.
//
// Geometry: the screen is the fixed-width line box plus a bezel, so the panel
// keeps the width it always had, and the pet inside shrinks (LCD_ZOOM) to make
// room for the info page, the game and the keys.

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
import { SkyLayer } from './sky.ts';
import { KEY_LEFT, KEY_RIGHT, KEY_SPACE, startMarioGame } from '../../platform/fullscreen-mario.ts';
import type { MarioGameHandle } from '../../platform/fullscreen-mario.ts';

/** Module-level so its identity is stable (see pet-canvas.ts). */
const BEST_SOURCE: SkinSource = { kind: 'best' };

/** 三颗键，A 在左：顺序固定，肌肉记忆才立得住。 */
const KEYS = [
  { id: 'pet', letter: 'A', label: 'tama.key.pet' },
  { id: 'status', letter: 'B', label: 'tama.key.status' },
  { id: 'game', letter: 'C', label: 'tama.key.game' },
] as const;

type TamaKey = (typeof KEYS)[number]['id'];
/** 三页：宠物页、信息页、游戏页。 三颗键各对应一页（A 是"回宠物页 + 摸她"）。 */
type TamaPage = 'pet' | 'status' | 'game';

export function DockPopup(props: {
  panelRef: unknown;
  /** Inline `left`/`top` in viewport px, from `useAnchoredPanel`; `null` until the
   *  first measurement, when the panel renders itself hidden (never at 0,0). */
  position: { left: string; top: string } | null;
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
  const reduced = useReducedMotion();

  // Keyboard users land inside the panel when it opens: the dialog itself is
  // focusable (tabIndex -1) and takes focus on mount.  Closing never moves focus
  // back by force — an outside click must keep the focus the user aimed at.
  const panelRef = props.panelRef as { current: HTMLElement | null } | undefined;
  React.useEffect(() => {
    const node = panelRef ? panelRef.current : null;
    if (node && typeof node.focus === 'function') node.focus();
  }, []);

  // ── 换皮（或换分配）要重算走路动作：它来自她自己的库 ──
  // 订阅的是那一个 skin-changed 事件（同标签页写盘、跨标签页、artwork chunk 落地
  // 都走它），所以这里不会每帧重算，也不会在换皮后继续用旧皮肤的走路动作。
  const [skinRev, setSkinRev] = React.useState(0);
  React.useEffect(() => onSkinChange(() => setSkinRev((rev) => rev + 1)), []);

  const skin = bestSkin();
  // 全身那一张画按 1:4 → 32 CSS px 的画 —— 只有一张脸了，没有退路。
  const lcdZoom = LCD_ZOOM;
  // 走路动作也来自她自己的库；没有迈腿动作的皮肤就不走（见 skin/walk.ts）。
  // `skinRev` 是依赖：artwork chunk 落地时皮肤**名字**没变，但库从空变成了有。
  const walkId = React.useMemo(() => walkActionFor(skin.name), [skin.name, skinRev]);

  // ── 一页纸：宠物页（默认）、信息页、游戏页 ──
  const [page, setPage] = React.useState<TamaPage>('pet');

  // 舞台：量宽度的盒子（走路用它算可走范围，游戏用它算逻辑宽度）。 它自己在下面渲染，
  // 但两个驱动都只在这一层闭包里用它，所以先声明。
  const stageRef = React.useRef<HTMLDivElement | null>(null);

  // ── 游戏：完整 FullScreenMario（32 关）自适应 560×464 大窗；只把主角换成鲸鱼娘 ──
  const gameHostRef = React.useRef<HTMLDivElement | null>(null);
  const gameHandleRef = React.useRef<MarioGameHandle | null>(null);
  const [gameLoading, setGameLoading] = React.useState(false);
  const [gameError, setGameError] = React.useState(false);

  // 游戏页才挂驱动。 翻走就整个销毁（chunk 已缓存，下次秒开），回来从 1-1 重开。
  React.useEffect(() => {
    if (page !== 'game') return;
    const host = gameHostRef.current;
    if (!host) return;
    let cancelled = false;
    setGameLoading(true);
    setGameError(false);
    startMarioGame({ container: host, heroArt: documentOf(skin.name) })
      .then((handle) => {
        if (cancelled) {
          handle.destroy();
          return;
        }
        gameHandleRef.current = handle;
        setGameLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setGameLoading(false);
        setGameError(true);
        try {
          if (typeof console !== 'undefined' && console.warn) {
            console.warn('[status-pet] the full Mario game did not start', err);
          }
        } catch {
          // ignore
        }
      });
    return () => {
      cancelled = true;
      const handle = gameHandleRef.current;
      gameHandleRef.current = null;
      if (handle) handle.destroy();
    };
  }, [page, skin.name]);

  function gameKey(code: number, down: boolean) {
    const handle = gameHandleRef.current;
    if (handle) handle.key(code, down);
  }

  // ── 走路：位置每帧由 platform/roam.ts 写进 transform，这里只管"什么时候允许走" ──
  // 舞台和宠物是两层：舞台是量宽度的盒子，宠物那一层才是被位移的元素（它包着画布，
  // 而画布的 style 归 platform/surface.ts 管 —— 别去和它抢 transform）。
  const roamRef = React.useRef<HTMLDivElement | null>(null);
  // 「腿在动」由驱动的回调报告（翻转才回调，不是每帧）—— 它同时决定画布演谁。
  const [walking, setWalking] = React.useState(false);

  // 什么时候**允许**走：睡着的宠物不该在屏上巡逻；信息页上她已经藏起来了（位置还在
  // 继续跑的话，翻回来她会出现在别处）；抚摸反应要她站定。 这些全都只是
  // **暂停**而不是重置 —— 驱动保留她此刻站的地方（见 platform/roam.ts）。
  const roamActive = page === 'pet' && !reaction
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
  // 在原地"待机呼吸"。 这段本地**位移**结束就把 take 交回给 dock，dock 仍然独占台词。
  // `loop`：迈步循环在走路期间首尾相接地一直演（不进中性停顿），否则每 0.88 s 就会
  // 停在原地一拍、人却还在位移 —— 那就是"滑行"。
  const walkSource: SkinSource | null = walking && roamActive && walkId
    ? { kind: 'action', skin: skin.name, actionId: walkId, loop: true }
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
    react('petted');
    if (props.onPet) props.onPet();
  }

  function onKey(id: TamaKey, e: { stopPropagation: () => void }) {
    // 面板自己就是一颗"摸她"的大按钮（连空白处也算）：按键如果不截住冒泡，B 和 C
    // 就会顺手摸一下，状态页一翻开就跳成害羞。
    e.stopPropagation();
    if (id === 'pet') {
      // A 永远是"回到宠物页 + 摸她"：从信息页或游戏页回来都走这条路，否则爱心会飘在
      // 游戏画面上。
      if (page !== 'pet') setPage('pet');
      pet();
      return;
    }
    if (id === 'status') {
      setPage((current) => (current === 'status' ? 'pet' : 'status'));
      return;
    }
    // C：游戏页。 再按一次回到宠物页 —— 和 B 一样是开关，只是它管的是一局游戏。
    setPage((current) => (current === 'game' ? 'pet' : 'game'));
  }

  function onPanelClick() {
    // 游戏页上点面板不再是"摸她"：那一下要么落在舞台上（跳），要么落空。 一局正在跑的
    // 时候顺手摸一下，等于把"点屏幕 = 跳"变成两个意思。
    if (page === 'game') return;
    pet();
  }

  // 信息页和游戏页都把宠物**藏起来**（`visibility`，不卸载）：卸载会重绑 surface、把
  // 动画从头开始，回到宠物页还得等一拍才跟上 dock。 两页也都收起那条地面线 —— 信息页
  // 上它只是字后面的噪点，游戏页上它由游戏自己画（画布里的那条基线才是它的地面）。
  const away = page !== 'pet';

  const stage = h('div', {
    ref: stageRef,
    className: 'status-pet-tama-stage' + (away ? ' info' : '')
      + (page === 'game' ? ' game' : ''),
  },
    // 天：太阳、山脊、云 —— 全是 `game/art.ts` 的像素行，和游戏画布上那批云
    // 同一个来源。 它是一条 DOM 层（不是 canvas）：动静都在合成器上，主线程零成本。
    h(SkyLayer),
    h('div', { className: 'status-pet-tama-petwrap' + (away ? ' hidden' : '') },
      // 再包一层给走路：位移写的 `transform` 归它独占，画布自己的 width/height 归
      // surface 管，两层互不打架。
      h('div', { ref: roamRef, className: 'status-pet-tama-roam' },
        h(PetCanvas, {
          source: walkSource || BEST_SOURCE,
          // 走路时动作表只有一个迈步循环，所有状态都解析成同一个动画；把 state 钉住，
          // 免得 dock 那边每换一次状态就把迈步倒回第 0 帧重来。
          state: walkSource ? 'idle' : props.state,
          follow: !walkSource,
          reaction: reaction || undefined,
          zoom: lcdZoom,
          interactive: false,
          className: 'status-pet-tama-pet',
        }))),
    reaction === 'petted'
      ? h('span', { className: 'status-pet-tama-hearts', 'aria-hidden': 'true' },
          h('i', { key: 'a' }), h('i', { key: 'b' }), h('i', { key: 'c' }))
      : null,
    page === 'game'
      ? h('div', {
          className: 'status-pet-tama-game',
          onPointerDown: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
            e.stopPropagation();
            e.preventDefault();
            gameKey(KEY_SPACE, true);
          },
          onPointerUp: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
            e.stopPropagation();
            e.preventDefault();
            gameKey(KEY_SPACE, false);
          },
          onPointerCancel: (e: { stopPropagation: () => void }) => {
            e.stopPropagation();
            gameKey(KEY_SPACE, false);
          },
          onPointerLeave: (e: { stopPropagation: () => void }) => {
            e.stopPropagation();
            gameKey(KEY_SPACE, false);
          },
          role: 'application',
          'aria-label': t('tama.game.label'),
        },
          h('div', { ref: gameHostRef, className: 'status-pet-tama-fsm' }),
          gameLoading
            ? h('span', { className: 'status-pet-tama-fsm-msg' }, t('tama.game.loading'))
            : null,
          gameError
            ? h('span', { className: 'status-pet-tama-fsm-msg' }, t('tama.game.failed'))
            : null,
          // 触屏方向键：桌面用键盘，粗指针设备在舞台下沿给 ◀ ▶ ▲ 三个按钮。
          h('div', { className: 'status-pet-tama-game-pad', 'aria-hidden': 'true' },
            h('button', {
              key: 'left',
              type: 'button',
              className: 'status-pet-tama-game-pad-btn left',
              onPointerDown: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
                e.stopPropagation();
                e.preventDefault();
                gameKey(KEY_LEFT, true);
              },
              onPointerUp: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
                e.stopPropagation();
                e.preventDefault();
                gameKey(KEY_LEFT, false);
              },
              onPointerCancel: (e: { stopPropagation: () => void }) => {
                e.stopPropagation();
                gameKey(KEY_LEFT, false);
              },
              onPointerLeave: (e: { stopPropagation: () => void }) => {
                e.stopPropagation();
                gameKey(KEY_LEFT, false);
              },
            }, '◀'),
            h('button', {
              key: 'right',
              type: 'button',
              className: 'status-pet-tama-game-pad-btn right',
              onPointerDown: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
                e.stopPropagation();
                e.preventDefault();
                gameKey(KEY_RIGHT, true);
              },
              onPointerUp: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
                e.stopPropagation();
                e.preventDefault();
                gameKey(KEY_RIGHT, false);
              },
              onPointerCancel: (e: { stopPropagation: () => void }) => {
                e.stopPropagation();
                gameKey(KEY_RIGHT, false);
              },
              onPointerLeave: (e: { stopPropagation: () => void }) => {
                e.stopPropagation();
                gameKey(KEY_RIGHT, false);
              },
            }, '▶'),
            h('button', {
              key: 'jump',
              type: 'button',
              className: 'status-pet-tama-game-pad-btn jump',
              onPointerDown: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
                e.stopPropagation();
                e.preventDefault();
                gameKey(KEY_SPACE, true);
              },
              onPointerUp: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
                e.stopPropagation();
                e.preventDefault();
                gameKey(KEY_SPACE, false);
              },
              onPointerCancel: (e: { stopPropagation: () => void }) => {
                e.stopPropagation();
                gameKey(KEY_SPACE, false);
              },
              onPointerLeave: (e: { stopPropagation: () => void }) => {
                e.stopPropagation();
                gameKey(KEY_SPACE, false);
              },
            }, '▲'))
        )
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
          + (key.id === page ? ' active' : ''),
        'aria-label': label,
        title: label,
        onClick: (e: { stopPropagation: () => void }) => onKey(key.id, e),
      };
      // B 和 C 都是开关（信息页/游戏页开着/关着），所以它们报的是按下状态，不是弹出。
      if (key.id === 'status' || key.id === 'game') {
        keyProps['aria-pressed'] = page === key.id ? 'true' : 'false';
      }
      return h('button', keyProps,
        h('span', { className: 'status-pet-tama-key-letter', 'aria-hidden': 'true' }, key.letter),
        h('span', { className: 'status-pet-tama-key-label' }, label));
    })
  );

  return h('div', {
    ref: props.panelRef,
    className: 'status-pet-popup' + (page === 'game' ? ' game-open' : ''),
    role: 'dialog',
    'aria-modal': 'true',
    tabIndex: -1,
    'aria-label': props.status,
    style: props.position ? props.position : { visibility: 'hidden', left: 0, top: 0 },
    onClick: onPanelClick,
  },
    h('div', { className: 'status-pet-tama' },
      h('div', { className: 'status-pet-tama-screen' },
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
