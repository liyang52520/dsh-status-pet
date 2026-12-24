// C 键那局游戏（super_mario 复刻的直接移植）的驱动层：把原版世界按原样画到 canvas。
//
//   · 画布 backing store = 舞台 CSS 尺寸 ×4；世界坐标 / 物理 / 素材仍是原版的
//     1024×728 与 64×56 格。 舞台只有 120×75 CSS px，原版整屏缩进去人物只有 ~5 px，
//     所以视口按 `GAME_ZOOM = 2.2` 放大并跟随主角（双向 + 跳跃时竖向让位），
//     只改取景，不改世界尺寸、物理或图块尺寸。
//   · 地图上的每一块图都是 `game/assets.ts` 里从 super_mario 原 PNG 无损解出来的像素，
//     按原版 getSprites 的层 / 列 / 行顺序 drawImage 上去；底色就是原版 RGB(147,144,254)。
//   · 主角画的是**鲸鱼娘**：动作名还是原版那套（stand/run0/run1/run2/jump/brake），
//     对应皮肤里的 idle / run / jump 帧，塞进原版 56×56 的 Mario 位置，素材朝左 →
//     向右走时绕中心镜像。
//
// 时钟沿用 platform/clock.ts 的共享 ticker（隐藏标签页一起停）；弹窗翻走就摘掉。
// 画布 4× 整数倍 + nearest-neighbor，和 surface.ts 是同一套路。

import { addTicker } from './clock.ts';
import { spriteBitmap } from './bitmap.ts';
import type { Waker } from '../player/scheduler.ts';
import { decodeOriginal, ORIGINAL_SPRITES } from '../game/assets.ts';
import type { OriginalKind } from '../game/assets.ts';
import { heroFor } from '../game/hero.ts';
import type { Hero, HeroPose } from '../game/hero.ts';
import type { Artwork } from '../skin/model.ts';
import {
  GAME,
  createGame,
  nextWakeMs,
  pressJump,
  releaseJump,
  resizeGame,
  setLeft,
  setRight,
  stepGame,
  visibleEntities,
  WORLD_H,
  WORLD_W,
} from '../game/engine.ts';
import type { GameState, MarioState } from '../game/engine.ts';

const SCALE = 4;

/** 视口放大倍数：120×75 的小舞台里把鲸鱼娘放大到看得清（原版整屏缩进来只有 ~5 CSS px）。 */
export const GAME_ZOOM = 2.2;

export interface GameOptions {
  canvas: HTMLCanvasElement;
  container: HTMLElement | null;
  hero?: Artwork | null;
}

export interface GameHandle extends Waker {
  press(): void;
  release(): void;
  left(down: boolean): void;
  right(down: boolean): void;
}

const assetCache = new Map<OriginalKind, HTMLCanvasElement | null>();

/** 把原版 PNG 解出来的像素行画进一块离屏 canvas（1:1 原图像素尺寸）。 */
function assetCanvas(kind: OriginalKind): HTMLCanvasElement | null {
  if (assetCache.has(kind)) return assetCache.get(kind) || null;
  if (typeof document === 'undefined') return null;
  const raw = ORIGINAL_SPRITES[kind];
  const canvas = document.createElement('canvas');
  canvas.width = raw.w;
  canvas.height = raw.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    assetCache.set(kind, null);
    return null;
  }
  const decoded = decodeOriginal(kind);
  for (const group of decoded.groups) {
    ctx.fillStyle = group.color;
    for (const run of group.runs) {
      ctx.fillRect(run.x, run.y, run.w, 1);
    }
  }
  assetCache.set(kind, canvas);
  return canvas;
}

export function resetGameAssetCache(): void {
  assetCache.clear();
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/** 开始游戏（打开 C 页就开跑，和原版 main() 一样没有"开始"门）。 */
export function startGame(opts: GameOptions): GameHandle {
  const canvas = opts.canvas;
  const state: GameState = createGame(nowMs(), measureWidth());

  const heroArt = opts.hero || null;
  const hero = heroArt ? heroFor(heroArt) : null;
  const palette = heroArt ? heroArt.palette : [];

  const ctx = canvas.getContext('2d');
  if (ctx) ctx.imageSmoothingEnabled = false;

  let width = state.width;
  let lastNow: number | null = null;

  function measureWidth(): number {
    const container = opts.container;
    if (!container) return GAME.w;
    const value = container.clientWidth;
    return value > 0 ? value : GAME.w;
  }

  function resize(next: number): void {
    if (next === width && canvas.width === next * SCALE) return;
    width = next;
    canvas.width = next * SCALE;
    canvas.height = GAME.h * SCALE;
    canvas.style.width = next + 'px';
    canvas.style.height = GAME.h + 'px';
    canvas.style.imageRendering = 'pixelated';
    if (ctx) ctx.imageSmoothingEnabled = false;
  }

  function poseFor(now: number, m: MarioState): HeroPose | null {
    if (!hero) return null;
    if (m.action === 'jump') return hero.jump;
    if (m.action === 'brake') return hero.run[0];
    if (m.action === 'run0') return hero.run[0];
    if (m.action === 'run1') return hero.run[Math.min(hero.run.length - 1, Math.floor(hero.run.length / 3))];
    if (m.action === 'run2') return hero.run[Math.min(hero.run.length - 1, Math.floor((hero.run.length * 2) / 3))];
    const ms = hero.idleFrameMs > 0 ? hero.idleFrameMs : 160;
    return hero.idle[Math.floor(now / ms) % hero.idle.length];
  }

  function paintHero(now: number, m: MarioState, camX: number, camY: number): void {
    if (!ctx || !hero) return;
    const pose = poseFor(now, m);
    if (!pose) return;
    const bitmap = spriteBitmap(pose.sprite, palette, 1);
    if (!bitmap) return;

    // 原版 Mario 是 56×56 的图，摆在 (globalX, globalY)；视口裁切后再画。
    // 把鲸鱼娘的内容盒等比塞进这 56×56，脚底对齐盒子底边。
    const boxX = m.globalX - camX;
    const boxY = m.globalY - camY;
    const fit = GAME.playerSize / Math.max(hero.boxW, hero.boxH);
    const centerX = boxX + GAME.playerSize / 2;
    const feetY = boxY + GAME.playerSize;
    const dx = centerX - (hero.boxW * fit) / 2 + (pose.sx - hero.boxLeft) * fit;
    const dy = feetY - (hero.boxBottom - pose.sy) * fit;
    const bottom = feetY - (hero.boxBottom - (pose.sy + pose.sh)) * fit;
    const dw = pose.sw * fit;
    const dh = bottom - dy;
    if (dw <= 0 || dh <= 0) return;

    ctx.save();
    if (m.direction === 1) {
      // 素材朝左，原版向右走时是正向（朝右）—— 所以向右要镜像。
      ctx.translate(Math.round(centerX * 2), 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(bitmap, pose.sx, pose.sy, pose.sw, pose.sh, dx, dy, dw, dh);
    ctx.restore();
  }

  function draw(now: number): void {
    if (!ctx) return;
    const m = state.player;
    const renderScale = (canvas.height * GAME_ZOOM) / GAME.viewH;
    const viewW = canvas.width / renderScale;
    const viewH = canvas.height / renderScale;

    // 横向：主角放在视口 40% 处（右边留视野），两头夹在世界内。
    const centerX = m.globalX + GAME.playerSize / 2;
    const camX = clamp(centerX - viewW * 0.4, 0, Math.max(0, WORLD_W - viewW));

    // 竖向：站在地上时底部留 40 世界 px 地面；跳到高处时镜头上移让位，
    // 但最多移到地面刚好还在视口底边（原版地图地面顶在 y=12*56=672）。
    const floorTop = 12 * GAME.gridH;
    const restY = floorTop + 40 - viewH;
    const headroom = viewH * 0.06;
    const minY = Math.max(0, floorTop + 4 - viewH);
    let camY = Math.min(restY, Math.max(minY, m.globalY - headroom));
    camY = clamp(camY, 0, Math.max(0, WORLD_H - viewH));

    ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = GAME.skyColor;
    ctx.fillRect(0, 0, viewW, viewH);

    const entities = visibleEntities(state);
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      const img = assetCanvas(e.kind);
      if (!img) continue;
      ctx.drawImage(img, e.globalX - camX, e.globalY - camY);
    }
    paintHero(now, m, camX, camY);
  }

  function tick(now: number): number {
    if (now - state.at > 250) state.at = now - GAME.stepMs;
    lastNow = now;
    stepGame(state, now);
    draw(now);
    return nextWakeMs(state);
  }

  resize(state.width);
  const off = addTicker(tick);

  let observer: { observe: (target: Element) => void; disconnect: () => void } | null = null;
  if (opts.container && typeof ResizeObserver !== 'undefined') {
    try {
      observer = new ResizeObserver(() => {
        const next = measureWidth();
        resizeGame(state, next);
        resize(state.width);
        off.wake();
      });
      observer.observe(opts.container);
    } catch {
      observer = null;
    }
  }
  void lastNow;

  const handle = (() => {
    off();
    if (observer) observer.disconnect();
  }) as GameHandle;
  handle.wake = () => off.wake();
  handle.press = () => {
    pressJump(state);
    off.wake();
  };
  handle.release = () => {
    releaseJump(state);
    off.wake();
  };
  handle.left = (down: boolean) => {
    setLeft(state, down);
    off.wake();
  };
  handle.right = (down: boolean) => {
    setRight(state, down);
    off.wake();
  };
  return handle;
}
