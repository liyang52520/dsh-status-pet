// 「真的在走」的那套策略 —— 弹窗里那只宠物离开原地、在液晶的地面上来回走的**纯**部分。
//
// 以前弹窗里演的是"原地动画"：帧会动，人不动。 屏幕里那条虚线地面因此只是布景 ——
// 她站在正中间，一步也没离开过。 这一层把"人"这件事交给一个位置状态机：
//
//   rest（站着）──到点了────▶ walk（朝一个目标走）
//       ▲                          │
//       └────────走到 / 到点───────┘
//
// 位置是**可走范围左端起算的 px**：可走范围 = 舞台宽 − 宠物宽，于是 x 的 0 / span/2 /
// span 正好是贴着左缘 / 居中 / 贴着右缘 —— 舞台本来就是 `justify-content:center`
// 的，居中那一档必须对得上（span 为 0 时居中就是 0）。 这样驱动层不需要知道布局，
// 只需要把 x 写成一个 translateX。
//
// 为什么是"里程 + 截止时刻"而不是一段补间：她不是按剧本走，是在屏幕里晃。 走到
// 目标就停、偶尔提前停下、停多久再走都是随机的 —— 直接按速度推进 x 最省事，也最
// 像一只自己拿主意的宠物。 时间从**上一次推进的时刻**算（不是每帧固定 16.7ms），
// 所以掉帧不会让她慢下来；而一帧最多推进 ROAM.maxStepMs（从后台标签页回来、或
// 弹窗刚被挂上时，`now` 可能一下跳几秒 —— 不钳住就会瞬移）。
//
// 纯：没有 DOM、没有定时器、没有 Math.random —— 随机源从入参来，于是"她会不会走出
// 边界""目标反了没有"这类事情可以直接喂给测试（test/roam.test.ts）。
//
// 顺带住在这里的还有**走路该演哪个动作**：动作 id 是 catalog.ts 里的拼音串（15MB
// 冻结数据），挑的是"腿在动"的那几个，挑不到就返回 null —— 那时弹窗宁可不走（滑行
// 比站着还难看），这一条由调用方决定。

/** 散步的旋钮。 和 CARE 一样，这是**宠物自己的时钟**，不放进 behavior/tuning.ts ——
 *  调它不该改变她怎么谈论你的工作。 */
export const ROAM = {
  /** 走得多快（CSS px/秒）。 液晶里能走的空当只有七十来 px，太快就不像散步了。 */
  speed: 15,
  /** 可走范围两侧留的空档：贴边站着会显得是布局错了，不是她走过去了。 */
  edgePx: 3,
  /** 目标至少离现在这么远 —— 否则这一次"散步"只有一两像素，看着像抖动。 */
  minTravelPx: 10,
  /** 可走范围比这还窄就干脆不走：左右晃几像素比站着还躁。 */
  minSpanPx: 12,
  /** 刚打开弹窗先站一会儿：一开就窜出去像是在等你放她出来。 */
  wakeRestMs: [700, 2200] as const,
  /** 走完一趟歇多久。 大部分时间她应该是站着的，散步是插曲。 */
  restMs: [3500, 9500] as const,
  /** 这一趟的截止 = 预计用时 × [1+walkSlackMin, 1+walkSlackMin+walkSlack]。 下限的
   *  意义是"走到目标"成为常态（截止只是兜底），也顺手保证她不会停在离目标半个像素
   *  的地方 —— 那种"走完了但没站到位"在像素画上看得出来。 */
  walkSlackMin: 0.12,
  walkSlack: 0.35,
  /** 一趟最多走这么久：兜底用，正常情况到不了。 */
  walkMaxMs: 8000,
  /** 一帧最多推进多少毫秒（后台回来 / 首次挂载时 `now` 会跳）。 */
  maxStepMs: 64,
} as const;

export type RoamPhase = 'rest' | 'walk';

export interface RoamState {
  /** 当前位置：可走范围左端起算的 px。 */
  x: number;
  /** 这一趟的目标位置。 */
  target: number;
  /** 朝向：1 向右（不镜像），-1 向左（镜像）。 */
  facing: 1 | -1;
  phase: RoamPhase;
  /** 上一次推进的时刻 —— dt 从这里来（帧率无关）。 */
  at: number;
  /** 当前阶段的结束时刻。 */
  until: number;
}

export interface RoamInput {
  now: number;
  /** 可走范围（舞台宽 − 宠物宽），px。 布局是调用方的事。 */
  span: number;
  /** 随机源；返回 [0, 1)。 注入是为了可测。 */
  random: () => number;
}

/** 一帧要画成什么样：位置、朝向、腿在不在动。 */
export interface RoamPose {
  x: number;
  facing: 1 | -1;
  walking: boolean;
}

/** [0,1) 的随机数 → [min, max)。 越界（宿主给了个坏 random）夹回区间内，不然她会
 *  走到屏幕外面去。 */
function between(min: number, max: number, random: () => number): number {
  const r = random();
  const t = typeof r === 'number' && Number.isFinite(r) ? (r < 0 ? 0 : r > 1 ? 1 : r) : 0;
  return min + (max - min) * t;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** 这么宽的范围里值不值得走。 */
export function roamWalkable(span: number): boolean {
  return Number.isFinite(span) && span >= ROAM.minSpanPx;
}

/** 从居中站着开始，先歇一小会儿再决定去哪儿。 */
export function createRoam(now: number, span: number, random: () => number): RoamState {
  const safe = Number.isFinite(span) && span > 0 ? span : 0;
  // 出生时刻也守一道：`until` 一旦算成 NaN/Infinity，"到点起步"这个条件就永远为假
  // —— 她会**永远站着**（stepRoam 那个非有限时刻的守卫帮不上忙：`now` 是好的，
  // 坏的是它跟一个坏的 `until` 比）。 退回 0 只是让第一帧的 dt 很大，而 dt 有上限。
  const at = Number.isFinite(now) ? now : 0;
  const x = safe / 2;
  return {
    x,
    target: x,
    facing: 1,
    phase: 'rest',
    at,
    until: at + between(ROAM.wakeRestMs[0], ROAM.wakeRestMs[1], random),
  };
}

/** 推进一帧。 原地改 `state`，返回这一帧的姿势（和其他 pure reducer 一样）。 */
export function stepRoam(state: RoamState, input: RoamInput): RoamPose {
  const span = Number.isFinite(input.span) && input.span > 0 ? input.span : 0;
  // 时刻也当输入来守：一个非有限的 `now`（假时钟、宿主把 rAF 时间戳写坏）如果被
  // 存进 `at` 或者参与推进，位置会从此变成 NaN —— 那是**永久**污染，不是一帧的错。
  // 遇到它不是"走一帧"，而是这一帧什么都不发生。
  const now = Number.isFinite(input.now) ? input.now : state.at;
  const dt = clamp(now - state.at, 0, ROAM.maxStepMs);
  state.at = now;

  // 走不了（舞台太窄 / 还没量到宽度）：回到居中站好。 `until` 只在**从走/偏移状态
  // 掉进来**那一次重挑 —— 每帧重挑就等于每帧抽一次随机数、而这个数谁也没用上。
  if (!roamWalkable(span)) {
    if (state.phase === 'walk' || state.x !== span / 2) {
      state.phase = 'rest';
      state.x = span / 2;
      state.target = state.x;
      state.until = now + between(ROAM.restMs[0], ROAM.restMs[1], input.random);
    }
    return { x: state.x, facing: state.facing, walking: false };
  }

  if (state.phase === 'walk') {
    const dx = state.target - state.x;
    const step = (ROAM.speed * dt) / 1000;
    // 两种收尾，都**不瞬移**：走到了（这一帧的步长够得着，就精确落在目标上），
    // 或者这一段该结束了（停在原地 —— 目标可能在走路途中被拉到了可走范围之外，
    // 这时"停在中途"才对；直接跳到目标是穿墙）。
    if (Math.abs(dx) <= step) {
      state.x = state.target;
      state.phase = 'rest';
      state.until = now + between(ROAM.restMs[0], ROAM.restMs[1], input.random);
    } else if (now >= state.until) {
      state.phase = 'rest';
      state.until = now + between(ROAM.restMs[0], ROAM.restMs[1], input.random);
    } else {
      state.x += dx > 0 ? step : -step;
    }
  } else if (now >= state.until) {
    // 起步：挑一个至少 minTravelPx 远的目标。 抽不到（范围本来就窄）就走向另一头
    // —— 绝不原地"出发"，那会来一趟零距离的散步，动画却照演。
    const lo = Math.min(ROAM.edgePx, span / 2);
    const hi = Math.max(lo, span - ROAM.edgePx);
    let target = between(lo, hi, input.random);
    for (let i = 0; i < 4 && Math.abs(target - state.x) < ROAM.minTravelPx; i++) {
      target = between(lo, hi, input.random);
    }
    if (Math.abs(target - state.x) < ROAM.minTravelPx) {
      target = state.x < span / 2 ? hi : lo;
    }
    const distance = Math.abs(target - state.x);
    state.target = target;
    state.facing = target >= state.x ? 1 : -1;
    state.phase = 'walk';
    state.until = now
      + Math.min(
        ROAM.walkMaxMs,
        (distance / ROAM.speed) * 1000 * (1 + ROAM.walkSlackMin + between(0, ROAM.walkSlack, input.random)),
      );
  }

  state.x = clamp(state.x, 0, span);
  return { x: state.x, facing: state.facing, walking: state.phase === 'walk' };
}

// ── 走路演哪个动作 ──
//
// 和"吃"是同一套思路（view/dock/care.ts 的 EAT_ACTIONS）：挑**已经存在**的 id，
// 挑不到就返回 null，绝不去求一个不存在的动作。 顺序就是偏好：螃蟹走路是横着迈步，
// 最像"在走"；原地踏步与踱步张望次之 —— 这三个的腿都在动，只是源素材本身不具备
// 位移，位移由上面那个状态机补上。
export const WALK_ACTIONS: readonly string[] = [
  'pangxie-zoulu',
  'yuandi-piaofu-tabu',
  'gongzuozhuangtai-yuandi-duobu-zhangwang',
];

/** 这套动作里，第一个能当"走"用的 id。 */
export function pickWalkAction(available: Iterable<string>): string | null {
  const set = available instanceof Set ? available : new Set(available);
  for (const id of WALK_ACTIONS) {
    if (set.has(id)) return id;
  }
  return null;
}
