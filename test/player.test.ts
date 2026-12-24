// 导演（src/player/timeline.ts）与停留策略（src/player/rotation.ts）的纯逻辑单测。
//
// 这里刻意**不**用真实 catalog：手搭两三个动作就足以把语义钉死 —— 乐句怎么正向放一遍、
// 状态切换怎么稳定/退场、动作怎么不重样、限期怎么报。 全部用手摇时间驱动。

import test from 'node:test';
import assert from 'node:assert/strict';

import { createPlayback, stepPlayback } from '../src/player/timeline.ts';
import type { PlaybackState, TickInput, TickResult } from '../src/player/timeline.ts';
import { playsFor } from '../src/player/rotation.ts';
import type { AnimationPolicy } from '../src/player/rotation.ts';
import { phraseOf } from '../src/player/phrase.ts';
import { cycleMsOf } from '../src/skin/resolve.ts';
import type { ResolvedAnimation, ResolvedFrame } from '../src/skin/resolve.ts';
import type { Sprite } from '../src/skin/model.ts';
import type { Tone } from '../src/behavior/vocabulary.ts';

// A sprite is only ever handed back to a canvas; the reducer never reads it.
const SPRITE = { w: 1, h: 1, px: new Uint8Array(1), dx: 0, dy: 0 } as unknown as Sprite;

function frame(ms: number): ResolvedFrame {
  return { ms, sprite: SPRITE, dx: 0, dy: 0 };
}

function anim(msList: number[], id?: string, tone?: Tone): ResolvedAnimation {
  return { id, tone, frames: msList.map(frame) };
}

/** 一遍乐句就换动作：单动画时完全确定。 */
const ONE_PLAY: AnimationPolicy = { minPlays: 1, jitter: 0 };

/** 确定性伪随机（跨机器可复现）。 */
function seeded(seed = 1): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

function tick(p: PlaybackState, over: Partial<TickInput> = {}): TickResult {
  return stepPlayback(
    {
      now: 0,
      state: 'idle',
      animations: [anim([100, 200, 300])],
      minDwellMs: 150,
      reduced: false,
      policy: ONE_PLAY,
      ...over,
    },
    p,
  );
}

/** 只在导演自己报出来的「下一次需要我」的时刻推进 —— 和真实限期时钟同构。 */
function drive(
  animations: ResolvedAnimation[],
  state: string,
  until: number,
  opts: {
    policy?: AnimationPolicy;
    reduced?: boolean;
    seed?: number;
  } = {},
) {
  const random = seeded(opts.seed ?? 1);
  const p = createPlayback(0);
  const steps: { t: number; state: string; actionId: string | null; animationIndex: number; frameIndex: number }[] = [];
  let t = 0;
  let guard = 0;
  while (t <= until && guard++ < 100_000) {
    const r = stepPlayback(
      {
        now: t,
        state,
        animations,
        minDwellMs: 150,
        reduced: opts.reduced ?? false,
        policy: opts.policy ?? ONE_PLAY,
        random,
        mirror: null,
      },
      p,
    );
    steps.push({
      t,
      state: r.state,
      actionId: r.actionId,
      animationIndex: r.animationIndex,
      frameIndex: r.frameIndex,
    });
    if (r.nextChangeMs === Infinity) break;
    t += r.nextChangeMs > 0 ? r.nextChangeMs : 1;
  }
  return { steps, p };
}

test('phrase: one play walks 0→1→2 forward once at the frames\' own durations', () => {
  const a = anim([100, 200, 300]);
  const list = [a];
  const p = createPlayback(0);
  const at = (now: number) => tick(p, { now, animations: list }).frame;

  // keys [0,1,2] at [0,100,300); total 600.
  assert.equal(at(0), a.frames[0]);
  assert.equal(at(99), a.frames[0]);
  assert.equal(at(100), a.frames[1], 'a frame boundary belongs to the NEXT key');
  assert.equal(at(299), a.frames[1]);
  assert.equal(at(300), a.frames[2]);
  assert.equal(at(599), a.frames[2], 'the last frame keeps its own source duration');
  assert.equal(at(600), a.frames[0], 'one play is over: rest stands on the loop start frame 0');
});

test('phrase: a loop animation restarts on frame 0 with no rest beat', () => {
  const a = anim([100, 200, 300]);
  a.loop = true;
  const list = [a];
  const p = createPlayback(0);
  const at = (now: number) => tick(p, { now, animations: list }).frame;

  assert.equal(at(0), a.frames[0]);
  assert.equal(at(100), a.frames[1]);
  assert.equal(at(300), a.frames[2]);
  // 一轮 600 ms 结束：立刻从第 0 帧接着演，而不是停在原地歇 320–1000 ms。
  assert.equal(at(600), a.frames[0]);
  assert.equal(p.mode, 'play');
  assert.equal(at(700), a.frames[1], '第二轮接着走');
  assert.equal(at(1200), a.frames[0]);
  assert.equal(p.mode, 'play');
});

test('phrase: a real animation memoizes its shape, and every shape walks 0..N−1 once', () => {
  const a = anim([120, 380]);
  const shape = phraseOf(a);
  assert.deepEqual(Array.from(shape.keys), [0, 1]);
  assert.deepEqual(Array.from(shape.durs), [120, 380]);
  assert.equal(phraseOf(a), shape, 'cached on the animation object');
  assert.equal(shape.total, 500, 'no return trip and no extra neutral beat');
});

test('stepPlayback: the first tick commits the state instead of waiting for the settle', () => {
  const p = createPlayback(0);
  const first = tick(p, { now: 0, state: 'idle', animations: [anim([400, 400], 'wave')] });
  assert.equal(first.state, 'idle');
  assert.equal(first.actionId, 'wave');
  assert.equal(first.frameIndex, 0);
  assert.equal(first.animationIndex, 0);
  assert.equal(p.stateName, 'idle');
  assert.equal(p.stateSince, 0);
});

test('stepPlayback: a new state waits stateSettleMs, then exits through the neutral frame', () => {
  const a = anim([300, 300, 300], 'wave');
  const list = [a];
  const p = createPlayback(0);
  const at = (now: number, state: string) => stepPlayback(
    { now, state, animations: list, minDwellMs: 150, reduced: false, policy: ONE_PLAY, mirror: null },
    p,
  );

  at(0, 'idle');
  // Frame index 1, mid-phrase.  A non-urgent state change must NOT cut here.
  assert.equal(at(500, 'tool').state, 'idle');
  assert.equal(p.pendingState, 'tool');
  // …and it keeps playing the old action while the new state settles.
  at(739, 'tool');
  assert.equal(p.stateName, 'idle');
  assert.equal(p.mode, 'play');

  // Settle (240 ms after the first tick that saw it) → rewind one frame at a time.
  const out = at(740, 'tool');
  assert.equal(out.state, 'idle');
  assert.equal(out.frameIndex, 1, 'the outro starts by stepping back to the previous frame');
  assert.equal(p.mode, 'outro');
  assert.equal(at(880, 'tool').frameIndex, 0);
  assert.equal(at(1019, 'tool').state, 'idle', 'the outro is still finishing');

  const done = at(1020, 'tool');
  assert.equal(done.state, 'tool', 'only now is the new state on screen');
  assert.equal(done.frameIndex, 0, 'and it starts from a neutral pose');
  assert.equal(p.mode, 'play');
});

test('stepPlayback: urgent states skip the settle but still rewind frame by frame', () => {
  const a = anim([300, 300, 300], 'wave');
  const list = [a];
  const p = createPlayback(0);
  const at = (now: number, state: string) => stepPlayback(
    { now, state, animations: list, minDwellMs: 150, reduced: false, policy: ONE_PLAY, mirror: null },
    p,
  );

  at(0, 'idle');
  const out = at(500, 'error');
  assert.equal(out.state, 'idle', 'the old state is still on screen during the rewind');
  assert.equal(out.frameIndex, 0, 'from frame 1 → frame 0 in one urgent step');
  assert.equal(p.mode, 'outro');
  assert.ok(p.outroStepMs < 100, 'urgent rewinds faster');

  const done = at(580, 'error');
  assert.equal(done.state, 'error', 'no 240 ms settle for an error');
  assert.equal(done.frameIndex, 0);
});

test('stepPlayback: a mid-action switch on a 60-frame action rewinds in at most outroMaxSteps', () => {
  const long = anim(new Array(60).fill(100), 'long');
  const p = createPlayback(0);
  const at = (now: number, state: string) => stepPlayback(
    { now, state, animations: [long], minDwellMs: 150, reduced: false, policy: ONE_PLAY, mirror: null },
    p,
  );

  at(0, 'idle');
  at(5700, 'tool'); // pending; settles 240 ms later, still mid-phrase at frame 59
  const out = at(5940, 'tool');
  assert.equal(out.state, 'idle');
  assert.equal(p.mode, 'outro');
  assert.equal(p.outroKeys.length, 12, 'the rewind is sampled, not all 59 frames');
  assert.equal(p.outroKeys[0], 54);
  assert.equal(p.outroKeys[p.outroKeys.length - 1], 0, 'and it still ends on the neutral frame');
  assert.equal(at(5940 + 12 * 140 - 1, 'tool').state, 'idle', 'still rewinding just before the last step');
  assert.equal(at(5940 + 12 * 140, 'tool').state, 'tool', '1.68 s instead of 8.3 s');
});

test('stepPlayback: switching while already on the neutral frame needs no outro at all', () => {
  const a = anim([300, 300, 300], 'wave');
  const list = [a];
  const p = createPlayback(0);
  const at = (now: number, state: string) => stepPlayback(
    { now, state, animations: list, minDwellMs: 150, reduced: false, policy: ONE_PLAY, mirror: null },
    p,
  );

  at(0, 'idle');
  at(1150, 'idle'); // phrase ended into rest, which stands on frame 0
  assert.equal(at(1390, 'tool').state, 'idle', 'the settle is still running…');
  assert.equal(at(1605, 'tool').state, 'idle', '…and the phrase ends into a rest first');
  const switched = at(1630, 'tool');
  assert.equal(switched.state, 'tool');
  assert.equal(switched.frameIndex, 0);
  assert.equal(p.mode, 'play', 'there was nothing to rewind, so it commits directly');
});

test('stepPlayback: reduced motion draws frame 0 for ever but still moves the action report', () => {
  const animations = [anim([100, 200, 300], 'a'), anim([250, 250], 'b')];
  const { steps } = drive(animations, 'idle', 60_000, { reduced: true, seed: 9 });

  assert.ok(steps.length > 10, `the director keeps moving (${steps.length} wakes)`);
  for (const step of steps) assert.equal(step.frameIndex, 0, 'reduced motion only ever draws frame 0');

  const rolls: string[] = [];
  for (const step of steps) {
    if (!rolls.length || rolls[rolls.length - 1] !== step.actionId) rolls.push(step.actionId || '');
  }
  assert.ok(rolls.length >= 5, `the reported action still rolls (${rolls.length})`);
  for (const id of rolls) assert.ok(id === 'a' || id === 'b');
});

test('stepPlayback: a mirror is read-only and adopts the leader action/frame', () => {
  const local = [anim([50], 'a'), anim([50, 50, 50], 'b'), anim([50], 'c')];
  const p = createPlayback(0);
  const snapshot = {
    stateName: p.stateName,
    actionIndex: p.actionIndex,
    actionId: p.actionId,
    mode: p.mode,
    phraseStart: p.phraseStart,
  };

  const mirrored = tick(p, {
    now: 120,
    state: 'whatever',
    animations: local,
    mirror: { actionId: 'b', frameIndex: 1 },
  });
  assert.equal(mirrored.animationIndex, 1);
  assert.equal(mirrored.frameIndex, 1);
  assert.equal(mirrored.frame, local[1].frames[1]);
  assert.equal(mirrored.state, 'whatever');
  assert.equal(mirrored.nextChangeMs, Infinity, 'the leader decides when to wake');

  assert.equal(p.stateName, snapshot.stateName, 'the follower state machine did not move');
  assert.equal(p.actionIndex, snapshot.actionIndex);
  assert.equal(p.actionId, snapshot.actionId);
  assert.equal(p.mode, snapshot.mode);
  assert.equal(p.phraseStart, snapshot.phraseStart);

  // Out-of-range frames are clamped; reduced motion forces frame 0.
  const clamped = tick(p, { now: 120, animations: local, mirror: { actionId: 'b', frameIndex: 99 } });
  assert.equal(clamped.frameIndex, 2);
  const frozen = tick(p, {
    now: 120,
    animations: local,
    reduced: true,
    mirror: { actionId: 'b', frameIndex: 2 },
  });
  assert.equal(frozen.frameIndex, 0);

  // A leader action this table does not carry ⇒ play locally instead of freezing.
  const unknown = tick(p, { now: 120, state: 'idle', animations: local, mirror: { actionId: 'zzz', frameIndex: 2 } });
  assert.equal(unknown.state, 'idle');
  assert.equal(unknown.frameIndex, 0);
  assert.equal(p.stateName, 'idle');
});

test('stepPlayback: a new animation table under the same state rebases onto the same action', () => {
  const p = createPlayback(0);
  tick(p, { now: 0, animations: [anim([100, 200, 300], 'wave')] });
  assert.equal(p.actionId, 'wave');

  // A fresh array object with the same id (a skin re-resolution) keeps the action.
  const next = tick(p, { now: 400, animations: [anim([100, 200, 300], 'wave')] });
  assert.equal(next.actionId, 'wave');
  assert.equal(next.frameIndex, 0, 'the phrase restarts from neutral');
  assert.equal(p.mode, 'play');

  // If the action is gone from the new table, the director picks another one.
  const replaced = tick(p, { now: 600, animations: [anim([200], 'blink')] });
  assert.equal(replaced.actionId, 'blink');
  assert.equal(replaced.frameIndex, 0);
});

test('chooseAction: never plays the same action twice in a row (when there is a choice)', () => {
  const animations = [anim([100], 'a'), anim([100], 'b'), anim([100], 'c')];
  const { steps } = drive(animations, 'idle', 120_000, { seed: 3 });

  const rolls: string[] = [];
  for (const step of steps) {
    if (step.actionId && (!rolls.length || rolls[rolls.length - 1] !== step.actionId)) rolls.push(step.actionId);
  }
  assert.ok(rolls.length >= 10, `the director keeps rolling (${rolls.length})`);
  for (let i = 1; i < rolls.length; i++) {
    assert.notEqual(rolls[i], rolls[i - 1], `roll ${i} repeated the previous action`);
  }
});

test('chooseAction: actions are grouped into tone scenes (3–5, capped by the pool size)', () => {
  const animations = [
    anim([200], 'a', 'calm'),
    anim([200], 'b', 'calm'),
    anim([200], 'c', 'bright'),
    anim([200], 'd', 'bright'),
  ];
  const { steps } = drive(animations, 'idle', 40_000, { seed: 5 });

  // 先按「动作真的换了」折叠，再数同音区的连续段 —— 停顿期间的重复样本不算。
  const rollTones: Tone[] = [];
  let lastAction: string | null = null;
  for (const step of steps) {
    if (!step.actionId || step.actionId === lastAction) continue;
    lastAction = step.actionId;
    const tone = animations[step.animationIndex]?.tone;
    if (tone) rollTones.push(tone);
  }
  assert.ok(rollTones.length >= 8, `several actions happened (${rollTones.length})`);

  // 每个池子只有两个动作，所以一个场景正好演两个动作；但场景不会频繁地一跳一换。
  let run = 1;
  for (let i = 1; i < rollTones.length; i++) {
    if (rollTones[i] === rollTones[i - 1]) {
      run++;
      assert.ok(run <= 5, 'a scene never exceeds TUNING.sceneActions');
    } else {
      if (i < rollTones.length - 1) assert.equal(run, 2, `a full scene of a 2-action tone plays 2 actions (got ${run})`);
      run = 1;
    }
  }
});

test('nextChangeMs: reports the exact next key boundary of the phrase', () => {
  const animations = [anim([100, 200, 300], 'a')];
  const p = createPlayback(0);
  const checks: [number, number][] = [
    [0, 100],
    [50, 50],
    [100, 200],
    [299, 1],
    [300, 300],
    [599, 1],
  ];
  for (const [now, expected] of checks) {
    const r = tick(p, { now, animations });
    assert.equal(Math.round(r.nextChangeMs), expected, `at ${now}ms`);
  }
});

test('nextChangeMs: after a phrase it reports the rest, then the whole next phrase', () => {
  const animations = [anim([500], 'still')];
  const p = createPlayback(0);
  const random = () => 0; // rest = 320 ms, always the low end

  const first = tick(p, { now: 0, animations, random });
  assert.equal(first.nextChangeMs, 500, 'one play of a one-frame action is just its 500 ms');

  const wrapped = tick(p, { now: 500, animations, random });
  assert.equal(wrapped.frameIndex, 0);
  assert.equal(wrapped.nextChangeMs, 320, 'the between-action rest is its own deadline');

  const next = tick(p, { now: 820, animations, random });
  assert.equal(next.nextChangeMs, 500, 'and then the next phrase starts');
});

test('nextChangeMs: an empty animation table asks for no deadline at all', () => {
  const p = createPlayback(0);
  const r = tick(p, { now: 0, animations: [] });
  assert.equal(r.nextChangeMs, Infinity, 'nothing can change until the caller wakes us');
});

test('cycleMsOf: returns the summed frame durations and memoizes them', () => {
  const a = anim([120, 380]);
  assert.equal(a.totalMs, undefined);
  assert.equal(cycleMsOf(a), 500);
  assert.equal(a.totalMs, 500, 'the sum is cached on the animation');
  assert.equal(cycleMsOf(a), 500);

  const preset: ResolvedAnimation = { frames: [frame(10)], totalMs: 999 };
  assert.equal(cycleMsOf(preset), 999);
  assert.equal(cycleMsOf(preset), 999);
});

test('playsFor: minPlays is a floor and jitter is the inclusive extra', () => {
  assert.equal(playsFor({ minPlays: 3, jitter: 0 }, () => 0), 3);
  assert.equal(playsFor({ minPlays: 3, jitter: 2 }, () => 0), 3);
  assert.equal(playsFor({ minPlays: 3, jitter: 2 }, () => 0.5), 4);
  assert.equal(playsFor({ minPlays: 3, jitter: 2 }, () => 0.999999), 5);
  assert.equal(playsFor({ minPlays: 0, jitter: 0 }, () => 0), 1, 'at least one play');

  for (let r = 0; r < 1; r += 0.05) {
    const plays = playsFor({ minPlays: 3, jitter: 2 }, () => r);
    assert.ok(plays >= 3 && plays <= 5, `r=${r} → ${plays}`);
  }
});
