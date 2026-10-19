// 弹窗那台小机器的内核：照顾机制（view/dock/care.ts）。
//
// 它守三件事，都是"没有窗口也会错"的那类：
//   · 衰减**不撒谎**：锚点那一刻就是存的值，之后线性落到 0，绝不为负、绝不为 NaN
//     （时钟跳了、别人写了个未来时间戳，都必须走这条路）；
//   · 脏数据**不进**仪表：非数字、越界、未来时间戳一样一样喂进来，读出来还是干净的；
//   · 喂食挑的**是真实存在的动作 id**：名单写在 care.ts 里，而 id 在 15 MB 冻结
//     catalog 里 —— 那张名单和素材脱钩过，所以这里对着 catalog 钉一次。

import test from 'node:test';
import assert from 'node:assert/strict';

import { CARE, EAT_ACTIONS, bump, careMeters, decay, pickEatAction, sanitizeCare } from '../src/view/dock/care.ts';
import { CATALOG } from '../src/skin/catalog.ts';

const HOUR = 3600_000;

test('衰减：锚点就是存的值，之后线性落到 0，永不越界', () => {
  assert.equal(decay(80, 1000, 1000, HOUR), 80, '锚点那一刻等于存的值');
  assert.equal(decay(80, 1000, 1000 + HOUR / 2, HOUR), 30, '半程掉一半（80 - 50）');
  assert.equal(decay(80, 1000, 1000 + HOUR, HOUR), 0, '走完窗口见底');
  assert.equal(decay(80, 1000, 1000 + 10 * HOUR, HOUR), 0, '过站之后不会变成负数');
  assert.equal(decay(80, 1000, 500, HOUR), 80, '锚点在未来（时钟回跳）时原样返回');
  assert.equal(decay(120, 1000, 1000, HOUR), 100, '存的值本来就超界也会被夹住');
});

test('衰减：窗口不合法时当作不衰减，而不是除出 NaN', () => {
  for (const windowMs of [0, -1, Number.NaN]) {
    const value = decay(60, 1000, 1000 + HOUR, windowMs);
    assert.equal(Number.isFinite(value), true, `windowMs=${windowMs} 不能给出 NaN`);
    assert.equal(value, 60);
  }
});

test('bump：涨不破 100，也掉不出 0', () => {
  assert.equal(bump(70, CARE.fullOnFeed), Math.min(100, 70 + CARE.fullOnFeed));
  assert.equal(bump(95, 30), 100);
  assert.equal(bump(0, -5), 0);
});

test('sanitize：未来时间戳、非数字、越界的值都进不了仪表', () => {
  const now = 10 * HOUR;
  assert.deepEqual(sanitizeCare(undefined, now), {});
  assert.deepEqual(sanitizeCare('nope', now), {});
  assert.deepEqual(sanitizeCare([1, 2], now), {});
  assert.deepEqual(sanitizeCare({ full: 50 }, now), {}, '只有值没有锚点，等于没记过');
  assert.deepEqual(sanitizeCare({ fullAt: now - HOUR }, now), {}, '只有锚点没有值，同样丢掉');
  assert.deepEqual(sanitizeCare({ full: 50, fullAt: now + 1 }, now), {}, '未来的锚点整项丢掉');
  assert.deepEqual(sanitizeCare({ full: 50, fullAt: now - HOUR, joy: 70, joyAt: now - HOUR }, now),
    { full: 50, fullAt: now - HOUR, joy: 70, joyAt: now - HOUR }, '干净的一对原样留下');
  assert.deepEqual(sanitizeCare({ full: 500, fullAt: now - HOUR, joy: -20, joyAt: now - HOUR }, now),
    { full: 100, fullAt: now - HOUR, joy: 0, joyAt: now - HOUR }, '越界的值夹到 0..100');
  assert.deepEqual(sanitizeCare({ full: Number.NaN, fullAt: now - HOUR, joy: Infinity, joyAt: now - HOUR }, now),
    {}, 'NaN / Infinity 不是数字');
  assert.deepEqual(sanitizeCare({ full: 50, fullAt: now - HOUR, extra: 'x' }, now),
    { full: 50, fullAt: now - HOUR }, '不认识的字段不跟着回来');
});

test('仪表：从没照顾过 = 起始值且不衰减，也不报"饿"', () => {
  const now = 10 * HOUR;
  const meters = careMeters(undefined, now);
  assert.equal(meters.full, CARE.start);
  assert.equal(meters.joy, CARE.start);
  assert.equal(meters.hungry, false, `${CARE.start} 不该低于 ${CARE.lowAt}`);
  assert.equal(meters.lonely, false);
});

test('仪表：喂过之后随时间回落，落到阈值以下才算饿', () => {
  const at = 100 * HOUR;
  const fed = { full: bump(CARE.start, CARE.fullOnFeed), fullAt: at };
  assert.equal(Math.round(careMeters(fed, at).full), fed.full, '喂完立刻读就是那个值');
  assert.equal(careMeters(fed, at).hungry, fed.full < CARE.lowAt);

  const half = careMeters(fed, at + CARE.fullWindowMs / 2);
  assert.equal(Math.round(half.full), Math.round(fed.full - 50), '半程掉 50 点：一个窗口正好掉 100');
  assert.equal(careMeters(fed, at + CARE.fullWindowMs).hungry, true, '窗口走完一定饿');
  // 单调：时间往前走，读数只会往下。
  let last = 101;
  for (let i = 0; i <= 10; i += 1) {
    const value = careMeters(fed, at + (CARE.fullWindowMs * i) / 10).full;
    assert.ok(value <= last + 1e-9, `第 ${i} 步不该比上一步高`);
    last = value;
  }
  // 心情不受喂食影响（各记各的锚点）。
  assert.equal(careMeters(fed, at).joy, CARE.start);
});

test('喂食名单：按偏好顺序挑第一个真的存在的 id', () => {
  assert.equal(pickEatAction([]), null, '一个都没有时退回 null，而不是求一个不存在的 id');
  assert.equal(pickEatAction(['unknown', 'xie-daima']), null);
  assert.equal(pickEatAction(EAT_ACTIONS), EAT_ACTIONS[0], '全都在就挑最想吃的那口');
  assert.equal(pickEatAction(new Set([EAT_ACTIONS[1], EAT_ACTIONS[2]])), EAT_ACTIONS[1]);
  assert.equal(pickEatAction(new Set([EAT_ACTIONS[5]])), EAT_ACTIONS[5], 'Set 和数组一样能用');
  assert.equal(pickEatAction([EAT_ACTIONS[3]]), EAT_ACTIONS[3]);
});

test('喂食名单里的 id 在冻结的 catalog 里真的存在', () => {
  const art = CATALOG['whale-chan'];
  assert.ok(art, '内置皮肤不见了');
  const ids = new Set(art.actions.map((action) => action.id));
  for (const id of EAT_ACTIONS) {
    assert.ok(ids.has(id), `catalog 里没有这个动作：${id}`);
  }
  assert.equal(pickEatAction(ids), EAT_ACTIONS[0], '内置皮肤必须能演第一个候选');
});
