// 这套皮肤里，哪一个动作可以当"走路"演。
//
// 和 view/dock/care.ts 的 eatActionFor 是同一条路径，只是刻意放在 skin 层：挑的是
// **动作库里的一个 id**，而"动作库"这件事属于皮肤。 读的是 document（带用户
// assignment 的那份）—— assignment 只换状态→动作的播放表，删不掉动作；读
// document 因此和读 catalog 等价，却和弹窗其余部分读的是同一份东西。
//
// 挑不到就返回 null：弹窗于是**不走**（站着演 dock 那一帧），而不是滑着走 —— 没有
// 迈腿素材的皮肤上，"位移"只会像有人在拖她。

import { documentOf } from './documents.ts';
import { pickWalkAction } from '../behavior/roam.ts';

/** 当前皮肤能演的走路动作，挑不到返回 null。 */
export function walkActionFor(skinName: string): string | null {
  const art = documentOf(skinName);
  if (!art) return null;
  return pickWalkAction(art.actions.map((action) => action.id));
}
