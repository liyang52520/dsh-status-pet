// 弹窗里那局小恐龙的**记录**：最高分。
//
// 只有两个函数，一条纪律：盘上的值先过 `sanitizeBest`（game/engine.ts），脏数据一律
// 当"没记过"。 和 care.ts 一样，这是 view 层碰 storage 的那一小块 —— 引擎本身是纯的，
// 不认识 localStorage。
//
// 最高分是这只宠物的记录，不是这一局的：换皮、重开、关掉弹窗再回来，它都还在。

import { readStored, writeStored } from '../../skin/storage.ts';
import { sanitizeBest } from '../../game/engine.ts';

/** 存下来的最高分；从没玩过就是 0。 */
export function readBest(): number {
  return sanitizeBest(readStored().game?.best);
}

/** 破纪录了：写盘。 没破就不写 —— 每次撞死都落盘会广播给所有画布，而那一次什么都
 *  没变（和 care.ts 的 `noteFed` 同一条理由）。 */
export function noteBest(best: number): void {
  const clean = sanitizeBest(best);
  if (clean <= readBest()) return;
  writeStored({ game: { best: clean } });
}
