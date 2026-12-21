// 这局游戏的**主角**：从她自己的动作库里挑帧，而不是另画一只恐龙。
//
// 为什么单独一个模块：`game/art.ts` 是**画的**像素（仙人掌、云、分数），而主角是
// **她的**像素 —— 换皮肤、换动作表，主角就该跟着换。 把她写进 art.ts 等于把这局游戏
// 钉死在一只借来的恐龙身上；用户第一句话就是"主角得是我们的人物"。
//
// 三件事在这里发生：
//
//   1. **挑帧**。 动作库里没有"跑"和"跳"这种动作 —— 素材是 106 个生活动作。 所以按
//      id 优先级挑三个能读成"跑 / 跳 / 摔"的：原地奔跑的两帧交替当跑，被吓一跳炸毛
//      的那一帧（整个人弹起来、头发扬起）当跳，垂头叹气当摔。 挑不到就退到 idle 的
//      第一帧 —— 一帧不动也比空白强。
//   2. **量尺寸**。 碰撞盒必须是**真的画出来的那些像素**的包围盒，不是画布的 128。
//      她只占中间那一块，按 128 算盒子会大出四倍，那样谁都跳不过去。
//   3. **裁到主角盒子**。 渲染时只画包围盒那一块，于是"画出来的"和"算碰撞的"是同一
//      个东西 —— 这是这一局能成立的全部理由。
//
// 纯模块：读的是 `Artwork`（皮肤文档），出的是数字和 sprite 引用。 没有 DOM。

import type { Artwork, Sprite } from '../skin/model.ts';
import { spriteFor } from '../skin/pixels.ts';
import { LCD_ZOOM } from '../skin/geometry.ts';

/** 主角的一个姿势：哪个 sprite、画在哪、占多大。 */
export interface HeroPose {
  sprite: Sprite;
  /** 在 sprite 自己的像素坐标里，要画的那一块（= 内容的包围盒）。 */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/** 主角的全部姿势 + 她在地面上的盒子。 */
export interface Hero {
  /** 跑的整组姿势（2–8 帧），驱动按里程轮播。 */
  run: HeroPose[];
  jump: HeroPose;
  dead: HeroPose;
  /** 包围盒的宽高，**sprite px**（128 画布上的像素）。 */
  boxW: number;
  boxH: number;
  /** 盒子在 sprite 里的上边界（含）和下边界（**不含**）。 */
  boxTop: number;
  boxBottom: number;
}

// ── 挑帧：id 优先级 ──
//
// 每一组都是"先试第一个，没有就试下一个"。 顺序是**看过画面**定的，不是猜的：
//   · 跑：`yuandi-zuozhuan-benpao` 的**全部 8 帧** —— 这是从「原地左转并奔跑」的
//     源 gif 里重烘的：丢掉开头的原地转身和结尾的摔倒，只留中间那段真正的侧身奔跑，
//     8 帧 ≈ 一个完整的迈步周期。 她朝**左**跑（和目录里其它素材同一个约定），
//     驱动照旧镜像成朝右 —— 翻法只有一套。
//     **每一帧的脚底都烘到同一行（109）**：源 gif 里腿一换，最低点会在 107–113 之间
//     跳，直接贴的话每换一次腿人就上下抖 1–2 px。 烘焙时按帧各自的包围盒下沿对齐到
//     109，于是"包围盒不一样高、脚落在同一行"这件事是数据保证的，不靠运气。
//     退路仍是 `pangxie-zoulu` 的帧 0 / 1（两帧也够读成跑）。
//   · 跳：`beixiayitiao-zhamao`（被吓一跳炸毛）的帧 5 —— 20 帧重采样网格的第 5 帧
//     （源 gif 第 30 帧，也就是旧 4 帧版的帧 1）：她整个人离地、头发扬起，是素材里
//     离地感最强的一帧。 退路是"跳跃抓碎头顶物品"的同索引帧。
//   · 摔：`gongzuozhuangtai-chuitou-tanqi-maohan`（垂头叹气冒汗）的帧 0，一眼看得出
//     是"撞了"。
const RUN_IDS = ['yuandi-zuozhuan-benpao', 'pangxie-zoulu', 'yuandi-piaofu-tabu', 'gongzuozhuangtai-yuandi-duobu-zhangwang'];
/** 跑姿最多挑这么多帧来跑：8 帧 ≈ 一个完整的迈步周期。 */
const RUN_MAX = 8;
const JUMP_IDS = ['beixiayitiao-zhamao', 'yuandi-tiaoyue-zhuasui-touding-wupin'];
/** 被吓一跳炸毛的动作现在有 20 帧（重采样自 120 帧源 gif），她整个人离地、
 *  头发扬起的那一帧是第 5 帧（源 gif 第 30 帧 —— 旧 4 帧版里的帧 1）。 */
const JUMP_FRAME = 5;
const DEAD_IDS = ['gongzuozhuangtai-chuitou-tanqi-maohan', 'fen-wen-bu-sheng'];
const DEAD_FRAME = 0;
const IDLE_ID = 'idle';

/** 一帧里**真的画了东西**的那块矩形。 全空的话退回整张画布。 */
function contentBox(sprite: Sprite): { x: number; y: number; w: number; h: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  const { w, h, px } = sprite;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!px[y * w + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return { x: 0, y: 0, w, h };
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function poseOf(sprite: Sprite): HeroPose {
  const box = contentBox(sprite);
  return { sprite, sx: box.x, sy: box.y, sw: box.w, sh: box.h };
}

/** 从文档里按 id 找一帧的 sprite；找不到返回 null。 */
function spriteAt(art: Artwork, ids: string[], index: number): Sprite | null {
  for (const id of ids) {
    const action = art.actions.find((candidate) => candidate.id === id);
    if (!action || !action.frames.length) continue;
    const frame = action.frames[Math.min(index, action.frames.length - 1)];
    if (frame) return spriteFor(frame.art);
  }
  return null;
}

/** 跑的那一组：取第一个**有帧**的动作的**全部帧**（最多 `RUN_MAX` 帧）。 一个动作的
 *  全部帧才是"一个动作"，从两个动作里各拿一帧拼出来的腿是不同步的 —— 这一组以前只有
 *  两帧就是这么来的。 */
function runSprites(art: Artwork): Sprite[] {
  for (const id of RUN_IDS) {
    const action = art.actions.find((candidate) => candidate.id === id);
    if (!action || !action.frames.length) continue;
    return action.frames.slice(0, RUN_MAX).map((frame) => spriteFor(frame.art));
  }
  return [];
}

/** 整份文档都没有像样的动作时（一个空皮肤）的兜底：拿 idle 那一帧，或者最后一招。 */
function fallbackSprite(art: Artwork): Sprite {
  const idle = art.actions.find((action) => action.id === IDLE_ID);
  const action = idle || art.actions[0];
  const frame = action && action.frames[0];
  if (frame) return spriteFor(frame.art);
  // 连一帧都没有：1×1 的空 sprite。 画不出东西，但也不会抛。
  return { w: 1, h: 1, px: new Uint8Array(1) } as Sprite;
}

/** 这套皮肤在这局游戏里的主角。 同一个 `Artwork` 反复调用会拿到同一个对象（按引用
 *  缓存）—— 驱动每帧都要问它，不能每帧重建。
 *
 *  尺寸**不在这里缩放**：`boxW/boxH` 是 sprite px，驱动按 `LCD_ZOOM` 换成 CSS px 之
 *  后再和 `GAME.playerW/playerH` 对账（见 platform/game.ts 的 `heroBox`）。 */
const CACHE = new WeakMap<Artwork, Hero>();

export function heroFor(art: Artwork): Hero {
  const hit = CACHE.get(art);
  if (hit) return hit;

  const idle = fallbackSprite(art);
  const runFrames = runSprites(art);
  const run = (runFrames.length ? runFrames : [idle]).map(poseOf);
  const jump = poseOf(spriteAt(art, JUMP_IDS, JUMP_FRAME) || idle);
  const dead = poseOf(spriteAt(art, DEAD_IDS, DEAD_FRAME) || idle);

  // 盒子取**所有**姿势的并集：跑和跳的包围盒不一样高（跳起来头发扬起），盒子必须
  // 装得下最高的那个，否则跳起来会"脚还在盒子里、头已经出框"。
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  for (const pose of [...run, jump, dead]) {
    if (pose.sx < minX) minX = pose.sx;
    if (pose.sy < minY) minY = pose.sy;
    if (pose.sx + pose.sw > maxX) maxX = pose.sx + pose.sw;
    if (pose.sy + pose.sh > maxY) maxY = pose.sy + pose.sh;
  }
  if (maxX < 0) {
    minX = 0;
    minY = 0;
    maxX = 1;
    maxY = 1;
  }

  const hero: Hero = {
    run,
    jump,
    dead,
    boxW: maxX - minX,
    boxH: maxY - minY,
    boxTop: minY,
    boxBottom: maxY,
  };
  CACHE.set(art, hero);
  return hero;
}

/** 主角盒子在屏幕上的尺寸（CSS px），按液晶的缩放。 驱动的 `resize` 拿它和
 *  `GAME.playerW/playerH` 对账 —— 两边不一致就说明美术换了，那是不变量测试该红的事。 */
export function heroScreenSize(hero: Hero): { w: number; h: number } {
  return { w: hero.boxW * LCD_ZOOM, h: hero.boxH * LCD_ZOOM };
}
