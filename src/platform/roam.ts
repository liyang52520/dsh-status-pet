// 走路的**驱动层**：把 behavior/roam.ts 算出来的位置写成一个 transform。
//
// 它是弹窗里那台小机器上唯一碰 DOM 的"位移"代码，所以三条纪律和 platform 其余部分
// 一致：
//
//   1. **共用一帧**。 不新开 rAF —— 注册到 platform/clock.ts 的那个共享 ticker 上，
//      于是她和每个宠物画布共用一帧，隐藏标签页一起停。
//   2. **写之前先比**。 位置按整数 CSS px 落地（`image-rendering:pixelated` 的像素
//      画，半像素位移会糊成两层），同一个像素不重写 style —— 站着的时候每帧零开销。
//   3. **宽度量一次，不每帧量**。 布局读（clientWidth / offsetWidth）会强制同步排版；
//      可走范围是"舞台宽 − 宠物宽"，只在挂载时量和容器真的改尺寸时重量（ResizeObserver
//      有就用；旧宿主没有就只量一次 —— 那种情况下窗口改宽会让她贴着旧边界走，不至于
//      出错，只是少了那一点自适应）。
//
// `hold` 与 `reduced` 是两条**暂停**：抚摸反应、信息页（她藏起来了）和睡着时，
// 弹窗把 hold 置真 —— 驱动不再推进位置，但**保留她此刻站的地方**。 这一点是有意的：
// 一被摸就弹回屏幕正中，比不动还假；被摸完她从原地接着走，才是同一只宠物。
// reduced-motion 更彻底：一辈子站在正中，走都不走。

import { addTicker } from './clock.ts';
import type { Waker } from '../player/scheduler.ts';
import { ROAM, createRoam, mirrorForFacing, roamWalkable, stepRoam } from '../behavior/roam.ts';
import type { RoamState } from '../behavior/roam.ts';

/** 走路时贴着一帧走（位移要连续）；站着时按状态机的 `until` 精确睡到下一段。 */
const WALK_TICK_MS = 16;
/** 暂停/走不动时的兜底轮询：这不是节奏，是「万一没人 wake 我」的上限。 走路本身
 *  在她站着的时候是**零**唤醒的 —— 只有被暂停（信息页、抚摸、睡着）或舞台还
 *  没量到宽度时才会走这条。 */
const PAUSED_CHECK_MS = 400;

export interface RoamOptions {
  /** 被移动的那一层（宠物外面包的那一层）。 它的 `transform` 由这里独占。 */
  element: HTMLElement;
  /** 她来回走的那块盒子（液晶舞台）。 可走范围 = 它的内容宽 − 宠物宽。 */
  container: HTMLElement | null;
  /** 共享的 reduced-motion 答案（view/reduce-motion.ts 的那个 ref）。 */
  reduced: { current: boolean };
  /** 暂停：位置冻结在原地，也不报"在走"。 */
  hold?: { current: boolean };
  /** 随机源，注入是为了可测。 默认 Math.random。 */
  random?: () => number;
  /** 「腿在动」翻转时回调 —— 不是每帧。 弹窗据此换成走路动作。 */
  onWalking?: (walking: boolean) => void;
}

/** `startRoam` 的返回值：可调用的 disposer + `wake()`（暂停状态翻转时用）。 */
export type RoamHandle = Waker;

/** 开始走。 返回 RoamHandle（可调用 disposer + `wake()`）：移除 ticker、断开观察、
 *  transform 留在原地。 */
export function startRoam(opts: RoamOptions): RoamHandle {
  const element = opts.element;
  const random = opts.random || Math.random;
  const hold = opts.hold;

  /** 可走范围，px。 挂载时量一次 —— 之后只在容器真的改尺寸时重量。 */
  let span = measure();

  const state: RoamState = createRoam(nowMs(), span, random);

  /** 上一次写进 style 的值：同一个像素就不碰 DOM。 朝向也要比 —— 站在同一个像素
   *  上转身同样是一次要写的改动。 */
  let drawnX = Number.NaN;
  let drawnMirror = false;
  let walking = false;

  function measure(): number {
    const container = opts.container;
    const boxW = container ? container.clientWidth : 0;
    const petW = element.offsetWidth || 0;
    const value = boxW - petW;
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  /** 重量一次可走范围。 从"量不到"变成"量到了"（首帧面板还没被 anchors 摆好、
   *  但 width 已经是 0 的那一瞬）时把她放回正中：否则 x 会停在挂载时那个 0 上，
   *  一睁眼就贴着左缘。 */
  function remeasure(): number {
    const next = measure();
    if (next !== span && !roamWalkable(span) && roamWalkable(next)) state.x = next / 2;
    span = next;
    return span;
  }

  function nowMs(): number {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  function apply(x: number, mirror: boolean): void {
    // x 是"左缘离可走范围左端多远"（0..span），而元素是被 `justify-content:center`
    // 摆在正中的，左缘本来就在 span/2 —— 所以要减掉它。 减完 0 落在正中、−span/2
    // 贴着左缘、+span/2 贴着右缘。 位置取整（像素画半像素位移会糊），且和 span 一起
    // 参与"写没写过"的比较：窗口改宽时 span 变了，位移也得跟着重写。
    const px = Math.round(x - span / 2);
    if (px === drawnX && mirror === drawnMirror) return;
    drawnX = px;
    drawnMirror = mirror;
    element.style.transform = mirror ? 'translateX(' + px + 'px) scaleX(-1)' : 'translateX(' + px + 'px)';
  }

  function report(next: boolean): void {
    if (next === walking) return;
    walking = next;
    if (opts.onWalking) opts.onWalking(next);
  }

  /** 把她放回正中（状态机 + transform 一起）。 */
  function center(): void {
    if (state.phase === 'walk' || state.x !== span / 2) {
      state.phase = 'rest';
      state.x = span / 2;
      state.target = state.x;
      state.until = nowMs() + ROAM.wakeRestMs[0];
    }
    apply(span / 2, false);
  }

  function tick(now: number): number {
    if (opts.reduced.current) {
      // 减少动态：她站在正中，一步不走。 位置回到 0（= 居中）。 状态机的坐标也要
      // 一起归中 —— 只挪 transform 的话，用户在系统设置里把"减少动态"关掉，她会从
      // 正中**直接跳回**原来站的地方。
      center();
      report(false);
      return PAUSED_CHECK_MS;
    }
    if (hold && hold.current) {
      // 暂停：位置不动，姿势留在原地 —— 见文件头。
      report(false);
      return PAUSED_CHECK_MS;
    }
    const pose = stepRoam(state, { now, span, random });
    // 素材朝左，向右走才镜像 —— 见 behavior/roam.ts 的 mirrorForFacing。
    apply(pose.x, mirrorForFacing(pose.facing));
    report(pose.walking);
    // 下一次唤醒：腿在动就贴着帧；站着就精确睡到这段休息结束；舞台还没量到宽度
    // （可走范围为 0）就慢查一次 —— ResizeObserver 会给更快的唤醒。
    if (pose.walking) return WALK_TICK_MS;
    if (!roamWalkable(span)) return PAUSED_CHECK_MS;
    const wait = state.until - now;
    return wait > 0 ? wait : 0;
  }

  const off = addTicker(tick);

  let observer: { observe: (target: Element) => void; disconnect: () => void } | null = null;
  if (opts.container && typeof ResizeObserver !== 'undefined') {
    try {
      observer = new ResizeObserver(() => {
        // 宽度变了 = 可走范围变了：不光要重量，还要**马上醒过来**，否则限期调度
        // 会让她在旧范围上继续睡到下一次自己该醒的时候。
        remeasure();
        off.wake();
      });
      observer.observe(opts.container);
    } catch {
      // 某些宿主会在这里抛（假的 ResizeObserver）：退化回"只量一次"。
      observer = null;
    }
  }

  const handle = (() => {
    off();
    if (observer) observer.disconnect();
    // transform 刻意**不清掉**：她停在哪儿，就从哪儿接着。 清掉会让她在被摸、
    // 被喂的那一瞬间弹回正中。
    report(false);
  }) as RoamHandle;
  handle.wake = () => off.wake();
  return handle;
}
