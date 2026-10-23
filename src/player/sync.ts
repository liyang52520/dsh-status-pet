// The take channel: the dock leads, the popup follows.
//
// The dock (LEADER) publishes the animation it is playing and the wall-clock
// instant its cycle started on every tick.  The popup (FOLLOWER) reads that and
// draws the same frame instead of rolling its own.  A follower whose state
// differs from the leader's — the popup playing a reaction while the dock shows
// the derived state — simply plays freely, and a leader that has been silent
// for 250 ms (its tab hidden, its ticker stopped) is treated as absent.
//
// One module-level mutable channel, so publishing costs no allocation per frame.

/** The leader's live take. */
const BOOTH = {
  skinName: '',
  state: '',
  animationIndex: 0,
  cycleStart: 0,
  at: 0,
};

/** A follower stops trusting the leader after this many ms of silence. */
const STALE_MS = 250;

export type LeadTake = {
  animationIndex: number;
  cycleStart: number;
};

/** 复用的 take 对象。 这个值每次 tick 都要被读一次，而调用方（surface）拿到就**当场**
 *  用完（同步喂给 reducer），所以一个模块级的可变对象是安全的 —— 每帧新建一个
 *  `{animationIndex, cycleStart}` 是纯粹的 GC 压力。 契约：调用方不得把它存起来。 */
const TAKE: LeadTake = { animationIndex: 0, cycleStart: 0 };

/** Call this from a LEADER every tick. */
export function publish(skinName: string, state: string, animationIndex: number, cycleStart: number, now: number): void {
  BOOTH.skinName = skinName;
  BOOTH.state = state;
  BOOTH.animationIndex = animationIndex;
  BOOTH.cycleStart = cycleStart;
  BOOTH.at = now;
}

/** Ask for the leader's take.  Returns null when the follower is showing a
 *  different state of a different skin, or when the leader is stale.
 *
 *  The returned value is a SHARED, reused object (see TAKE): read it now, do not
 *  retain it. */
export function leadTake(skinName: string, state: string, animationCount: number, now: number): LeadTake | null {
  if (BOOTH.skinName !== skinName || BOOTH.state !== state) return null;
  if (now - BOOTH.at > STALE_MS) return null;
  const index = ((BOOTH.animationIndex % animationCount) + animationCount) % animationCount;
  TAKE.animationIndex = index;
  TAKE.cycleStart = BOOTH.cycleStart;
  return TAKE;
}
