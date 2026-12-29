// 视图层的性能契约：**流式 token 不该改变重渲染输入**。
//
// 为什么这需要一个测试：store 每落一个 token 就通知一次订阅者，而 dock 的每一帧
// 都要花在"重算事实 + 重算变量 + 排版整条 pill 与弹窗"上 —— 低配机器上这就是肉眼
// 可见的卡顿。 挡住它的不是"优化渲染"，是**让渲染压根不发生**，而那又只取决于一件事：
// 选择器与派生值在输入没变时给出**同一个值**。 这个文件把那条规则钉死在纯函数上：
//
//   · 流式选择器只回原始值（blocks 每个 token 都换引用，kind 不换）；
//   · 工具选择器用 `sameTools` 作为 `useChat` 的 equality：内容没变时 hook 保留
//     上一份数组，不把新数组交给下游；
//   · 等待 / 事实在**内容**没变时保持同一个引用（新对象 = 下游被无意义惊动）；
//   · `facts.now` 只在那一次"带开始时间的调用"里参与派生 —— 否则每毫秒都会换签名；
//   · 形状守卫的归一化结果与 V4 之前**逐例相同**（这里复刻了老实现来对拍）。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildFacts, memoFacts, memoValue, needsNow, normalizeStreamKind, samePending,
  sameSeatInputs, sameTools, selectRunningTools, selectStreamRaw, toPendingFact,
  toRunningTools, toStreamKind, toStreamKindRaw,
} from '../src/view/seat.ts';
import type { FactsSlot, MemoSlot, SeatInputs } from '../src/view/seat.ts';
import type { RunningToolFact } from '../src/behavior/facts.ts';

// ── 模拟 DSH 0.4 的 ChatSnapshot 形状（keyed nodes + timeline + locations） ──

interface TestNode {
  kind: string;
  data: unknown;
}

function assistantStep(
  status: 'running' | 'settled' | 'interrupted',
  blocks: readonly unknown[],
  turn = 1,
  step = 1,
): TestNode {
  return { kind: 'assistant-step', data: { status, blocks, turn, step, time: 1 } };
}

function toolNode(root: unknown): TestNode {
  return { kind: 'tool-call', data: { root } };
}

interface ChatSpec {
  readonly nodes?: Record<string, TestNode>;
  readonly turnOrder?: readonly number[];
  readonly byTurn?: Record<number, readonly string[]>;
}

/** 最小可用的当前 ChatSnapshot：最新 turn → locations.getTurn → nodes.get。 */
function chat(spec: ChatSpec = {}) {
  const nodes = spec.nodes ?? {};
  const keys = Object.keys(nodes);
  const turnOrder = spec.turnOrder ?? [1];
  const byTurn = spec.byTurn ?? { 1: keys };
  return {
    timeline: { turnOrder },
    locations: { getTurn: (turn: number) => byTurn[turn] ?? [] },
    nodes: { get: (key: string) => nodes[key], values: () => keys.map((key) => nodes[key]) },
  };
}

/** 一个流式文本块的第 n 个 token：每个 n 都是全新的 node / blocks / block。 */
function tokenChat(n: number) {
  return chat({ nodes: { a: assistantStep('running', [{ kind: 'text', text: '字'.repeat(n) }]) } });
}

// ── 选择器：只回原始值 ──

test('stream selector: 300 个 token 换 300 次 blocks，选择器的值一次都不翻', () => {
  let value = selectStreamRaw(tokenChat(0));
  assert.equal(value, 'text');
  assert.equal(typeof value, 'string', '选择器必须只回原始值');

  for (let n = 1; n <= 300; n++) {
    // 每个 token：新的 node、新的 blocks 数组、新的 block、新的字符串。
    const next = selectStreamRaw(tokenChat(n));
    // store 的订阅比较就是这一句（Object.is）—— 它不翻，DockPet 就不重渲染。
    assert.ok(Object.is(value, next), `第 ${n} 个 token 让选择器的值翻了`);
    value = next;
  }
  assert.equal(normalizeStreamKind(value), 'text');
});

test('stream selector: 只有 block 类型真的换了才翻', () => {
  const seen: Array<string | null> = [];
  for (const kind of ['reasoning', 'text', 'tool-call']) {
    // 同一个 kind 里夹一个 token 变化，值必须不变。
    const a = selectStreamRaw(chat({ nodes: { a: assistantStep('running', [{ kind, text: 'a' }]) } }));
    const b = selectStreamRaw(chat({ nodes: { a: assistantStep('running', [{ kind, text: 'a'.repeat(500) }]) } }));
    assert.ok(Object.is(a, b));
    seen.push(a);
  }
  assert.deepEqual(seen, ['reasoning', 'text', 'tool-call']);
  assert.equal(normalizeStreamKind(seen[0]), 'reasoning');
});

test('stream selector: 只看最后一个 block、只认 running、只看最新 turn', () => {
  const last = chat({ nodes: { a: assistantStep('running', [{ kind: 'reasoning' }, { kind: 'tool-call' }]) } });
  assert.equal(selectStreamRaw(last), 'tool-call');
  assert.equal(normalizeStreamKind(selectStreamRaw(last)), 'tool-call');

  assert.equal(selectStreamRaw(chat({ nodes: { a: assistantStep('settled', [{ kind: 'text' }]) } })), null);
  assert.equal(selectStreamRaw(chat()), null);
  assert.equal(selectStreamRaw(null), null);

  // 最新 turn 只有用户消息：更早 turn 里残留的 running 不算当前流式。
  const older = chat({
    turnOrder: [1, 2],
    byTurn: { 1: ['a'], 2: ['b'] },
    nodes: {
      a: assistantStep('running', [{ kind: 'text' }], 1, 1),
      b: { kind: 'user', data: {} },
    },
  });
  assert.equal(selectStreamRaw(older), null);

  // 最新 turn 里的 streaming step 才是当前流式。
  const live = chat({
    turnOrder: [1, 2],
    byTurn: { 1: ['a'], 2: ['b'] },
    nodes: {
      a: assistantStep('running', [{ kind: 'text' }], 1, 1),
      b: assistantStep('running', [{ kind: 'reasoning' }], 2, 1),
    },
  });
  assert.equal(selectStreamRaw(live), 'reasoning');
});

test('stream selector: 没有 timeline/locations 时退回 nodes.values，形状坏了也不抛', () => {
  const fallback = { nodes: { values: () => [assistantStep('running', [{ kind: 'reasoning' }])] } };
  assert.equal(selectStreamRaw(fallback), 'reasoning');
  assert.equal(selectStreamRaw({}), null);
  assert.equal(selectStreamRaw({ nodes: { values: () => 'not-an-array' } }), null);
});

// ── 形状守卫：与 V4 之前逐例相同 ──

/** V4 之前的实现（原样复刻，只为了对拍）：归一化的结果不许有一点差别。 */
function legacyToStreamKind(partial: unknown): string | null {
  if (!partial || typeof partial !== 'object') return null;
  const blocks = (partial as Record<string, unknown>).blocks;
  if (!Array.isArray(blocks) || !blocks.length) return null;
  const last = blocks[blocks.length - 1];
  if (!last || typeof last !== 'object') return null;
  const raw = (last as Record<string, unknown>).kind;
  const kind = typeof raw === 'string' && raw ? raw : undefined;
  if (kind === 'reasoning') return 'reasoning';
  if (kind === 'text') return 'text';
  if (kind === 'tool-call') return 'tool-call';
  return 'other';
}

const SHAPES: unknown[] = [
  null, undefined, 0, 'text', [], {}, { blocks: null }, { blocks: [] }, { blocks: {} },
  { blocks: [null] }, { blocks: ['x'] }, { blocks: [{}] }, { blocks: [{ kind: '' }] },
  { blocks: [{ kind: 42 }] }, { blocks: [{ kind: null }] }, { blocks: [{ kind: 'image' }] },
  { blocks: [{ kind: 'text' }] }, { blocks: [{ kind: 'reasoning' }] }, { blocks: [{ kind: 'tool-call' }] },
  { blocks: [{ kind: 'text' }, { kind: 'reasoning' }] }, { blocks: [{ kind: 'text' }, null] },
];

test('shape guard: toStreamKind 与老实现逐例一致，且不会抛', () => {
  for (const partial of SHAPES) {
    const legacy = legacyToStreamKind(partial);
    assert.equal(toStreamKind(partial), legacy, '对不上：' + JSON.stringify(partial));
  }
});

test('shape guard: 选择器只回原始值，且归一化后就是 toStreamKind', () => {
  for (const partial of SHAPES) {
    const raw = toStreamKindRaw(partial);
    assert.ok(raw === null || typeof raw === 'string', '选择器回了非原始值');
    // 这条不变式就是 hook 的全部依据：选择器取原始值 → 归一化 → 与老读数完全相同。
    assert.equal(normalizeStreamKind(raw), toStreamKind(partial));
  }
});

test('shape guard: "有 block 但 kind 讲不通" 与 "没有 block" 是两个不同的值', () => {
  // 老实现把前者归一化成 other、后者 to null —— `lineKey` 里两者不是同一个签名，
  // 所以选择器必须能把它们分开（否则 facts.stream 会从 'other' 悄悄掉成 null）。
  const noBlock = toStreamKindRaw({ blocks: [] });
  const oddKind = toStreamKindRaw({ blocks: [{}] });
  assert.equal(noBlock, null);
  assert.notEqual(oddKind, null);
  assert.equal(normalizeStreamKind(oddKind), 'other');
  // 而且"讲不通"的各种形状必须给出**同一个**稳定记号（否则会出现假的类型切换）。
  assert.ok(Object.is(oddKind, toStreamKindRaw({ blocks: [{ kind: 42 }] })));
  assert.ok(Object.is(oddKind, toStreamKindRaw({ blocks: [{ kind: null }] })));
  assert.ok(Object.is(oddKind, toStreamKindRaw({ blocks: ['x', {}] })));
  // 空串 kind 走的是"未知"那一支（老语义），但它自己是稳定的原始值。
  assert.equal(toStreamKindRaw({ blocks: [{ kind: '' }] }), '');
  assert.equal(normalizeStreamKind(''), 'other');
});

// ── 数据推导：内容签名 memo ──

const inputs = (over: Partial<SeatInputs> = {}): SeatInputs => ({
  busy: false,
  queued: 0,
  errored: false,
  unread: false,
  pending: null,
  tools: [],
  stream: 'text',
  sleeping: false,
  ...over,
});

test('facts: 一次流式回答（300 个 token）只拿同一个 facts 引用', () => {
  let slot: FactsSlot | null = null;
  // 第 0 帧：token 落进文本块 = store 通知一次 = DockPet 重渲染一次。
  slot = memoFacts(slot, inputs(), 1000);
  const first = slot.facts;
  assert.equal(first.stream, 'text');

  for (let n = 1; n <= 300; n++) {
    // 每次渲染都是**新对象**（内容相同）—— 老实现会在这里新建一份 facts。
    slot = memoFacts(slot, inputs(), 1000 + n * 16);
    assert.equal(slot.facts, first, `第 ${n} 个 token 重建了 facts`);
  }
});

test('facts: 输入内容没变就不换对象，真的变了才换', () => {
  let slot = memoFacts(null, inputs(), 1000);
  const base = slot.facts;

  // tools 数组是**新数组、内容相同**（store 偶尔会这样重建）。
  slot = memoFacts(slot, inputs({ tools: [{ name: 'bash', argsRaw: '{"command":"ls"}' }] }), 1016);
  const withTool = slot.facts;
  assert.notEqual(withTool, base);
  assert.equal(withTool.tools.length, 1);
  slot = memoFacts(slot, inputs({ tools: [{ name: 'bash', argsRaw: '{"command":"ls"}' }] }), 1032);
  assert.equal(slot.facts, withTool);

  for (const changed of [
    inputs({ busy: true }),
    inputs({ errored: true }),
    inputs({ unread: true }),
    inputs({ queued: 2 }),
    inputs({ sleeping: true }),
    inputs({ stream: 'reasoning' }),
    inputs({ pending: { kind: 'approval', toolName: 'bash' } }),
  ]) {
    assert.notEqual(memoFacts(slot, changed, 1048).facts, slot.facts, '输入变了却复用了旧 facts');
  }
});

test('facts: buildFacts 把 inputs 如实折进 PetFacts', () => {
  const pending = { kind: 'question' as const, questions: 3 };
  const tools: RunningToolFact[] = [{ name: 'grep', argsRaw: '{"pattern":"x"}', turn: 2, step: 1 }];
  const facts = buildFacts(inputs({ busy: true, queued: 1, errored: true, unread: true, pending, tools, stream: 'tool-call', sleeping: false }), 777);
  assert.deepEqual(facts.pending, pending);
  assert.deepEqual(facts.tools, tools);
  assert.equal(facts.running, true);
  assert.equal(facts.errored, true);
  assert.equal(facts.unread, true);
  assert.equal(facts.queued, 1);
  assert.equal(facts.stream, 'tool-call');
  assert.equal(facts.idleMs, 0);
  assert.equal(facts.now, 777);
  assert.equal(buildFacts(inputs({ sleeping: true }), 0).idleMs > 0, true);
});

test('facts: 只有"带开始时间的调用在跑"时 now 才参与派生（{secs} 与 slow 判定）', () => {
  assert.equal(needsNow(inputs()), false);
  assert.equal(needsNow(inputs({ busy: true, tools: [{ name: 'bash' }] })), false);
  assert.equal(needsNow(inputs({ busy: true, tools: [{ name: 'bash', time: 500 }] })), true);
  assert.equal(needsNow(inputs({ busy: true, tools: [{ name: 'bash', time: 500 }, { name: 'read' }] })), true);

  // 没有 time：now 钉在上一份上（没有任何一处读它）。
  let slot = memoFacts(null, inputs({ stream: 'reasoning' }), 1000);
  slot = memoFacts(slot, inputs({ stream: 'reasoning' }), 9000);
  assert.equal(slot.facts.now, 1000);

  // 有 time：每一次渲染都拿到新鲜的 now —— 否则 slow 翻不过去、{secs} 会停在旧数。
  let live = memoFacts(null, inputs({ busy: true, tools: [{ name: 'bash', time: 500 }] }), 1000);
  const first = live.facts;
  live = memoFacts(live, inputs({ busy: true, tools: [{ name: 'bash', time: 500 }] }), 2000);
  assert.notEqual(live.facts, first);
  assert.equal(live.facts.now, 2000);
});

test('tools: 新的 tool-call 节点 → RunningToolFact，结果、空名和坏形状都跳过', () => {
  const preparing = { phase: 'preparing', name: 'read', turn: 1, step: 1, time: 10, subCalls: [{}] };
  const started = {
    phase: 'start', name: 'bash', argsRaw: '{"command":"ls"}',
    turn: 1, step: 1, time: 11, subCalls: [],
  };
  const settled = { kind: 'tool-result', callId: 'c1', name: 'grep', subCalls: [] };
  const tools = selectRunningTools(chat({
    nodes: {
      p: toolNode(preparing),
      s: toolNode(started),
      done: toolNode(settled),
      nameless: toolNode({ ...started, name: '' }),
      malformed: { kind: 'tool-call', data: 'nope' },
      unrelated: assistantStep('running', [{ kind: 'text' }]),
    },
  }));
  assert.deepEqual(tools, [
    { name: 'read', phase: 'preparing', argsRaw: undefined, turn: 1, step: 1, time: 10, subCalls: 1 },
    { name: 'bash', phase: 'start', argsRaw: '{"command":"ls"}', turn: 1, step: 1, time: 11, subCalls: 0 },
  ]);

  // 最新 turn 只看自己的节点；更早 turn 里残留的 running 工具不算现在的活。
  const older = chat({
    turnOrder: [1, 2],
    byTurn: { 1: ['t'], 2: ['u'] },
    nodes: { t: toolNode(started), u: { kind: 'user', data: {} } },
  });
  assert.deepEqual(selectRunningTools(older), []);
  const live = chat({
    turnOrder: [1, 2],
    byTurn: { 1: [], 2: ['t'] },
    nodes: { t: toolNode(started) },
  });
  assert.equal(selectRunningTools(live)[0].name, 'bash');

  // 没有 timeline/locations 时退回 nodes.values。
  const fallback = { nodes: { values: () => [toolNode(started)] } };
  assert.equal(selectRunningTools(fallback)[0].name, 'bash');
  assert.deepEqual(selectRunningTools(null), []);
  assert.deepEqual(selectRunningTools({}), []);
});

test('tools: useChat 选择器 + sameTools 让内容相同的帧保留同一个数组引用', () => {
  const root = (name: string) => ({
    phase: 'start', name, argsRaw: '{"command":"ls"}',
    turn: 1, step: 1, time: 11, subCalls: [],
  });
  const first = selectRunningTools(chat({ nodes: { t: toolNode(root('bash')) } }));
  assert.equal(first.length, 1);

  // 新快照 → selector 每次都建新数组；hook 的 equality（sameTools）判定内容相同，
  // 保留上一份选择结果（useSyncExternalStoreWithSelector 的行为）。
  let selected = first;
  for (let n = 0; n < 300; n++) {
    const next = selectRunningTools(chat({ nodes: { t: toolNode(root('bash')) } }));
    assert.notEqual(next, first, 'selector 本身返回了新数组');
    if (!sameTools(selected, next)) selected = next;
  }
  assert.equal(selected, first, '内容相同却换了引用，hook 会把新数组交给下游');

  // 内容真的变了：equality 判定不等，接受新数组。
  const changed = selectRunningTools(chat({ nodes: { t: toolNode(root('read')) } }));
  assert.equal(sameTools(selected, changed), false);
  selected = changed;
  assert.equal(selected[0].name, 'read');
});

test('memoValue: 输入引用没变时**不调用** make（稳态零分配）', () => {
  let built = 0;
  const make = () => { built += 1; return toRunningTools([]); };
  const first = memoValue(null, 'raw', make, sameTools);
  assert.equal(built, 1);
  const second = memoValue(first, 'raw', make, sameTools);
  assert.equal(built, 1, '输入没变却又解析了一遍');
  assert.equal(second, first);

  // 没有 same 的时候也一样：引用相同就短路。
  const third = memoValue(second, 'raw', make);
  assert.equal(third, second);
  assert.equal(built, 1);
});

test('pending: 内容相等就复用同一个事实对象', () => {
  const interaction = { kind: 'approval', toolName: 'bash', displayReason: 'rm -rf' };
  let slot: MemoSlot<ReturnType<typeof toPendingFact>> | null = null;
  slot = memoValue(slot, interaction, () => toPendingFact(interaction), samePending);
  const pending = slot.value;
  assert.deepEqual(pending, { kind: 'approval', toolName: 'bash', reason: 'rm -rf' });

  // 新实例、同样内容（宿主偶尔会重建实例）。
  const rebuilt = { kind: 'approval', toolName: 'bash', displayReason: 'rm -rf' };
  slot = memoValue(slot, rebuilt, () => toPendingFact(rebuilt), samePending);
  assert.equal(slot.value, pending, '内容相同却换了引用');

  const other = { kind: 'question', questions: [{}, {}] };
  slot = memoValue(slot, other, () => toPendingFact(other), samePending);
  assert.deepEqual(slot.value, { kind: 'question', questions: 2 });
  assert.equal(samePending(null, null), true);
  assert.equal(samePending(null, { kind: 'approval' }), false);
});

test('sameSeatInputs / sameTools：按内容比，不按身份比', () => {
  assert.equal(sameSeatInputs(inputs(), inputs()), true);
  assert.equal(sameSeatInputs(inputs(), inputs({ stream: 'reasoning' })), false);
  assert.equal(sameSeatInputs(inputs(), inputs({ tools: [{ name: 'bash' }] })), false);
  assert.equal(sameSeatInputs(inputs({ tools: [{ name: 'bash' }] }), inputs({ tools: [{ name: 'bash' }] })), true);
  assert.equal(
    sameSeatInputs(inputs({ tools: [{ name: 'bash', time: 1 }] }), inputs({ tools: [{ name: 'bash', time: 2 }] })),
    false,
  );

  assert.equal(sameTools([], []), true);
  assert.equal(sameTools([], [{ name: 'bash' }]), false);
  assert.equal(sameTools([{ name: 'bash' }], [{ name: 'read' }]), false);
  assert.equal(sameTools([{ name: 'bash', subCalls: 2 }], [{ name: 'bash' }]), false);
  assert.equal(sameTools([{ name: 'bash', argsRaw: 'a' }], [{ name: 'bash', argsRaw: 'b' }]), false);
});
