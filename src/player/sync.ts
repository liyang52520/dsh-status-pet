// take 频道：dock 领舞，弹窗跟随。
//
// 领舞方（dock）在 tick 时发布**此刻正在演的动作 id + 动作里的帧号**。 跟随方
// （弹窗）拿同一份动作 + 帧号直接画，不再自己导演一遍。 这比旧的 `{动画下标,
// 循环开始时刻}` 更结实：导演现在会退场、停顿、换场景，动画下标和「循环开始」
// 已经不足以重建画面（同一动作可能正演在回程的第 2 帧）。 帧号就是画什么。
//
// 状态不同的跟随方（弹窗正在喂食/抚摸/走路）不镜像，自己演。 leader 静默超过
// `STALE_MS`（它所在的标签页隐藏、ticker 停了）就当作不在。 领舞的两次 tick 之间
// 可以隔一整段乐句帧（最长 850ms）甚至一段停顿（≈1.3s），所以这个窗口必须比
// 最长的一次间隔还长 —— 旧的 250ms 会在 leader 演到一半时误判它消失。
//
// 一个模块级可变频道，发布不分配内存。

/** The leader's live take. */
const BOOTH = {
  skinName: '',
  state: '',
  actionId: '',
  frameIndex: 0,
  at: 0,
};

/** A follower stops trusting the leader after this many ms of silence. */
const STALE_MS = 2000;

export type LeadTake = {
  actionId: string;
  frameIndex: number;
};

/** 复用的 take 对象。 调用方拿到就**当场**用完（同步喂给 reducer），不要存它。 */
const TAKE: LeadTake = { actionId: '', frameIndex: 0 };

/** Call this from a LEADER every tick.  `state` 是正在演的状态（退场期间可能是
 *  旧的那一个），不是输入状态。 */
export function publish(
  skinName: string,
  state: string,
  actionId: string,
  frameIndex: number,
  now: number,
): void {
  BOOTH.skinName = skinName;
  BOOTH.state = state;
  BOOTH.actionId = actionId;
  BOOTH.frameIndex = frameIndex;
  BOOTH.at = now;
}

/** Ask for the leader's take.  Returns null when the follower is showing a
 *  different state of a different skin, when the leader named no action, or
 *  when the leader is stale.
 *
 *  The returned value is a SHARED, reused object (see TAKE): read it now, do not
 *  retain it. */
export function leadTake(skinName: string, state: string, now: number): LeadTake | null {
  if (BOOTH.skinName !== skinName || BOOTH.state !== state) return null;
  if (!BOOTH.actionId) return null;
  if (now - BOOTH.at > STALE_MS) return null;
  TAKE.actionId = BOOTH.actionId;
  TAKE.frameIndex = BOOTH.frameIndex;
  return TAKE;
}
