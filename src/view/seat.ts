// The dock seat's status: read the session's standard props through narrow
// selectors, fold them into `PetFacts` for the state machine, and own the two
// timers the machine needs (sleep, and "this step is taking too long").
//
// V2 reads MORE of what the host already publishes — the running tool calls
// (with their raw arguments, turn/step and start time) and the assistant
// stream's block kinds.  Two rules keep that safe:
//
//   1. **Selectors must return reference-stable values.**  `useChat` is a
//      store subscription: returning a freshly built array every call would
//      re-render forever.  So we select the store's own sub-objects (which the
//      store already keeps identity-stable) or **primitives**, and derive the
//      rest in plain code.
//   2. **Every read is guarded.**  These are not all documented APIs; a shape
//      change must degrade to fewer states, never throw and never blank the pet.
//
// V4 (perf) hardened rule 1 and added a third: **derived values keep their
// reference when their inputs did not move.**  Streaming is the case that pays
// for it — the store notifies its subscribers for every token.  DSH 0.4's Chat
// snapshot no longer has `legacy` (removed in 0.3.0-rc.2); it publishes keyed
// nodes + a timeline instead, so:
//   · the stream selector returns only the last block's `kind` primitive, never
//     the changing blocks array, and
//   · running tools are selected as an array with `sameTools` as the hook's
//     equality, so a token landing in a text block keeps the previous array
//     reference (useSyncExternalStoreWithSelector compares with `sameTools`)
//     and the dock does not re-render for it; `pending` / `facts` are likewise
//     memoized by *input identity, then by content*.
//     The line engine's deps stay primitives, and the dock does not even
//     re-render for a token, which is one step earlier than deps can help.

import { React } from '../platform/deps.ts';
import { TUNING } from '../behavior/tuning.ts';
import { emptyFacts } from '../behavior/facts.ts';
import type { PetFacts, PendingFact, RunningToolFact, StreamKind } from '../behavior/facts.ts';
import type { Translator } from '../labels/index.ts';

/** 用来判"边沿"的那几个事实（只留变化敏感的部分，避免每帧都当新事件）。 */
export interface FactEdge {
  running: boolean;
  errored: boolean;
  /** 归一化后的等待类型，无则 null。 */
  pending: string | null;
  queued: number;
  tools: number;
}

/**
 * 事实的**边沿** → 她该立刻回应的事件。
 *
 * 为什么要有这一层：状态机回答"现在是什么状态"，但"你刚做了什么"是**变化**，
 * 不是状态。没有它，你排了队、批准了、出错了，她只会照旧念状态台词——最像
 * 机器人的地方就在这儿。
 *
 * 返回按**重要性**排序（引擎取第一个有池的）：失败 > 等你的事结束 > 排队 > 恢复 > 开工。
 */
export function detectEdges(prev: FactEdge | null, next: FactEdge): string[] {
  if (prev === null) return ['greet'];
  const out: string[] = [];
  if (!prev.errored && next.errored) out.push('failed');
  if (prev.pending !== null && next.pending === null) {
    out.push(prev.pending === 'approval' ? 'approvalDone' : 'answered');
  }
  if (next.queued > prev.queued) out.push('queue');
  if (prev.errored && !next.errored) out.push(next.running ? 'retry' : 'cleared');
  if (!prev.running && next.running && prev.tools === 0 && next.tools > 0) out.push('firstTool');
  return out;
}

// Fallbacks keep the hook count stable when the slot omits a prop, so a
// contract change degrades to a decorative pet instead of a blank slot.
const NO_SESSION = {
  running: false as boolean,
  openState: '' as string,
  lastAgentError: null as unknown,
  promptError: null as unknown,
  pendingSubmissions: [] as unknown[],
};
const NO_STATUS = new Map();
/** Shape-compatible empty ChatSnapshot: no timeline, no nodes. */
const NO_CHAT = {
  timeline: { turnOrder: [] as readonly number[] },
  locations: { getTurn: (_turn: number): readonly string[] => [] },
  nodes: {
    get: (_key: string): unknown => undefined,
    values: (): readonly unknown[] => [],
  },
};

type SnapshotHook<T> = <R>(select: (value: T) => R, eq?: (a: R, b: R) => boolean) => R;

function useNoSession<R>(select: (value: typeof NO_SESSION) => R, _eq?: (a: R, b: R) => boolean): R {
  return select(NO_SESSION);
}
function useNoStatus<R>(select: (value: typeof NO_STATUS) => R, _eq?: (a: R, b: R) => boolean): R {
  return select(NO_STATUS);
}
function useNoChat<R>(select: (value: typeof NO_CHAT) => R, _eq?: (a: R, b: R) => boolean): R {
  return select(NO_CHAT);
}

/** The status props the `conversation.composer.dock` seat hands the pet. */
export interface DockSeatProps {
  useSession?: SnapshotHook<typeof NO_SESSION>;
  useSessionStatus?: SnapshotHook<Map<string, { pendingInteraction?: unknown; completionUnread?: boolean }>>;
  useChat?: SnapshotHook<typeof NO_CHAT>;
  sessionId?: string;
  t?: Translator;
}

export interface PetStatus {
  facts: PetFacts;
  /** The tool she is currently running, if any — the dock's `token` label. */
  toolName: string | null;
  /** 刚发生的边沿事件（有序）。 用 `eventSeq` 判断"是不是新的"。 */
  events: readonly string[];
  /** 事件序号：只有真正检测到新边沿时才前进。 */
  eventSeq: number;
}

// ── 形状守卫：DSH 的这些对象没有客户端类型，读之前一律先问"这是不是我要的东西" ──

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** `pendingInteraction` 实例 → 归一化的事实。 三种 kind 是 DSH 真实存在的三种。 */
export function toPendingFact(interaction: unknown): PendingFact | null {
  if (!interaction || typeof interaction !== 'object') return null;
  const raw = interaction as Record<string, unknown>;
  const kind = str(raw.kind);
  if (kind === 'approval') {
    return {
      kind: 'approval',
      toolName: str(raw.toolName),
      reason: str(raw.displayReason) || str(raw.reason),
    };
  }
  if (kind === 'question' || kind === 'plan-review') {
    const questions = Array.isArray(raw.questions) ? raw.questions : [];
    return { kind: kind === 'plan-review' ? 'planReview' : 'question', questions: questions.length };
  }
  return null;
}

/** raw running-call heads → 事实数组。 未知形状直接跳过那一项。 */
export function toRunningTools(rawCalls: unknown): RunningToolFact[] {
  if (!Array.isArray(rawCalls)) return [];
  const out: RunningToolFact[] = [];
  for (const call of rawCalls) {
    if (!call || typeof call !== 'object') continue;
    const raw = call as Record<string, unknown>;
    const name = str(raw.name);
    if (!name) continue;
    out.push({
      name,
      phase: str(raw.phase),
      argsRaw: str(raw.rawArguments) || str(raw.argsRaw),
      turn: num(raw.turn),
      step: num(raw.step),
      time: num(raw.time),
      subCalls: Array.isArray(raw.subCalls) ? raw.subCalls.length : undefined,
    });
  }
  return out;
}

/** 流式助手 payload 的最后一个 block，或 null（形状不对 / 没有 block）。 */
function lastBlock(partial: unknown): Record<string, unknown> | null {
  if (!partial || typeof partial !== 'object') return null;
  const blocks = (partial as Record<string, unknown>).blocks;
  if (!Array.isArray(blocks) || !blocks.length) return null;
  const last = blocks[blocks.length - 1];
  if (!last || typeof last !== 'object') return null;
  return last as Record<string, unknown>;
}

/** 最后一个 block 存在、但 `kind` **不是字符串**时的稳定记号。
 *
 *  老的 `toStreamKind` 把这种情况归一化成 `other`（而不是 null），而 `other` 与 null
 *  在 `lineKey` 里不是同一个签名 —— 选择器要保住这个区分，所以"没有 block"（null）与
 *  "有 block 但 kind 讲不通"必须是两个不同的原始值。 NUL 不可能是真的 kind 标识符，
 *  拿它当记号既稳定又不会撞。 */
const OTHER_KIND = '\u0000';

/**
 * 流式助手 payload 的最后一块**是什么 kind** —— 原始字符串。
 *
 * 这是**选择器唯一允许返回的东西**：blocks 数组在流式期间几乎每个 token 换
 * 一次引用，选中它等于让 dock 每个 token 重渲染一次（连带重算变量、台词、并调和
 * 整条 pill 与弹窗）。 kind 是字符串，同一个 block 类型下永远 `Object.is` 相等，
 * store 的订阅比较于是不会翻。 没有 block（形状不对 / 空数组）一律 null，不抛。
 */
export function toStreamKindRaw(partial: unknown): string | null {
  const last = lastBlock(partial);
  if (!last) return null;
  const kind = last.kind;
  return typeof kind === 'string' ? kind : OTHER_KIND;
}

/** 原始 kind → 状态机认的那四种（未知、空串、非字符串一律 `other`；没有 block 才是 null）。 */
export function normalizeStreamKind(raw: string | null): StreamKind | null {
  if (raw === null) return null;
  if (raw === 'reasoning') return 'reasoning';
  if (raw === 'text') return 'text';
  if (raw === 'tool-call') return 'tool-call';
  return 'other';
}

/** 流式助手 payload 的最后一块 → 她正在产出什么。 */
export function toStreamKind(partial: unknown): StreamKind | null {
  return normalizeStreamKind(toStreamKindRaw(partial));
}

// ── DSH 0.4 ChatSnapshot readers ───────────────────────────────────────────
//
// 0.3.0-rc.2 removed ChatSnapshot.legacy. The current snapshot exposes keyed
// nodes, a timeline, and per-turn node keys. Only the newest loaded turn can
// hold live work, so we read that turn's nodes (a handful) instead of scanning
// every materialized node on every token. The shape is still guarded: a host
// that omits any of this degrades to [] / null, never throws.

type UnknownRecord = Record<string, unknown>;

const asRecord = (value: unknown): UnknownRecord | null =>
  value !== null && typeof value === 'object' ? value as UnknownRecord : null;

function callMethod(target: UnknownRecord, name: string, ...args: unknown[]): unknown {
  const fn = target[name];
  if (typeof fn !== 'function') return undefined;
  try { return (fn as (...a: unknown[]) => unknown).apply(target, args); } catch { return undefined; }
}

/** The materialized Chat nodes of the newest loaded turn. Falls back to the
 *  full node set when the timeline/locations shape (or a method) is absent. */
function currentChatNodes(snapshot: unknown): readonly unknown[] {
  const snap = asRecord(snapshot);
  if (!snap) return [];
  const nodes = asRecord(snap.nodes);
  if (!nodes) return [];
  const timeline = asRecord(snap.timeline);
  const order = timeline && Array.isArray(timeline.turnOrder) ? timeline.turnOrder : null;
  const locations = asRecord(snap.locations);
  if (order && order.length && locations) {
    const turn = order[order.length - 1];
    if (typeof turn === 'number' && Number.isFinite(turn)) {
      const keys = callMethod(locations, 'getTurn', turn);
      if (Array.isArray(keys)) {
        const out: unknown[] = [];
        for (const key of keys) {
          if (typeof key !== 'string') continue;
          const node = callMethod(nodes, 'get', key);
          if (node !== undefined) out.push(node);
        }
        return out;
      }
    }
  }
  const all = callMethod(nodes, 'values');
  return Array.isArray(all) ? all : [];
}

/** Running tool calls from the newest ChatSnapshot turn, in location order. */
export function toRunningToolsFromChat(snapshot: unknown): RunningToolFact[] {
  const roots: unknown[] = [];
  for (const node of currentChatNodes(snapshot)) {
    const n = asRecord(node);
    if (!n || n.kind !== 'tool-call') continue;
    const data = asRecord(n.data);
    const root = data ? asRecord(data.root) : null;
    if (!root) continue;
    // A settled ToolResultNode has no phase; RunningToolCall has preparing/start.
    if (root.phase !== 'preparing' && root.phase !== 'start') continue;
    roots.push(root);
  }
  return toRunningTools(roots);
}

/** Last block kind of the newest running assistant step, or null. */
export function toStreamKindRawFromChat(snapshot: unknown): string | null {
  let bestTurn = -1;
  let bestStep = -1;
  let best: string | null = null;
  for (const node of currentChatNodes(snapshot)) {
    const n = asRecord(node);
    if (!n || n.kind !== 'assistant-step') continue;
    const data = asRecord(n.data);
    if (!data || data.status !== 'running') continue;
    const turn = typeof data.turn === 'number' && Number.isFinite(data.turn) ? data.turn : 0;
    const step = typeof data.step === 'number' && Number.isFinite(data.step) ? data.step : 0;
    if (turn < bestTurn || (turn === bestTurn && step < bestStep)) continue;
    bestTurn = turn;
    bestStep = step;
    best = toStreamKindRaw(data);
  }
  return best;
}

// ── 内容签名 memo ──
//
// `useChat` 的 equality 已经挡住"同一内容、新引用"的工具数组；这里再钉住另一
// 半：因事实边沿、睡眠计时、动作音区而发生的重渲染，每次都会新建 facts/pending，
// 下游（React 的 props 比较、按身份 memo 的消费方）就会被无意义地惊动。 于是
// 派生值按下面的规则保持引用稳定：
//
//   输入引用没变 → 上一份值（一次 `===`）
//   引用变了但内容相等 → 还是上一份值（`same*` 逐字段比较，不建字符串、不建数组）

/** 一个 memo 槽：`raw` 是派生输入的**身份**，`value` 是派生结果。 */
export interface MemoSlot<T> {
  raw: unknown;
  value: T;
}

/** 按输入 memo 出一个引用稳定的值。 纯函数：槽由调用方（hook 的 ref）持有。 */
export function memoValue<T>(
  slot: MemoSlot<T> | null,
  raw: unknown,
  make: () => T,
  same?: (a: T, b: T) => boolean,
): MemoSlot<T> {
  if (slot && slot.raw === raw) return slot;
  const built = make();
  if (slot && same && same(slot.value, built)) return { raw, value: slot.value };
  return { raw, value: built };
}

/** 两条 `RunningToolFact` 是不是同一件事。 字段逐一比，**不**读 `argsRaw` 的内容。 */
function sameTool(a: RunningToolFact, b: RunningToolFact): boolean {
  return a.name === b.name && a.phase === b.phase && a.argsRaw === b.argsRaw
    && a.turn === b.turn && a.step === b.step && a.time === b.time && a.subCalls === b.subCalls;
}

/** 工具数组的内容签名（逐项比较）。 空数组与空数组相等 —— 那是流式期间的常态。 */
export function sameTools(a: readonly RunningToolFact[], b: readonly RunningToolFact[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!sameTool(a[i], b[i])) return false;
  return true;
}

/** 两条"等你的事"是不是同一件。 */
export function samePending(a: PendingFact | null, b: PendingFact | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.kind === b.kind && a.toolName === b.toolName
    && a.reason === b.reason && a.questions === b.questions;
}

/** 派生 `PetFacts` 的全部输入：全是原始值，或已被 memo 成引用稳定的对象。 */
export interface SeatInputs {
  busy: boolean;
  queued: number;
  errored: boolean;
  unread: boolean;
  pending: PendingFact | null;
  tools: RunningToolFact[];
  stream: StreamKind | null;
  sleeping: boolean;
}

/** 输入的**内容**签名：全原始值比较，不建字符串。 */
export function sameSeatInputs(a: SeatInputs, b: SeatInputs): boolean {
  return a.busy === b.busy && a.queued === b.queued && a.errored === b.errored
    && a.unread === b.unread && a.sleeping === b.sleeping && a.stream === b.stream
    && samePending(a.pending, b.pending) && sameTools(a.tools, b.tools);
}

/**
 * `now` 会不会影响派生结果。
 *
 * 只有"一次**带开始时间**的调用正在跑"时才影响 —— `deriveState` 的 slow 判定和台词
 * 里的 `{secs}` 都要求那个 `time`。 其余时候把 now 钉在上一份上：签名才不会被毫秒
 * 打散，而毫秒打散正是老实现里 facts 每次渲染都换引用的原因。 语义与"每渲染取一次
 * Date.now()"完全等价：没有 `time` 的地方没有任何一处读 `facts.now`。
 */
export function needsNow(inputs: SeatInputs): boolean {
  const first = inputs.tools[0];
  return !!first && typeof first.time === 'number';
}

/** 输入 → 事实。 只在 memo 判定"真的变了"时调用。 */
export function buildFacts(inputs: SeatInputs, now: number): PetFacts {
  return {
    ...emptyFacts(now),
    enabled: TUNING.reactToStatus,
    pending: inputs.pending,
    running: inputs.busy,
    errored: inputs.errored,
    unread: inputs.unread,
    tools: inputs.tools,
    stream: inputs.stream,
    queued: inputs.queued,
    idleMs: inputs.sleeping ? TUNING.sleepAfterMs : 0,
  };
}

/** memo 槽：输入 + 它派生出的那一份事实。 */
export interface FactsSlot {
  inputs: SeatInputs;
  facts: PetFacts;
}

/** facts 的 memo 规则：输入内容没变、且 `now` 不参与派生 → 返回**上一份对象**。 */
export function memoFacts(slot: FactsSlot | null, inputs: SeatInputs, now: number): FactsSlot {
  if (slot && !needsNow(inputs) && sameSeatInputs(slot.inputs, inputs)) return slot;
  return { inputs, facts: buildFacts(inputs, now) };
}

// ── 模块级选择器：闭包无关，函数身份一辈子不变（store 因此不必因重渲染而
//    重新订阅）。 ──

/** `useChat` selector: newest turn's running calls as facts. Pass `sameTools`
 *  as the selector equality so content-equal frames keep the previous array. */
export function selectRunningTools(snapshot: unknown): RunningToolFact[] {
  return toRunningToolsFromChat(snapshot);
}

/** `useChat` selector: only a primitive, the last block's kind. */
export function selectStreamRaw(snapshot: unknown): string | null {
  return toStreamKindRawFromChat(snapshot);
}

/** hook 里的 memo 槽：按输入引用/内容复用上一份值。 */
function useMemoValue<T>(raw: unknown, make: () => T, same?: (a: T, b: T) => boolean): T {
  const slotRef = React.useRef<MemoSlot<T> | null>(null);
  slotRef.current = memoValue(slotRef.current, raw, make, same);
  return slotRef.current.value;
}

export function usePetStatus(props: DockSeatProps): PetStatus {
  const useSession: SnapshotHook<typeof NO_SESSION> = props.useSession || useNoSession;
  const useStatus: SnapshotHook<Map<string, unknown>> = props.useSessionStatus || useNoStatus;
  const useChat: SnapshotHook<typeof NO_CHAT> = props.useChat || useNoChat;
  const sessionId = props.sessionId;

  const busy = useSession(selectBusy);
  const queued = useSession(selectQueued);
  const errored = useSession(selectErrored);
  // 取的是**实例本身**（引用稳定），字段在下面用形状守卫读。
  const pendingInteraction = useStatus(React.useCallback((map: Map<string, unknown>) => {
    if (sessionId === undefined) return null;
    const entry = map.get(sessionId) as { pendingInteraction?: unknown } | undefined;
    return entry ? entry.pendingInteraction || null : null;
  }, [sessionId]));
  const unread = useStatus(React.useCallback((map: Map<string, unknown>) => {
    if (sessionId === undefined) return false;
    const entry = map.get(sessionId) as { completionUnread?: boolean } | undefined;
    return entry ? !!entry.completionUnread : false;
  }, [sessionId]));

  // 工具数组按内容比较（sameTools），所以同一段文本里的 token 不会换引用；
  // 流式只看最后一块的 kind 原始值，同一个 block 类型下 Object.is 相等。
  const tools = useChat(selectRunningTools, sameTools);
  const streamRaw = useChat(selectStreamRaw);

  // pending 实例引用稳定；内容相等时也保持旧的事实对象。
  const pending = useMemoValue(pendingInteraction, () => toPendingFact(pendingInteraction), samePending);
  const stream = normalizeStreamKind(streamRaw);
  const toolName = (tools.find((t) => t.phase !== 'preparing') || tools[0] || null)?.name || null;

  // ── 边沿检测 ──
  // 只在"签名变了"的那一次渲染里更新：React 的严格模式会双跑渲染，若每次都重置，
  // 第二次跑会把刚检测到的事件抹掉。
  const edge: FactEdge = {
    running: busy,
    errored,
    pending: pending ? pending.kind : null,
    queued,
    tools: tools.length,
  };
  const edgeKey = `${edge.running}|${edge.errored}|${edge.pending}|${edge.queued}|${edge.tools}`;
  const prevEdgeRef = React.useRef<FactEdge | null>(null);
  const prevEdgeKeyRef = React.useRef<string | null>(null);
  const eventsRef = React.useRef<readonly string[]>([]);
  const eventSeqRef = React.useRef(0);
  if (prevEdgeKeyRef.current !== edgeKey) {
    const detected = detectEdges(prevEdgeRef.current, edge);
    prevEdgeRef.current = edge;
    prevEdgeKeyRef.current = edgeKey;
    if (detected.length) {
      eventsRef.current = detected;
      eventSeqRef.current += 1;
    }
  }

  const active = busy || pending !== null;
  const [sleeping, setSleep] = React.useState(false);
  React.useEffect(() => {
    if (active) { setSleep(false); return; }
    const id = setTimeout(() => setSleep(true), TUNING.sleepAfterMs);
    return () => clearTimeout(id);
  }, [active]);

  // 一个正在跑的工具过了 slowToolMs 就把状态从"在干活"翻成"等太久了"。这是一次
  // 性定时器（到点后 delay ≤ 0 会自行停止武装），所以只多一次重渲染。
  const firstTime = tools.length === 1 ? tools[0].time : undefined;
  const [, setSlowTick] = React.useState(0);
  React.useEffect(() => {
    if (!busy || typeof firstTime !== 'number') return;
    const delay = TUNING.slowToolMs - (Date.now() - firstTime);
    if (delay <= 0) return;
    const id = setTimeout(() => setSlowTick((n) => n + 1), delay + 30);
    return () => clearTimeout(id);
  }, [busy, firstTime]);

  // 事实对象：内容签名 memo。 一次"什么都没变"的重渲染（例如一个 token 落进文本块）
  // 拿到的是**同一个 facts 引用** —— 下游按身份比较的消费方因此不会被惊动。
  const inputs: SeatInputs = { busy, queued, errored, unread, pending, tools, stream, sleeping };
  const factsRef = React.useRef<FactsSlot | null>(null);
  factsRef.current = memoFacts(factsRef.current, inputs, Date.now());
  const facts = factsRef.current.facts;

  return {
    facts,
    toolName,
    events: eventsRef.current,
    eventSeq: eventSeqRef.current,
  };
}

/** `useSession` 的三条读法：全是原始值，闭包无关，所以是模块级常量。 */
function selectBusy(s: typeof NO_SESSION): boolean {
  return s.running || (s.pendingSubmissions ? s.pendingSubmissions.length > 0 : false);
}
function selectQueued(s: typeof NO_SESSION): number {
  return Array.isArray(s.pendingSubmissions) ? s.pendingSubmissions.length : 0;
}
function selectErrored(s: typeof NO_SESSION): boolean {
  return s.openState === 'error' || s.lastAgentError != null || s.promptError != null;
}

// Re-export for the view's convenience.
export type { PetFacts } from '../behavior/facts.ts';
export type { Reaction } from '../behavior/vocabulary.ts';
