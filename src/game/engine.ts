// 弹窗里 C 键那局游戏 —— **super_mario 手工复刻的直接移植**。
//
// 关卡地图、坐标系、24 fps 整数物理、碰撞判定、从下面顶砖块的弹跳序列，全都照
// /Users/liyang/Projects/super_mario 的 C++ 源码（mainscene.cpp / mario.cpp /
// collision.cpp / brick_1x1.cpp / map.cpp）逐条搬过来，不改规则：
//
//   · 世界 208×13 格，一格 64×56（原版 GRID_WIDTH/GRID_HEIGHT），视野 1024×728。
//   · 主角碰撞盒 56×56，出生在 (2*64, 10*56)；向右加速度 2、摩擦 1（最高速时 2）、
//     最高速 20、起跳 -50、重力 5，单位都是「原版世界像素 / 帧」，24 fps。
//   · 碰撞用原版的方向位（左右看水平投影、上下看垂直投影），移动是一像素一步的循环。
//   · 实心集合：block / brick / brickSecret / secretbox / floor / tube。
//   · 只有 brick_1x1 有 trigger：从下面被顶到时播 13 帧弹跳序列
//     {-11,-5,0,4,6,6,4,3,-1,-1,-3,-2,0}；问号箱（secretbox）与普通砖都只是实心块。
//   · 镜头：主角与 viewX 的距离超过 6 格（384 px）时把 viewX 拉过去。
//
// 唯一的“外围”处理：原版没有边界（掉出世界会一直往下掉），这里掉出视野下方就把
// 主角放回出生点（经典马里奥掉坑重来）；除此之外没有分数、没有生命、没有过关 ——
// 原版没有这些东西，这里也不加。
//
// 主角的**身体**换成鲸鱼娘：这里只保留原版的动作名（stand/run0/run1/run2/jump/brake）
// 与朝向，具体用皮肤的哪一帧由驱动 game/hero.ts 决定。
//
// 纯模块：无 DOM / 画布 / 定时器 / 随机源，时刻由调用方给，规则可以直接喂测试。

import type { OriginalKind } from './assets.ts';
import { ORIGINAL_SPRITES } from './assets.ts';
import { MAP_TEXT } from './map.ts';

export const GAME = {
  // ── 弹窗舞台的兼容几何（天空层 / theme.ts 还在读这三个数） ────────────────
  w: 120,
  h: 75,
  floor: 72,
  minW: 90,
  playerW: 21,
  playerH: 25,

  // ── 原版世界（define.h / mario.h / mainscene.h） ─────────────────────────
  viewW: 1024,
  viewH: 728,
  gridW: 64,
  gridH: 56,
  fps: 24,
  stepMs: 1000 / 24,
  frameMs: 42,
  readyFrameMs: 70,
  maxStepMs: 64,

  runAcc: 2,
  frictionAcc: 1,
  maxSpeed: 20,
  jumpSpeed: -50,
  gravity: 5,
  /** VIEW_MARIO_MAX_MARGIN = 6 * GRID_WIDTH */
  cameraMargin: 6 * 64,
  startX: 2 * 64,
  startY: 10 * 56,
  playerSize: 56,
  /** 掉出视野下方这么远就把她放回出生点（原版没有这条；否则会无限下坠）。 */
  fallMargin: 2 * 56,
  /** 原版游戏循环的底色 RGB(147,144,254)。 */
  skyColor: 'rgb(147,144,254)',
} as const;

export const DIR_NONE = 0;
export const DIR_LEFT = 1;
export const DIR_RIGHT = 2;
export const DIR_TOP = 4;
export const DIR_BOTTOM = 8;

export const DAMPING_SPEED_SEQUENCE: readonly number[] = [
  -11, -5, 0, 4, 6, 6, 4, 3, -1, -1, -3, -2, 0,
];

const SOLID = new Set<OriginalKind>([
  'floor',
  'block',
  'brick',
  'brickSecret',
  'question',
  'tube2',
  'tube3',
  'tube4',
]);

const MAP_NAMES: Record<string, OriginalKind> = {
  floor_1x1: 'floor',
  block_1x1: 'block',
  brick_1x1: 'brick',
  brick_secretbox_1x1: 'brickSecret',
  secretbox_1x1: 'question',
  tube_2x2: 'tube2',
  tube_2x3: 'tube3',
  tube_2x4: 'tube4',
  cloud_3x2: 'cloud3',
  cloud_4x2: 'cloud4',
  cloud_5x2: 'cloud5',
  hill_3x2: 'hill3',
  hill_5x3: 'hill5',
  bushes_3x1: 'bush3',
  bushes_4x1: 'bush4',
  bushes_5x1: 'bush5',
  castle_5x5: 'castle',
  flag_2x1: 'flag',
  flagpole_1x9: 'flagpole',
  greenball_1x1: 'greenball',
};

export interface MapDef {
  cols: number;
  rows: number;
  layers: number;
  sprites: Array<{ kind: OriginalKind; tx: number; ty: number; layer: number }>;
}

/** 解析 map.ts 的原始文本（名字一行、`(x,y,z)` 一行）。 纯函数。 */
export function parseMap(text: string = MAP_TEXT): MapDef {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  const header = (lines[0] || '0,0,0').split(',').map((value) => Number(value.trim()));
  const cols = Number.isFinite(header[0]) ? header[0] : 0;
  const rows = Number.isFinite(header[1]) ? header[1] : 0;
  const layers = Number.isFinite(header[2]) ? header[2] : 0;
  const sprites: MapDef['sprites'] = [];
  for (let i = 1; i + 1 < lines.length; i += 2) {
    const kind = MAP_NAMES[lines[i]];
    if (!kind) continue;
    const re = /\((\d+),(\d+),(\d+)\)/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(lines[i + 1])) !== null) {
      sprites.push({
        kind,
        tx: Number(match[1]),
        ty: Number(match[2]),
        layer: Number(match[3]),
      });
    }
  }
  return { cols, rows, layers, sprites };
}

export const MAP: MapDef = parseMap();
export const WORLD_W = MAP.cols * GAME.gridW;
export const WORLD_H = MAP.rows * GAME.gridH;

/** 云飘的那条带子（宠物页天空层还在用）。 */
export const CLOUD_BAND: readonly [number, number] = [
  4,
  Math.max(4, GAME.floor - GAME.playerH - 6),
];

export interface Entity {
  kind: OriginalKind;
  width: number;
  height: number;
  globalX: number;
  globalY: number;
  vx: number;
  vy: number;
  isCollisionable: boolean;
  collisionDirs: number;
  /** 只有 brick_1x1 为真。 */
  trigger: boolean;
  bumpStatus: 'static' | 'damping';
  bumpT: number;
  layer: number;
  col: number;
  row: number;
  order: number;
}

export type MarioStatus = 'stand' | 'run' | 'brake' | 'jump';
export type MarioAction = 'stand' | 'run0' | 'run1' | 'run2' | 'jump' | 'brake';

export interface MarioState {
  kind: 'mario';
  width: number;
  height: number;
  globalX: number;
  globalY: number;
  vx: number;
  vy: number;
  isCollisionable: boolean;
  collisionDirs: number;
  status: MarioStatus;
  action: MarioAction;
  direction: 1 | -1;
  isLeftKeyDown: boolean;
  isRightKeyDown: boolean;
  isSpaceKeyDown: boolean;
  runAcc: number;
  runFreqDevider: number;
}

export interface GameState {
  width: number;
  viewX: number;
  time: number;
  frame: number;
  at: number;
  acc: number;
  sprites: Entity[];
  player: MarioState;
}

export type Body = Entity | MarioState;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function sign(n: number): number {
  return n > 0 ? 1 : n < 0 ? -1 : 0;
}

export function sanitizeWidth(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return GAME.w;
  return clamp(Math.round(raw), GAME.minW, 4096);
}

function buildSprites(): Entity[] {
  const list: Entity[] = [];
  let order = 0;
  for (const def of MAP.sprites) {
    const asset = ORIGINAL_SPRITES[def.kind];
    list.push({
      kind: def.kind,
      width: asset.w,
      height: asset.h,
      globalX: def.tx * GAME.gridW,
      globalY: def.ty * GAME.gridH,
      vx: 0,
      vy: 0,
      isCollisionable: SOLID.has(def.kind),
      collisionDirs: DIR_NONE,
      trigger: def.kind === 'brick',
      bumpStatus: 'static',
      bumpT: 0,
      layer: def.layer,
      col: def.tx,
      row: def.ty,
      order: order++,
    });
  }
  // 原版 getSprites：层在外层、列递增、行递增、同一格里按地图顺序。
  // 原版从 m-4 开始列，但层序与行列序决定遮挡；这里排一次，绘制时只做过滤。
  list.sort((a, b) =>
    a.layer - b.layer || a.col - b.col || a.row - b.row || a.order - b.order);
  return list;
}

function newMario(): MarioState {
  return {
    kind: 'mario',
    width: GAME.playerSize,
    height: GAME.playerSize,
    globalX: GAME.startX,
    globalY: GAME.startY,
    vx: 0,
    vy: 0,
    isCollisionable: true,
    collisionDirs: DIR_NONE,
    status: 'stand',
    action: 'stand',
    direction: 1,
    isLeftKeyDown: false,
    isRightKeyDown: false,
    isSpaceKeyDown: false,
    runAcc: 0,
    runFreqDevider: 0,
  };
}

export function createGame(now: number, width?: number): GameState {
  return {
    width: sanitizeWidth(width),
    viewX: 0,
    time: 0,
    frame: 0,
    at: Number.isFinite(now) ? now : 0,
    acc: 0,
    sprites: buildSprites(),
    player: newMario(),
  };
}

export function resizeGame(state: GameState, width: number): void {
  state.width = sanitizeWidth(width);
}

export function setLeft(state: GameState, down: boolean): void {
  state.player.isLeftKeyDown = down === true;
}

export function setRight(state: GameState, down: boolean): void {
  state.player.isRightKeyDown = down === true;
}

/** 空格按下（原版 keyup 不松开空格：起跳时自己清掉）。 */
export function pressJump(state: GameState): void {
  state.player.isSpaceKeyDown = true;
}

/** 原版 keyup 对空格不做任何事；保留接口给驱动统一调用。 */
export function releaseJump(_state: GameState): void {
  // 有意留空，对齐 marioControl 的 WM_KEYUP 分支。
}

export function nextWakeMs(_state: GameState): number {
  return GAME.frameMs;
}

/** 视野在「世界像素」里有多宽（舞台宽度按原版视图高度等比换算）。 */
export function visibleWorldWidth(state: GameState): number {
  return state.width * (GAME.viewH / GAME.h);
}

function visibleColumnRange(state: GameState): [number, number] {
  // 原版只按镜头 viewX 裁（左边多留 4 列）。 插件里的舞台很小，驱动会把视口放大
  // 2.2× 并双向跟随主角，所以这里把主角周围也纳入可见范围 —— 只影响哪些静态物体
  // 参与每帧列表（渲染/碰撞），不改任何物理或镜头规则。
  const left = Math.min(state.viewX, state.player.globalX - 640);
  const right = Math.max(
    state.viewX + visibleWorldWidth(state),
    state.player.globalX + 640,
  );
  const start = Math.max(0, Math.floor(left / GAME.gridW) - 4);
  const end = Math.min(MAP.cols - 1, Math.floor(right / GAME.gridW) + 1);
  return [start, end];
}

/** 在当前视野内、按原版绘制顺序排好的地图实体。 */
export function visibleEntities(state: GameState): Entity[] {
  const [start, end] = visibleColumnRange(state);
  const out: Entity[] = [];
  for (let i = 0; i < state.sprites.length; i++) {
    const s = state.sprites[i];
    if (s.col < start || s.col > end) continue;
    out.push(s);
  }
  return out;
}

/** 原版 getSprites 的列表：可见地图物体（按层/列/行）+ 主角。 */
function bodiesInView(state: GameState): Body[] {
  const entities = visibleEntities(state);
  const bodies: Body[] = entities.slice();
  bodies.push(state.player);
  return bodies;
}

function overlapDetection(one: Body, other: Body): boolean {
  if (one === other) return false;
  const oneRight = one.globalX + one.width - 1;
  const oneBottom = one.globalY + one.height - 1;
  const otherRight = other.globalX + other.width - 1;
  const otherBottom = other.globalY + other.height - 1;
  return !(
    one.globalX > otherRight ||
    oneRight < other.globalX ||
    one.globalY > otherBottom ||
    oneBottom < other.globalY
  );
}

function getCollisionDirs(one: Body, vecSprites: Body[]): number {
  let dir = DIR_NONE;
  if (!one.isCollisionable) return dir;
  for (let i = 0; i < vecSprites.length; i++) {
    const other = vecSprites[i];
    if (!other.isCollisionable) continue;
    if (one === other) continue;
    if (!overlapDetection(one, other)) continue;

    const oneLeft = one.globalX;
    const oneTop = one.globalY;
    const oneRight = one.globalX + one.width - 1;
    const oneBottom = one.globalY + one.height - 1;
    const otherLeft = other.globalX;
    const otherTop = other.globalY;
    const otherRight = other.globalX + other.width - 1;
    const otherBottom = other.globalY + other.height - 1;

    const horizontalProjection = Math.max(oneBottom, otherBottom) - Math.min(oneTop, otherTop) + 1;
    if (horizontalProjection < one.height + other.height - 1) {
      if (otherLeft < oneLeft) dir |= DIR_LEFT;
      if (otherRight > oneRight) dir |= DIR_RIGHT;
    }
    const verticalProjection = Math.max(oneRight, otherRight) - Math.min(oneLeft, otherLeft) + 1;
    if (verticalProjection < one.width + other.width - 1) {
      if (otherTop < oneTop) dir |= DIR_TOP;
      if (otherBottom > oneBottom) dir |= DIR_BOTTOM;
    }
  }
  return dir;
}

interface CollisionSprite {
  s: Body;
  dir: number;
}

function getCollisionSprites(one: Body, vecSprites: Body[]): CollisionSprite[] {
  const result: CollisionSprite[] = [];
  if (!one.isCollisionable) return result;
  for (let i = 0; i < vecSprites.length; i++) {
    const other = vecSprites[i];
    if (!other.isCollisionable) continue;
    if (one === other) continue;
    if (!overlapDetection(one, other)) continue;

    const oneLeft = one.globalX;
    const oneTop = one.globalY;
    const oneRight = one.globalX + one.width - 1;
    const oneBottom = one.globalY + one.height - 1;
    const otherLeft = other.globalX;
    const otherTop = other.globalY;
    const otherRight = other.globalX + other.width - 1;
    const otherBottom = other.globalY + other.height - 1;

    let d = DIR_NONE;
    const horizontalProjection = Math.max(oneBottom, otherBottom) - Math.min(oneTop, otherTop) + 1;
    if (horizontalProjection < one.height + other.height - 1) {
      if (otherLeft < oneLeft) d = DIR_LEFT;
      if (otherRight > oneRight) d = DIR_RIGHT;
    }
    const verticalProjection = Math.max(oneRight, otherRight) - Math.min(oneLeft, otherLeft) + 1;
    if (verticalProjection < one.width + other.width - 1) {
      if (otherTop < oneTop) d = DIR_TOP;
      if (otherBottom > oneBottom) d = DIR_BOTTOM;
    }
    result.push({ s: other, dir: d });
  }
  return result;
}

function toJumpStatus(m: MarioState): void {
  m.status = 'jump';
  m.vy = GAME.jumpSpeed;
  m.collisionDirs &= ~DIR_BOTTOM;
  m.isSpaceKeyDown = false;
}

function marioSpeedUpdate(m: MarioState): void {
  let runAcc = 0;
  let frictionAcc = 0;
  let ga = 0;

  if (m.isLeftKeyDown && !m.isRightKeyDown) runAcc = -GAME.runAcc;
  else if (!m.isLeftKeyDown && m.isRightKeyDown) runAcc = GAME.runAcc;

  if (m.status === 'run') {
    frictionAcc = Math.abs(m.vx) < GAME.maxSpeed ? GAME.frictionAcc : GAME.runAcc;
    frictionAcc *= -sign(m.vx);
  }

  if (!(m.collisionDirs & DIR_BOTTOM)) ga = GAME.gravity;

  m.vx += runAcc + frictionAcc;
  m.vy += ga;
  m.runAcc = runAcc;
}

function marioStatusUpdate(m: MarioState): void {
  const isOnGround = (m.collisionDirs & DIR_BOTTOM) !== 0;
  switch (m.status) {
    case 'stand': {
      m.action = 'stand';
      if (m.isSpaceKeyDown && isOnGround) {
        toJumpStatus(m);
        break;
      }
      if (m.vx !== 0) m.status = 'run';
      break;
    }
    case 'run': {
      if (m.action === 'run0' || m.action === 'run1' || m.action === 'run2') {
        if (m.runFreqDevider >= 2) {
          m.action = m.action === 'run0' ? 'run1' : m.action === 'run1' ? 'run2' : 'run0';
          m.runFreqDevider = 0;
        }
        m.runFreqDevider++;
      } else {
        m.action = 'run0';
      }

      if (m.vx === 0) {
        m.status = 'stand';
        break;
      }
      if (m.isSpaceKeyDown && isOnGround) {
        toJumpStatus(m);
        break;
      }
      const raDir = sign(m.runAcc);
      const vDir = sign(m.vx);
      if (raDir + vDir === 0 && raDir !== 0 && vDir !== 0) {
        m.status = 'brake';
      }
      break;
    }
    case 'brake': {
      m.action = 'brake';
      if (m.isSpaceKeyDown && isOnGround) {
        toJumpStatus(m);
        break;
      }
      const raDir = sign(m.runAcc);
      const vDir = sign(m.vx);
      if (!(raDir + vDir === 0 && raDir !== 0 && vDir !== 0)) m.status = 'run';
      break;
    }
    case 'jump': {
      m.action = 'jump';
      if (isOnGround) {
        m.status = m.vx === 0 ? 'stand' : 'run';
      }
      break;
    }
  }
  if (m.vx > 0) m.direction = 1;
  else if (m.vx < 0) m.direction = -1;
}

function marioUpdate(m: MarioState): void {
  marioSpeedUpdate(m);
  marioStatusUpdate(m);
}

function updateBrick(b: Entity): void {
  if (b.kind !== 'brick') return;
  if (b.bumpStatus !== 'damping') return;
  b.vy = DAMPING_SPEED_SEQUENCE[b.bumpT];
  b.bumpT++;
  if (b.bumpT >= DAMPING_SPEED_SEQUENCE.length) {
    b.bumpT = 0;
    b.bumpStatus = 'static';
  }
}

function spritesMoving(bodies: Body[]): void {
  for (let i = 0; i < bodies.length; i++) {
    const one = bodies[i];
    let vx = one.vx;
    let vy = one.vy;

    while (true) {
      if (one.isCollisionable) one.collisionDirs = getCollisionDirs(one, bodies);

      if ((one.collisionDirs & DIR_LEFT) && vx < 0) vx = 0;
      if ((one.collisionDirs & DIR_RIGHT) && vx > 0) vx = 0;
      if ((one.collisionDirs & DIR_TOP) && vy < 0) vy = 0;
      if ((one.collisionDirs & DIR_BOTTOM) && vy > 0) vy = 0;

      if ((one.collisionDirs & DIR_LEFT) && one.vx < 0) one.vx = 0;
      if ((one.collisionDirs & DIR_RIGHT) && one.vx > 0) one.vx = 0;
      if ((one.collisionDirs & DIR_TOP) && one.vy < 0) one.vy = 0;
      if ((one.collisionDirs & DIR_BOTTOM) && one.vy > 0) one.vy = 0;

      if (vx > 0) {
        one.globalX += 1;
        vx -= 1;
      } else if (vx < 0) {
        one.globalX -= 1;
        vx += 1;
      }
      if (vy > 0) {
        one.globalY += 1;
        vy -= 1;
      } else if (vy < 0) {
        one.globalY -= 1;
        vy += 1;
      }

      if (vx === 0 && vy === 0) break;
    }
  }
}

function brickTrigger(one: Body, other: Body, collisionDir: number): void {
  if (one.kind !== 'brick') return;
  if (other.kind !== 'mario') return;
  if (collisionDir !== DIR_BOTTOM) return;
  if (one.bumpStatus !== 'static') return;
  // 原版只在 small form 触发；这局一直是 small。
  one.bumpStatus = 'damping';
}

function spritesTrigger(bodies: Body[]): void {
  for (let i = 0; i < bodies.length; i++) {
    const one = bodies[i];
    if (one.kind === 'mario') continue;
    if (!one.trigger) continue;
    const collisions = getCollisionSprites(one, bodies);
    for (let j = 0; j < collisions.length; j++) {
      brickTrigger(one, collisions[j].s, collisions[j].dir);
    }
  }
}

function resetMario(state: GameState): void {
  const m = state.player;
  m.globalX = GAME.startX;
  m.globalY = GAME.startY;
  m.vx = 0;
  m.vy = 0;
  m.status = 'stand';
  m.action = 'stand';
  m.direction = 1;
  m.collisionDirs = DIR_NONE;
  m.isSpaceKeyDown = false;
  m.runAcc = 0;
  m.runFreqDevider = 0;
  state.viewX = 0;
}

function substep(state: GameState): void {
  state.time += 1 / GAME.fps;
  state.frame++;
  const m = state.player;

  // 原版 mainSceneUpdate：先按主角当前 x 推镜头，再更新可以看见的物体。
  if (m.globalX - state.viewX > GAME.cameraMargin) {
    state.viewX = m.globalX - GAME.cameraMargin;
  }

  const bodies = bodiesInView(state);
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.kind !== 'mario') updateBrick(b);
  }
  marioUpdate(m);

  spritesMoving(bodies);
  spritesTrigger(bodies);

  if (m.globalY > GAME.viewH + GAME.fallMargin) {
    resetMario(state);
  }
}

/** 推进一帧（24 fps 固定步长累计；dt 夹在 maxStepMs）。 */
export function stepGame(state: GameState, now: number): void {
  const at = Number.isFinite(now) ? now : state.at;
  const dtMs = clamp(at - state.at, 0, GAME.maxStepMs);
  state.at = at;
  state.acc += dtMs / 1000;

  const stepSec = 1 / GAME.fps;
  let steps = 0;
  while (state.acc + 1e-9 >= stepSec && steps < 4) {
    substep(state);
    state.acc = Math.max(0, state.acc - stepSec);
    steps++;
  }
  if (steps >= 4) state.acc = 0;
}
