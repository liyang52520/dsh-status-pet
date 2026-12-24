// 弹窗里那只宠物「真的在走」的那套策略（src/behavior/roam.ts）。
//
// 它守四件事，全是"没有浏览器也会错"的那类：
//   · 她**走不出屏幕**：位置永远落在可走范围里 —— NaN / 无穷 / 越界的随机源都不能
//     让她越界（像素画里没有"差不多在屏幕内"这回事）；
//   · 她**真的在动**：起步、朝目标推进、走到就停、歇一会儿再走 —— 位置确实变了，
//     而不是动画在动、人还杵在原地；
//   · 时间**帧率无关**：按上一次推进的时刻算 dt，且一帧最多走 ROAM.maxStepMs 那么
//     远（从后台标签页回来、时钟跳一下，都不该让她瞬移）；
//   · 走路动作**是真实存在的 id**：名单写在 roam.ts 里、id 在 37 MB 冻结 catalog 里，
//     对着 catalog 钉一次。

import test from 'node:test';
import assert from 'node:assert/strict';

import { ROAM, WALK_ACTIONS, createRoam, mirrorForFacing, pickWalkAction, roamWalkable, stepRoam } from '../src/behavior/roam.ts';
import type { RoamPose } from '../src/behavior/roam.ts';
import { walkActionFor } from '../src/skin/walk.ts';
import { CATALOG } from '../src/skin/catalog.ts';

/** 一个确定的伪随机源：同一个种子给同一串数，于是"她会不会走出边界"这类断言可重复。 */
function lcg(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 按固定帧长跑一段时间，把每一帧的姿势收下来。 */
function simulate(span: number, random: () => number, ticks: number, dt = 16) {
  const state = createRoam(0, span, random);
  const poses: RoamPose[] = [];
  let now = 0;
  for (let i = 0; i < ticks; i++) {
    now += dt;
    poses.push(stepRoam(state, { now, span, random }));
  }
  return { state, poses, now };
}

test('roam: 一睁眼是站在正中的，不是贴着边', () => {
  const state = createRoam(1000, 70, () => 0);
  assert.equal(state.x, 35, 'span/2 就是"居中"那一档');
  assert.equal(state.phase, 'rest');
  assert.equal(state.facing, 1);
  assert.ok(state.until > 1000, '先歇一会儿再决定去哪儿');

  const pose = stepRoam(state, { now: 1000, span: 70, random: () => 0 });
  assert.equal(pose.walking, false);
  assert.equal(pose.x, 35, '歇着的时候一动不动');
});

test('roam: 可走范围太窄（或压根没量到）时不走，只是站好', () => {
  assert.equal(roamWalkable(ROAM.minSpanPx - 1), false);
  assert.equal(roamWalkable(ROAM.minSpanPx), true);
  assert.equal(roamWalkable(Number.NaN), false);

  for (const span of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, ROAM.minSpanPx - 1]) {
    const { poses } = simulate(span, lcg(7), 400);
    const want = Number.isFinite(span) && span > 0 ? span / 2 : 0;
    for (const pose of poses) {
      assert.equal(pose.walking, false, `span=${span} 不该走`);
      assert.equal(pose.x, want, `span=${span} 应当留在居中`);
    }
  }
});

test('roam: 起步 → 朝目标走 → 走到了就停，两个方向都会走', () => {
  const span = 70;
  // 0.9 会抽到「一路走到尽头」那一档、两边都够时往右走：先到右端，再折回左端。
  const random = () => 0.9;
  const { poses } = simulate(span, random, 4000);
  const lo = ROAM.edgePx;
  const hi = span - ROAM.edgePx;
  const facings = new Set<number>();
  let walkingTicks = 0;

  for (const pose of poses) {
    assert.ok(Number.isFinite(pose.x), '位置不能是 NaN');
    assert.ok(pose.x >= 0 && pose.x <= span, `永远在可走范围里（${pose.x}）`);
    if (pose.walking) {
      walkingTicks += 1;
      facings.add(pose.facing);
    }
  }

  assert.deepEqual([...facings].sort(), [-1, 1], '两个方向都走过（朝向不是摆设）');
  assert.ok(poses.some((pose) => pose.x === lo), '真的走到了左端');
  assert.ok(poses.some((pose) => pose.x === hi), '真的走到了右端');
  // 散步是插曲：大部分时间她应该是站着的（走 2.4s / 歇 3.5s 上下）。
  assert.ok(walkingTicks > 0);
  assert.ok(walkingTicks < poses.length * 0.7, `走路占比过高：${walkingTicks}/${poses.length}`);
});

test('roam: 每趟的距离和歇的时间都真的在变（不是钟摆）', () => {
  const span = 88;
  const random = lcg(11);
  const state = createRoam(0, span, random);
  const walks: number[] = [];
  const rests: number[] = [];
  let now = 0;
  let lastPhase = state.phase;
  let walkFrom = state.x;
  let restAt = 0;
  for (let i = 0; i < 60 * 60 * 5; i++) {
    now += 16;
    stepRoam(state, { now, span, random });
    if (state.phase === 'walk' && lastPhase !== 'walk') {
      walkFrom = state.x;
      rests.push(now - restAt);
    } else if (state.phase === 'rest' && lastPhase === 'walk') {
      walks.push(Math.abs(state.x - walkFrom));
      restAt = now;
    }
    lastPhase = state.phase;
  }

  assert.ok(walks.length >= 5, `走得太少，样本不够：${walks.length}`);
  const spread = Math.max(...walks) - Math.min(...walks);
  assert.ok(spread > 20, `每趟距离太像了：${walks.map((d) => d.toFixed(1)).join(', ')}`);
  const shortestRest = Math.min(...rests);
  const longestRest = Math.max(...rests);
  assert.ok(longestRest > shortestRest * 3, `歇的节奏太均匀：${rests.map((ms) => Math.round(ms)).join(', ')}`);
  assert.ok(shortestRest < 3000, `缺「歇一小拍接着走」：${Math.round(shortestRest)}`);
  assert.ok(longestRest > 8000, `缺「长时间站着」：${Math.round(longestRest)}`);
});

test('roam: 走路时朝向跟着移动方向，站着时不动', () => {
  const span = 70;
  const random = () => 0;
  const state = createRoam(0, span, random);
  let now = 0;
  let lastX = state.x;
  for (let i = 0; i < 2000; i++) {
    now += 16;
    const wasWalking = state.phase === 'walk';
    const before = state.x;
    const pose = stepRoam(state, { now, span, random });
    if (pose.walking) {
      const moved = pose.x - before;
      if (Math.abs(moved) > 1e-9) {
        assert.equal(pose.facing, moved > 0 ? 1 : -1, '朝哪边走就朝哪边看');
      }
    } else if (!wasWalking) {
      // 一直站着：位置一个像素都不该被推进（收尾的那一帧不算 —— 她正好走到位）。
      assert.equal(pose.x, before, '站着的时候位置不该被推进');
    }
    lastX = pose.x;
  }
  assert.ok(Number.isFinite(lastX));
});

test('roam: 按时间推进（帧率无关），一帧最多走 maxStepMs 那么远', () => {
  const span = 70;
  const random = () => 0;
  const state = createRoam(0, span, random);
  const wake = ROAM.wakeRestMs[0];

  // 到点起步：这一步只看时刻，不看走了几帧。
  stepRoam(state, { now: wake, span, random });
  assert.equal(state.phase, 'walk');

  const start = state.x;
  const fine = stepRoam(state, { now: wake + 16, span, random });
  assert.ok(Math.abs(start - fine.x - (ROAM.speed * 16) / 1000) < 1e-9, '16ms 就走 16ms 的路');

  // 200ms 的一帧（卡了一下）：钳到 maxStepMs，而不是一口气走 3px。
  const coarse = stepRoam(state, { now: wake + 216, span, random });
  const moved = Math.abs(fine.x - coarse.x);
  assert.ok(moved <= (ROAM.speed * ROAM.maxStepMs) / 1000 + 1e-9, `一帧走太远：${moved}`);
  assert.ok(moved > 0, '但也不能不动');
});

test('roam: 时钟跳变（后台回来）不会瞬移 —— 到点就停在原地', () => {
  const span = 70;
  const random = () => 0;
  const state = createRoam(0, span, random);
  stepRoam(state, { now: ROAM.wakeRestMs[0], span, random });
  const parked = state.x;
  // 十分钟之后才回来：这一趟的截止早过了。 该停在原地，而不是"补走"或跳到目标。
  const pose = stepRoam(state, { now: ROAM.wakeRestMs[0] + 600_000, span, random });
  assert.equal(pose.walking, false);
  assert.equal(pose.x, parked);
});

test('roam: 坏随机源也走不出屏幕，也走不出 NaN', () => {
  const span = 70;
  const bad: Array<() => number> = [
    () => Number.NaN,
    () => Number.POSITIVE_INFINITY,
    () => -1,
    () => 2,
    () => 1,
  ];
  for (const random of bad) {
    const { poses } = simulate(span, random, 800);
    for (const pose of poses) {
      assert.ok(Number.isFinite(pose.x), '位置必须是有限数');
      assert.ok(pose.x >= 0 && pose.x <= span, `永远在可走范围里（${pose.x}）`);
      assert.equal(pose.facing === 1 || pose.facing === -1, true);
    }
  }
});

test('roam: 坏时刻只是"这一帧没发生"，不会永久污染位置', () => {
  const span = 70;
  const random = () => 0;
  const state = createRoam(1000, span, random);
  // 起步、走两步，让状态处于"走着"。
  stepRoam(state, { now: 1000 + ROAM.wakeRestMs[0], span, random });
  let now = 1000 + ROAM.wakeRestMs[0];
  for (let i = 0; i < 5; i++) {
    now += 16;
    stepRoam(state, { now, span, random });
  }
  const parked = state.x;
  assert.equal(state.phase, 'walk');

  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const pose = stepRoam(state, { now: bad, span, random });
    assert.ok(Number.isFinite(pose.x), `now=${bad} 之后位置仍是有限的`);
    assert.equal(pose.x, parked, '这一帧什么都没发生');
    assert.ok(Number.isFinite(state.at), '锚点时刻没有被写坏');
  }

  // 继续用真实时刻推进：她仍然在正常地走。
  now += 16;
  const resumed = stepRoam(state, { now, span, random });
  assert.ok(resumed.x < parked, '接着朝目标走，没有被毒住');
});

test('roam: 出生时刻是坏值时，她仍然会自己起步', () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const random = () => 0;
    const state = createRoam(bad, 70, random);
    // `until` 一旦算成 NaN/Infinity，"到点起步"就永远为假 —— 她会永远站着。
    assert.ok(Number.isFinite(state.at), `createRoam(${bad}) 的锚点时刻不能是坏的`);
    assert.ok(Number.isFinite(state.until), `createRoam(${bad}) 的截止时刻不能是坏的`);

    let now = 0;
    let walked = false;
    for (let i = 0; i < 300 && !walked; i++) {
      now += 16;
      if (stepRoam(state, { now, span: 70, random }).walking) walked = true;
    }
    assert.equal(walked, true, `createRoam(${bad}) 之后她仍然走起来了`);
  }
});

test('roam: 每颗种子都守得住边界（大批量重复）', () => {
  const span = 68; // 不是偶数：取整那条路上也钉一下
  for (let seed = 1; seed <= 60; seed++) {
    const { poses } = simulate(span, lcg(seed), 1500);
    for (const pose of poses) {
      assert.ok(Number.isFinite(pose.x) && pose.x >= 0 && pose.x <= span, `seed=${seed} x=${pose.x}`);
    }
  }
});

test('roam: 素材朝左，所以向右走才镜像（翻反了就是动画朝右、人朝左）', () => {
  assert.equal(mirrorForFacing(1), true, '向右走必须翻成朝右');
  assert.equal(mirrorForFacing(-1), false, '向左走保持素材本来的朝向');
});

test('walk actions: 首选是能一直迈腿的 8 帧循环（朝左、首尾相接）', () => {
  assert.equal(WALK_ACTIONS[0], 'yuandi-zuozhuan-benpao');
  const art = CATALOG['whale-chan'];
  const action = art.actions.find((candidate) => candidate.id === WALK_ACTIONS[0]);
  assert.ok(action, '首选走路动作必须真实存在');
  assert.ok(action.frames.length >= 2 && action.frames.length <= 8, '迈步循环是一组短帧');
});

test('pickWalkAction: 偏好顺序、缺失退回 null、Set 与数组一样', () => {
  assert.equal(pickWalkAction([]), null, '一个都没有时退回 null，而不是求一个不存在的 id');
  assert.equal(pickWalkAction(['unknown', 'xie-daima']), null);
  assert.equal(pickWalkAction(WALK_ACTIONS), WALK_ACTIONS[0], '全都在就挑最像走路的那一个');
  assert.equal(pickWalkAction(new Set([WALK_ACTIONS[1], WALK_ACTIONS[2]])), WALK_ACTIONS[1]);
  assert.equal(pickWalkAction(new Set([WALK_ACTIONS[2]])), WALK_ACTIONS[2], 'Set 和数组一样能用');
  assert.equal(pickWalkAction([WALK_ACTIONS[2], WALK_ACTIONS[0]]), WALK_ACTIONS[0], '顺序看名单，不看入参');
});

test('walkActionFor: 内置皮肤挑得出走路动作，外来皮肤退 null', () => {
  const art = CATALOG['whale-chan'];
  assert.ok(art, '内置皮肤必须还在');
  const ids = art.actions.map((action) => action.id);

  for (const id of WALK_ACTIONS) {
    assert.ok(ids.includes(id), `WALK_ACTIONS 里的 ${id} 在 catalog 里并不存在`);
  }
  assert.equal(pickWalkAction(ids), WALK_ACTIONS[0], '内置皮肤必须能演第一个候选');

  // 不在内置名单里的皮肤：不猜、不抛，直接不走。
  assert.equal(walkActionFor('not-a-skin'), null);
});
