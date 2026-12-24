// 游戏里的**主角**：鲸鱼娘本人，从当前皮肤自己的动作库里挑帧，不是另画一只吉祥物。
//
//   · `idle`  站在起点 / 待机动作；
//   · `run`   左右移动时的迈步循环（`yuandi-zuozhuan-benpao`，8 帧）；
//   · `jump`  离地/滞空时定格的一帧（`beixiayitiao-zhamao` 第 15 帧）；
//   · `death` 心掉光后的整组 18 帧摔倒趴地，`dead` 是最后一帧。
//
// 挑帧仍按 id 优先级，挑不到就退到 `Artwork.states` 对应状态，再退 idle / 第一招。
// 每帧量出**真的画了东西**的包围盒，渲染只贴那一块。
//
// 纯模块：读的是 `Artwork`（皮肤文档），出的是数字和 sprite 引用。 没有 DOM。

import type { Artwork, Sprite } from '../skin/model.ts';
import { spriteFor } from '../skin/pixels.ts';

/** 一个姿势：哪个 sprite、裁哪一块（内容包围盒）。 */
export interface HeroPose {
  sprite: Sprite;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface Hero {
  idle: HeroPose[];
  idleFrameMs: number;
  run: HeroPose[];
  runFrameMs: number;
  jump: HeroPose;
  death: HeroPose[];
  deathFrameMs: number;
  deathMs: number;
  dead: HeroPose;
  boxLeft: number;
  boxTop: number;
  boxW: number;
  boxH: number;
  boxBottom: number;
}

const IDLE_IDS = ['daiji-huxi-xiuxian'];
const RUN_IDS = ['yuandi-zuozhuan-benpao'];
const JUMP_IDS = ['beixiayitiao-zhamao'];
const DEATH_IDS = ['yuandi-shuai-dao-pa-di'];
const FALLBACK_DEATH_IDS = ['gongzuozhuangtai-chuitou-tanqi-maohan', 'fen-wen-bu-sheng'];
const IDLE_STATE = 'idle';
const RUN_STATE = 'idle';
const JUMP_STATE = 'idle';
const DEATH_STATE = 'error';
const IDLE_ID = 'idle';
/** 每组最多解码这么多帧（抽稀时帧时长按步长乘回去，总时长不变）。 */
const MAX_FRAMES = 24;
/** 起跳那一帧在 `beixiayitiao-zhamao` 里的下标。 */
const JUMP_FRAME = 15;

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

function findAction(art: Artwork, ids: string[], stateKey: string) {
  for (const id of ids) {
    const action = art.actions.find((candidate) => candidate.id === id);
    if (action && action.frames.length) return action;
  }
  const stateIds = (art.states as Record<string, string[] | undefined>)[stateKey] || [];
  for (const id of stateIds) {
    const action = art.actions.find((candidate) => candidate.id === id);
    if (action && action.frames.length) return action;
  }
  return null;
}

function posesOf(action: { frames: { art: Parameters<typeof spriteFor>[0] }[]; frameMs: number }): {
  poses: HeroPose[];
  frameMs: number;
} {
  const total = action.frames.length;
  const step = total > MAX_FRAMES ? Math.ceil(total / MAX_FRAMES) : 1;
  const poses: HeroPose[] = [];
  for (let i = 0; i < total; i += step) poses.push(poseOf(spriteFor(action.frames[i].art)));
  const frameMs = Number.isFinite(action.frameMs) && action.frameMs > 0 ? action.frameMs * step : 0;
  return { poses, frameMs };
}

function fallbackSprite(art: Artwork): Sprite {
  const idle = art.actions.find((action) => action.id === IDLE_ID);
  const action = idle || art.actions[0];
  const frame = action && action.frames[0];
  if (frame) return spriteFor(frame.art);
  return { w: 1, h: 1, px: new Uint8Array(1) } as Sprite;
}

const CACHE = new WeakMap<Artwork, Hero>();

/** 这套皮肤在游戏里的鲸鱼娘。 同一个 `Artwork` 反复调用拿到同一个对象。 */
export function heroFor(art: Artwork): Hero {
  const hit = CACHE.get(art);
  if (hit) return hit;

  const fallback = fallbackSprite(art);
  const idleAction = findAction(art, IDLE_IDS, IDLE_STATE);
  const runAction = findAction(art, RUN_IDS, RUN_STATE);
  const jumpAction = findAction(art, JUMP_IDS, JUMP_STATE);
  const deathAction = findAction(art, DEATH_IDS, DEATH_STATE);

  const idle = idleAction ? posesOf(idleAction) : { poses: [poseOf(fallback)], frameMs: 0 };
  const run = runAction ? posesOf(runAction) : idle;
  const jump = jumpAction
    ? poseOf(spriteFor(jumpAction.frames[Math.min(JUMP_FRAME, jumpAction.frames.length - 1)].art))
    : idle.poses[0];
  const death = deathAction
    ? posesOf(deathAction)
    : {
        poses: (() => {
          for (const id of FALLBACK_DEATH_IDS) {
            const action = art.actions.find((candidate) => candidate.id === id);
            if (action && action.frames.length) return [poseOf(spriteFor(action.frames[0].art))];
          }
          return [poseOf(fallback)];
        })(),
        frameMs: 0,
      };

  const deathFrameMs = death.frameMs > 0 ? death.frameMs : 0;
  const deathMs = death.poses.length > 1 && deathFrameMs > 0 ? death.poses.length * deathFrameMs : 0;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  const all = [...idle.poses, ...run.poses, jump, ...death.poses];
  for (const pose of all) {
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
    idle: idle.poses,
    idleFrameMs: idle.frameMs,
    run: run.poses,
    runFrameMs: run.frameMs,
    jump,
    death: death.poses,
    deathFrameMs,
    deathMs,
    dead: death.poses[death.poses.length - 1],
    boxLeft: minX,
    boxTop: minY,
    boxW: maxX - minX,
    boxH: maxY - minY,
    boxBottom: maxY,
  };
  CACHE.set(art, hero);
  return hero;
}
