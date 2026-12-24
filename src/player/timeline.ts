// 导演：把「状态 + 这一份动作表 + 时间」编成一条连续的表演。
//
// 旧的 reducer 只做一件事：到点换个帧，循环收尾时掷骰子换下个动作。 结果是每个
// 动作都从第 0 帧硬切到第 N−1 帧、再硬切回第 0 帧，跨动作也硬切，状态一变还会
// 立刻从半截姿势跳到新动作的第 0 帧 —— 看起来就是「疯狂切换」。
//
// 现在它多做了三件事，全部仍然**纯逻辑、DOM-free**，可以用手摇时钟单测：
//
//   · **乐句**（player/phrase.ts）：每个动作按源 GIF 原速正向演完 0→…→N−1；
//     乐句后的停顿/换场停在帧 0（源 GIF 的循环起点），不会把动作倒放着演。
//   · **导演**：动作不是一个接一个地随机重掷，而是按音区编成「场景」——同一音区
//     连着演 3–5 个动作，再换主题；近期演过的动作在窗口内不会再被抽到。 一个动作
//     连续演 `minPlays`（+抖动，现为 1–2 遍）遍乐句，中间留一段中性停顿。 于是 107 个动作是
//     一段有主题、有呼吸的连续表演，而不是 107 次切换。
//   · **换场**：新状态要先稳定 `stateSettleMs` 才值得为它换动作（流式输出里
//     think/stream/tool 来回跳不会把她甩成抽搐）。 真要换时，如果此刻不是中性
//     姿势，就先从当前帧按步长**倒回中性帧**（最多 `outroMaxSteps` 步，普通
//     140ms/步，紧急 80ms/步），再开始新状态的第一段乐句。 紧急状态（等你回答 /
//     出错 / 被摸）不等稳定期。
//
// 契约仍然是 `nextChangeMs`：导演知道下一帧边界、下一段停顿的结束、以及待切换
// 状态的稳定期，所以限期时钟（player/scheduler.ts）只在那一刻叫醒它。 这是这套
// 表演能便宜地跑在低配机上的原因。
//
// `stepPlayback` 可以写进调用方提供的 `out` 对象：surface 每个 tick 都调它，逐帧
// 新建一个结果对象是纯粹的 GC 压力。

import { TUNING } from '../behavior/tuning.ts';
import type { Tone } from '../behavior/vocabulary.ts';
import type { ResolvedAnimation, ResolvedFrame } from '../skin/resolve.ts';
import type { AnimationPolicy } from './rotation.ts';
import { playsFor } from './rotation.ts';
import { keyIndexAt, nextKeyDelayMs, phraseOf } from './phrase.ts';
import type { PhraseShape } from './phrase.ts';

/** 需要立刻让用户看见的状态：等你回答、出错、被摸。 它们不等稳定期。 */
const URGENT_STATES = new Set(['approval', 'question', 'planReview', 'error', 'petted', 'woken']);

/** 没有任何动画可演时的占位帧（调用方本应避免，但手摇测试不该崩）。 */
const NO_FRAME: ResolvedFrame = {
  ms: 0,
  dx: 0,
  dy: 0,
  sprite: { w: 0, h: 0, px: new Uint8Array(0), dx: 0, dy: 0 },
};

type PlaybackMode = 'play' | 'rest' | 'outro';

/** 导演的全部状态。 仍然是可变的，因为它要跨 tick 记住「演到哪了」。 */
export interface PlaybackState {
  /** 已经提交、正在演的状态（可能落后于输入：新状态还在稳定期/退场）。 */
  stateName: string;
  /** 当前状态是什么时候提交的。 */
  stateSince: number;
  /** 正在演的那份动画表 —— 属于已提交的状态，不是输入状态的。 退场时要继续
   *  演旧动作，所以不能直接读 `input.animations`。 */
  animations: ResolvedAnimation[];
  /** 当前动作在 `animations` 里的下标。 */
  actionIndex: number;
  /** 当前动作的 id（上报给 dock 挑台词音区）。 */
  actionId: string | null;

  mode: PlaybackMode;
  /** 当前乐句的开始时刻。 */
  phraseStart: number;
  /** 当前乐句（动作的正向一遍形状）。 */
  phrase: PhraseShape | null;

  /** 这一段中性停顿何时结束（mode === 'rest'）。 */
  restUntil: number;
  /** 当前动作还欠几遍乐句（0 = 这一遍演完就换动作）。 */
  playsRemaining: number;
  /** 停顿结束时是否需要重新挑动作（这一遍演完就不再重复）。 */
  needAction: boolean;

  /** 防重窗口：最近演过的动作 key。 */
  recent: string[];
  /** 当前场景的音区，以及还剩几个动作。 */
  sceneTone: Tone | null;
  sceneLeft: number;

  /** 退场（把当前姿势倒回中性帧），然后提交 `targetState`。 */
  outroKeys: number[];
  outroStart: number;
  outroStepMs: number;
  targetState: string;

  /** 输入状态（还没提交）的稳定期计时。 */
  pendingState: string | null;
  pendingSince: number;
}

export function createPlayback(now: number): PlaybackState {
  return {
    stateName: '',
    stateSince: Number.NEGATIVE_INFINITY,
    animations: [],
    actionIndex: -1,
    actionId: null,
    mode: 'rest',
    phraseStart: now,
    phrase: null,
    restUntil: now,
    playsRemaining: 0,
    needAction: false,
    recent: [],
    sceneTone: null,
    sceneLeft: 0,
    outroKeys: [],
    outroStart: 0,
    outroStepMs: 0,
    targetState: '',
    pendingState: null,
    pendingSince: 0,
  };
}

export interface TickInput {
  now: number;
  /** 此刻输入要求的状态（可能还没被导演提交）。 */
  state: string;
  /** 那个状态的动画表 —— 永远非空（idle 兜底是调用方的事）。 */
  animations: ResolvedAnimation[];
  /** 新状态至少稳定这么久才提交（与 TUNING.stateSettleMs 取大）。 */
  minDwellMs: number;
  reduced: boolean;
  policy: AnimationPolicy;
  /** 跟随方镜像 leader 的当前动作 + 帧号；null 表示自己演。 */
  mirror?: { actionId: string; frameIndex: number } | null;
  /** 随机源，注入是为了单测；默认 Math.random。 */
  random?: () => number;
}

export interface TickResult {
  frame: ResolvedFrame;
  /** 此刻**正在演**的状态（不是输入状态：退场期间仍是旧状态）。 */
  state: string;
  /** 此刻动作在动画表里的下标。 */
  animationIndex: number;
  /** 此刻画的是动作的第几帧。 */
  frameIndex: number;
  /** 此刻动作的 id，舞台上报给 dock 用。 */
  actionId: string | null;
  /** 当前乐句的开始时刻。 */
  phraseStart: number;
  /** 距 `input.now` 多久以后画面/上报**可能**变（限期调度的下一次唤醒）。 */
  nextChangeMs: number;
}

function draw(random: () => number): number {
  const value = random();
  // 假随机源可能返回 1（闭区间）；夹到 [0,1) 才不会越界。
  return value >= 0 && value < 1 ? value : 0;
}

function randomInt(random: () => number, lo: number, hi: number): number {
  const span = Math.max(1, Math.floor(hi) - Math.floor(lo) + 1);
  return Math.floor(lo) + Math.floor(draw(random) * span);
}

function settleMsOf(input: TickInput): number {
  return Math.max(TUNING.stateSettleMs, input.minDwellMs || 0);
}

function isUrgent(state: string): boolean {
  return URGENT_STATES.has(state);
}

function actionKeyOf(animation: ResolvedAnimation | undefined, index: number): string {
  return animation && animation.id ? animation.id : '\u0000' + index;
}

function currentAnimation(p: PlaybackState): ResolvedAnimation | null {
  return p.actionIndex >= 0 ? p.animations[p.actionIndex] || null : null;
}

function findAnimationIndex(animations: ResolvedAnimation[], actionId: string): number {
  for (let i = 0; i < animations.length; i++) {
    if (animations[i].id === actionId) return i;
  }
  return -1;
}

/** 动作选择：音区场景 + 近期防重 + 不立刻重复。 */
function chooseAction(p: PlaybackState, input: TickInput): void {
  const animations = p.animations;
  const random = input.random || Math.random;
  const count = animations.length;
  p.needAction = false;

  if (!count) {
    p.actionIndex = -1;
    p.actionId = null;
    p.playsRemaining = 0;
    return;
  }

  if (count === 1) {
    p.actionIndex = 0;
    p.actionId = animations[0].id || null;
    p.playsRemaining = playsFor(input.policy, random) - 1;
    remember(p, actionKeyOf(animations[0], 0));
    return;
  }

  // 按音区分组。 完全没有音区标签（手搭动画）时，整张表就是一个池子。
  const pools = new Map<Tone, number[]>();
  for (let i = 0; i < count; i++) {
    const tone = animations[i].tone;
    if (!tone) continue;
    let pool = pools.get(tone);
    if (!pool) {
      pool = [];
      pools.set(tone, pool);
    }
    pool.push(i);
  }

  let tone: Tone | null = null;
  if (pools.size) {
    if (!p.sceneTone || p.sceneLeft <= 0 || !pools.has(p.sceneTone)) {
      const chosen = pickTone(pools, p.sceneTone, random);
      p.sceneTone = chosen;
      const size = pools.get(chosen)?.length || 1;
      const [lo, hi] = TUNING.sceneActions;
      p.sceneLeft = Math.min(randomInt(random, lo, hi), Math.max(1, size));
    }
    tone = p.sceneTone;
    if (p.sceneLeft > 0) p.sceneLeft--;
  }

  const pool = tone ? (pools.get(tone) || fullPool(count)) : fullPool(count);
  const fresh = pool.filter((index) => !p.recent.includes(actionKeyOf(animations[index], index)));
  let usable = fresh.length ? fresh : pool;
  if (usable.length > 1 && p.actionIndex >= 0) {
    const withoutLast = usable.filter((index) => index !== p.actionIndex);
    if (withoutLast.length) usable = withoutLast;
  }

  const index = usable[Math.floor(draw(random) * usable.length)] || usable[0];
  p.actionIndex = index;
  p.actionId = animations[index].id || null;
  p.playsRemaining = playsFor(input.policy, random) - 1;
  remember(p, actionKeyOf(animations[index], index));
}

function fullPool(count: number): number[] {
  const pool: number[] = new Array(count);
  for (let i = 0; i < count; i++) pool[i] = i;
  return pool;
}

/** 按池子大小加权抽一个音区；只有一个可选时就是它。 避免刚结束的场景音区。 */
function pickTone(pools: Map<Tone, number[]>, avoid: Tone | null, random: () => number): Tone {
  let entries = [...pools.entries()];
  if (entries.length > 1 && avoid) {
    const others = entries.filter(([tone]) => tone !== avoid);
    if (others.length) entries = others;
  }
  let total = 0;
  for (const [, pool] of entries) total += pool.length;
  let pick = draw(random) * total;
  for (const [tone, pool] of entries) {
    pick -= pool.length;
    if (pick < 0) return tone;
  }
  return entries[entries.length - 1][0];
}

function remember(p: PlaybackState, key: string): void {
  p.recent.push(key);
  const window = TUNING.actionRecentWindow;
  if (p.recent.length > window) p.recent.splice(0, p.recent.length - window);
}

/** 开始这一遍乐句。 返回 false 表示没有可演的动作（调用方应停止推进）。 */
function startPhrase(p: PlaybackState, now: number): boolean {
  const animation = currentAnimation(p);
  if (!animation || !animation.frames.length) {
    p.phrase = null;
    p.mode = 'rest';
    p.restUntil = now;
    return false;
  }
  p.phrase = phraseOf(animation);
  p.phraseStart = now;
  p.mode = 'play';
  return true;
}

/** 乐句演完了：要么再演一遍，要么在停顿后挑新动作。 标记了 `loop` 的动作（走路时
 *  那组迈步循环）首尾相接立刻接回第 0 帧，不经过中性停顿 —— 人还在位移，停一拍
 *  就是原地滑行。 */
function endPhrase(p: PlaybackState, input: TickInput, now: number): void {
  const animation = currentAnimation(p);
  if (animation && animation.loop) {
    p.phrase = phraseOf(animation);
    p.phraseStart = now;
    p.mode = 'play';
    return;
  }
  if (p.playsRemaining > 0) p.playsRemaining--;
  else p.needAction = true;

  const [lo, hi] = TUNING.phraseRestMs;
  p.restUntil = now + randomInt(input.random || Math.random, lo, hi);
  p.mode = 'rest';
}

/** 提交一个新状态：换动画表、挑动作、立刻开始它的第一段乐句（此刻已经是中性）。 */
function commitState(p: PlaybackState, name: string, animations: ResolvedAnimation[], now: number, input: TickInput): void {
  p.stateName = name;
  p.stateSince = now;
  p.pendingState = null;
  p.pendingSince = 0;
  p.animations = animations;
  p.actionIndex = -1;
  p.actionId = null;
  p.needAction = false;
  p.sceneTone = null;
  p.sceneLeft = 0;
  chooseAction(p, input);
  startPhrase(p, now);
}

/** 皮肤换了（同一状态下动画表换了对象）：尽量保留当前动作，否则重新挑一个。 */
function rebase(p: PlaybackState, input: TickInput, now: number): void {
  p.animations = input.animations;
  p.sceneTone = null;
  p.sceneLeft = 0;
  p.needAction = false;

  if (p.actionId) {
    const index = findAnimationIndex(p.animations, p.actionId);
    if (index >= 0) {
      p.actionIndex = index;
      startPhrase(p, now);
      return;
    }
  }
  p.actionIndex = -1;
  p.actionId = null;
  chooseAction(p, input);
  startPhrase(p, now);
}

/** 从当前姿势按步长倒回中性帧，再提交 `targetState`。 只在当前不在第 0 帧时调用。 */
function startOutro(p: PlaybackState, fromKey: number, targetState: string, urgent: boolean, now: number): void {
  const maxSteps = Math.max(1, Math.floor(TUNING.outroMaxSteps));
  const steps = Math.min(fromKey, maxSteps);
  const keys: number[] = new Array(steps);
  for (let i = 0; i < steps; i++) {
    keys[i] = Math.round((fromKey * (steps - 1 - i)) / steps);
  }
  p.outroKeys = keys;
  p.outroStart = now;
  p.outroStepMs = urgent ? TUNING.urgentOutroStepMs : TUNING.outroStepMs;
  p.targetState = targetState;
  p.mode = 'outro';
}

function finishOutro(p: PlaybackState, input: TickInput, now: number): void {
  const target = p.targetState || p.stateName;
  if (target !== p.stateName) {
    commitState(p, target, input.animations, now, input);
    return;
  }
  // 输入的念头又回到了原状态：她已经退到中性，就从这儿接着演同一状态。
  p.outroKeys = [];
  startPhrase(p, now);
}

/** 此刻画的是动作的第几帧（退场时是退场序列里的那一帧）。 */
function poseFrameIndex(p: PlaybackState, now: number): number {
  if (p.mode === 'outro' && p.outroKeys.length) {
    const step = Math.floor(Math.max(0, now - p.outroStart) / p.outroStepMs);
    const index = Math.min(step, p.outroKeys.length - 1);
    return p.outroKeys[index];
  }
  if (p.mode !== 'play' || !p.phrase) return 0;
  const elapsed = now - p.phraseStart;
  if (elapsed >= p.phrase.total) return 0;
  return p.phrase.keys[keyIndexAt(p.phrase, elapsed)];
}

/** 输入状态 → 提交 / 退场。 这是「状态切换自然」的核心。 */
function settleState(p: PlaybackState, input: TickInput, now: number): void {
  if (p.stateName === '') {
    commitState(p, input.state, input.animations, now, input);
    return;
  }

  const raw = input.state;
  if (raw === p.stateName) {
    p.pendingState = null;
    p.pendingSince = 0;
    // 退场途中念头又回来了：退到中性后留在原状态（见 finishOutro）。
    if (p.mode === 'outro') p.targetState = p.stateName;
    return;
  }

  const urgent = isUrgent(raw);
  if (p.pendingState !== raw) {
    p.pendingState = raw;
    p.pendingSince = now;
  }

  if (p.mode === 'outro') {
    // 已经在退场：把目的地改成最新的念头，退到中性后一次提交。
    p.targetState = raw;
    return;
  }

  if (!urgent && now - p.pendingSince < settleMsOf(input)) return;

  const key = poseFrameIndex(p, now);
  if (p.mode === 'rest' || key === 0) {
    // 已经在中性姿势上，不需要退场 —— 直接换场，画面不会跳。
    commitState(p, raw, input.animations, now, input);
    return;
  }
  startOutro(p, key, raw, urgent, now);
}

/** 把时间推进到「现在」：乐句收尾 → 停顿 → 下一段；退场收尾 → 提交。 */
function advance(p: PlaybackState, input: TickInput, now: number): void {
  for (let guard = 0; guard < 4; guard++) {
    if (p.mode === 'play') {
      if (!p.phrase) {
        if (!startPhrase(p, now)) return;
        continue;
      }
      if (now - p.phraseStart < p.phrase.total) return;
      endPhrase(p, input, now);
      continue;
    }
    if (p.mode === 'rest') {
      if (now < p.restUntil) return;
      if (p.needAction) chooseAction(p, input);
      if (!startPhrase(p, now)) return;
      continue;
    }
    // outro
    const endsAt = p.outroStart + p.outroKeys.length * p.outroStepMs;
    if (now < endsAt) return;
    finishOutro(p, input, now);
  }
}

/** 下一次必须被叫醒的时间：帧边界、停顿结束、退场下一步、稳定期到期。 */
function nextChangeMsOf(p: PlaybackState, input: TickInput, now: number): number {
  let next = Infinity;

  // 没有任何可演的动作（调用方给了空表）：不会自己变，等人 `wake()`，绝不空转。
  if (!currentAnimation(p)) return Infinity;

  if (p.mode === 'play' && p.phrase) {
    const elapsed = now - p.phraseStart;
    next = input.reduced ? p.phrase.total - elapsed : nextKeyDelayMs(p.phrase, elapsed);
  } else if (p.mode === 'rest') {
    next = p.restUntil - now;
  } else if (p.mode === 'outro') {
    const step = Math.floor(Math.max(0, now - p.outroStart) / p.outroStepMs);
    const endsAt = p.outroStart + p.outroKeys.length * p.outroStepMs;
    next = p.outroStart + (step + 1) * p.outroStepMs - now;
    const remaining = endsAt - now;
    if (remaining < next) next = remaining;
  }

  // 待切换状态什么时候稳定到值得提交 —— 否则她会在旧动作上演到下一次边界
  // （可能是几秒后）才换状态，用户会觉得迟钝。 退场途中不需要（目的地会更新）。
  if (p.mode !== 'outro' && p.pendingState && p.pendingState !== p.stateName) {
    const settleAt = p.pendingSince + settleMsOf(input);
    if (settleAt <= now) next = 0;
    else if (settleAt - now < next) next = settleAt - now;
  }

  if (next === Infinity) return Infinity;
  return next > 0 ? next : 0;
}

/** Advance the playhead by one tick.  Mutates `p` and returns what to draw.
 *  `out` 传入时复用同一个结果对象（逐帧零分配）。 */
export function stepPlayback(input: TickInput, p: PlaybackState, out?: TickResult): TickResult {
  const result = out || ({} as TickResult);
  const now = input.now;
  const reduced = input.reduced;

  // ── 镜像 leader：只读，不动本地导演状态 ──
  if (input.mirror && input.mirror.actionId) {
    const index = findAnimationIndex(input.animations, input.mirror.actionId);
    if (index >= 0) {
      const animation = input.animations[index];
      const count = animation.frames.length;
      if (count > 0) {
        const requested = Math.floor(input.mirror.frameIndex);
        const frameIndex = reduced ? 0 : Math.min(Math.max(requested, 0), count - 1);
        result.frame = animation.frames[frameIndex];
        result.state = input.state;
        result.animationIndex = index;
        result.frameIndex = frameIndex;
        result.actionId = animation.id || input.mirror.actionId;
        result.phraseStart = now;
        // leader 什么时候换帧由它自己决定；surface 会把上限压到 LEAD_CHECK_MS。
        result.nextChangeMs = Infinity;
        return result;
      }
    }
    // leader 演的动作不在本地这份表里（换皮/换版本）：自己接手，照常导演。
  }

  // ── 同一状态下动画表换了对象（换皮 / artwork chunk 落地）──
  if (p.stateName !== '' && input.state === p.stateName && input.animations !== p.animations) {
    rebase(p, input, now);
  }

  // ── 状态切换（稳定期 + 退场）──
  settleState(p, input, now);

  // ── 时间推进（乐句收尾 / 停顿 / 退场收尾）──
  advance(p, input, now);

  // ── 此刻画什么 ──
  const animation = currentAnimation(p);
  const frameIndex = poseFrameIndex(p, now);
  result.state = p.stateName;
  result.actionId = animation ? animation.id || null : null;
  result.frameIndex = frameIndex;
  result.animationIndex = p.actionIndex >= 0 ? p.actionIndex : 0;
  result.phraseStart = p.phraseStart;

  if (animation && animation.frames.length) {
    const index = reduced ? 0 : Math.min(Math.max(frameIndex, 0), animation.frames.length - 1);
    result.frame = animation.frames[index];
    result.frameIndex = index;
  } else {
    result.frame = NO_FRAME;
  }

  result.nextChangeMs = nextChangeMsOf(p, input, now);
  return result;
}
