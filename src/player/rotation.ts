// 动作的停留策略：一个动作演几遍（乐句）才换下一个。
//
// 旧实现是「每个循环重掷一次」—— idle 有 25 个动作，循环 1.2–3.4 s，于是她每两秒
// 换一件事，看起来像在疯狂切换。 现在一遍是一个完整的乐句（见 player/phrase.ts），
// 并且同一个动作至少演 `minPlays` 遍，最多再加 `jitter` 遍随机，节奏才不机械。
//
// 选择哪些动作、什么时候换场景，是导演（player/timeline.ts）的事；这里只留下
// **纯函数**的停留策略，便于单测。

/** The hold policy, measured in whole phrases of one animation. */
export interface AnimationPolicy {
  /** An animation plays at least this many phrases before the next roll. */
  minPlays: number;
  /** Up to this many extra phrases, chosen at random (0 = fixed rhythm). */
  jitter: number;
}

/** How many phrases a freshly chosen animation plays: `minPlays` plus 0–`jitter`. */
export function playsFor(policy: AnimationPolicy, random: () => number = Math.random): number {
  const min = Math.max(1, Math.floor(policy.minPlays));
  const extra = policy.jitter > 0 ? Math.floor(random() * (policy.jitter + 1)) : 0;
  return Math.max(1, min + extra);
}
