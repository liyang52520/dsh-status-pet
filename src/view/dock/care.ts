// 弹窗里那只宠物的「照顾」机制 —— 拓麻歌子的功能内核，不是外形。
//
// 三颗键要管事，就必须有**可变的状态**可管：喂食让她更饱、抚摸让她更开心，
// 而两样东西都会随时间回落。 于是「打开弹窗看一眼 → 决定喂一次」有了理由，
// 而不是三颗只会放动画的装饰键。
//
// 存的是**等级 + 记下等级的那一刻**，不是一个会自己走的数字：等级一落盘就冻结，
// 真实值 = 存的值按时间线性衰减到 0（窗口见 CARE）。 好处是护士不用写定时器：
// 关掉弹窗、跨天重开、甚至换标签页回来，读出来的都对。
//
// 这是**纯模块**（除 note* 那两次写盘）：仪表怎么算、脏数据怎么清、喂食该演哪个
// 动作，全是可以直接喂给测试的纯函数。 它管的是宠物自己的吃睡，跟 agent 的真话
// （状态行）没有任何关系 —— 弹窗把这两样分页放：照顾页看她的仪表，状态页看事实。
//
// 时间戳是**锚点**不是日志：一个未来的时间戳（时钟跳了、别人写坏了）会让衰减算出
// 负数，所以 sanitize 直接把它丢掉，那一项退回默认值。

import { readStored, writeStored } from '../../skin/storage.ts';
import { documentOf } from '../../skin/documents.ts';

/** 照顾机制的旋钮。 全是宠物自己的事，跟 behavior/tuning.ts 的节奏无关。 */
export const CARE = {
  /** 喂食后饱食度从满降到 0 要多久。 */
  fullWindowMs: 6 * 3600_000,
  /** 抚摸后心情从满降到 0 要多久。 */
  joyWindowMs: 4 * 3600_000,
  /** 喂一次 / 摸一次各涨多少。 三四次就能到满，不至于变成刷数字。 */
  fullOnFeed: 34,
  joyOnPet: 22,
  /** 从没照顾过时的起始值：不上来就饿着，也不白送满分。 */
  start: 55,
  /** 低于它就算「饿了 / 闷了」——液晶上给一个小图标，不做别的（不谎报状态行）。 */
  lowAt: 25,
  /** 弹窗开着时的刷新节奏：仪表按分钟动，不需要每帧重算。 */
  tickMs: 30_000,
} as const;

/** 落盘的那一小块。 storage.ts 里的 `care` 字段和它结构一致（那边不 import 这边：
 *  skin 层不依赖 view 层，两边靠结构而非引用对齐）。 */
export interface CareRecord {
  /** 饱食度 0..100，记在 `fullAt` 那一刻。 */
  full?: number;
  fullAt?: number;
  /** 心情 0..100，记在 `joyAt` 那一刻。 */
  joy?: number;
  joyAt?: number;
}

export interface CareMeters {
  full: number;
  joy: number;
  /** 饱食度低于 CARE.lowAt。 */
  hungry: boolean;
  /** 心情低于 CARE.lowAt。 */
  lonely: boolean;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** 脏数据 → 干净的记录。 等级夹到 0..100；未来/非数字的时间戳整项丢掉。 未知字段
 *  不进结果（写回去时也就不会把它们带上）。 */
export function sanitizeCare(raw: unknown, now: number): CareRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: CareRecord = {};
  for (const [valueKey, atKey] of [
    ['full', 'fullAt'],
    ['joy', 'joyAt'],
  ] as const) {
    const at = num(src[atKey]);
    // 未来时间戳按"没记过"处理：留着它，衰减就会算出负的等级。
    if (at === null || at > now) continue;
    const value = num(src[valueKey]);
    if (value === null) continue;
    out[valueKey] = clamp(value, 0, 100);
    out[atKey] = at;
  }
  return out;
}

/** 存的值 → 此刻的值：按时间线性衰减到 0，不会降到负数。 `windowMs <= 0` 当作不衰减
 *  （除零会得到 NaN，而 NaN 会一路画到仪表上）。 */
export function decay(value: number, at: number, now: number, windowMs: number): number {
  if (!(windowMs > 0)) return clamp(value, 0, 100);
  const elapsed = now - at;
  if (!(elapsed > 0)) return clamp(value, 0, 100);
  return clamp(value - (elapsed / windowMs) * 100, 0, 100);
}

/** 一次互动 → 新的等级（不超过 100）。 */
export function bump(value: number, amount: number): number {
  return clamp(value + amount, 0, 100);
}

/** 一块存下来的照顾数据 → 此刻的两只仪表。 缺项走 CARE.start，也就是"从没照顾过"
 *  那一档：不衰减（没有锚点，就没有流逝的说法）。 */
export function careMeters(record: CareRecord | undefined, now: number): CareMeters {
  const clean = sanitizeCare(record, now);
  const full = clean.fullAt === undefined
    ? CARE.start
    : decay(clean.full as number, clean.fullAt, now, CARE.fullWindowMs);
  const joy = clean.joyAt === undefined
    ? CARE.start
    : decay(clean.joy as number, clean.joyAt, now, CARE.joyWindowMs);
  return { full, joy, hungry: full < CARE.lowAt, lonely: joy < CARE.lowAt };
}

// ── 喂食演哪个动作 ──
//
// 动作 id 是 catalog.ts 里的中文拼音串（15 MB 冻结数据，不能改）。 这里只挑**已经
// 存在**的那个：皮肤换了、用户把某个动作删了（assignments 只换播放表，删不掉动作），
// 挑不到就退回 null —— 那时喂食只上仪表、不放动画，而不是去求一个不存在的 id。
//
// 顺序就是偏好：一口吃掉零食最有"喂"的意思，其次是一顿饭。
export const EAT_ACTIONS: readonly string[] = [
  'dakou-chi-lingshi',
  'chi-wancan',
  'chi-baifan',
  'chijiaozi',
  'chi-niangao',
  'touchi-lingshi-bei-zhuazhu',
];

/** 这套动作里，第一个能当"吃"用的 id。 */
export function pickEatAction(available: Iterable<string>): string | null {
  const set = available instanceof Set ? available : new Set(available);
  for (const id of EAT_ACTIONS) {
    if (set.has(id)) return id;
  }
  return null;
}

/** 当前皮肤能演的吃动作。 读的是 document（带用户 assignment 的那份），挑不到返回
 *  null。 */
export function eatActionFor(skinName: string): string | null {
  const art = documentOf(skinName);
  if (!art) return null;
  return pickEatAction(art.actions.map((action) => action.id));
}

// ── 写盘（这一模块里唯一碰 storage 的两行）──

function patch(record: CareRecord): void {
  const stored = readStored().care;
  const clean = sanitizeCare(stored, Date.now());
  writeStored({ care: { ...clean, ...record } });
}

/** 喂过了：饱食度涨一档，锚点挪到现在。 心情不受影响。
 *  已经满了就不写 —— 每次点按都落盘会让"宠物变了"这件事广播给所有画布，而满格的
 *  那一次**什么都没变**：省掉一次写、一次全局广播，读数一模一样。 */
export function noteFed(now: number): void {
  const clean = sanitizeCare(readStored().care, now);
  const full = careMeters(clean, now).full;
  if (full >= 100) return;
  patch({ full: bump(full, CARE.fullOnFeed), fullAt: now });
}

/** 摸过了：心情涨一档。 满了同样不写。 */
export function notePetted(now: number): void {
  const clean = sanitizeCare(readStored().care, now);
  const joy = careMeters(clean, now).joy;
  if (joy >= 100) return;
  patch({ joy: bump(joy, CARE.joyOnPet), joyAt: now });
}

/** 此刻的两只仪表，直接读盘。 */
export function readCare(now: number): CareMeters {
  return careMeters(readStored().care, now);
}
