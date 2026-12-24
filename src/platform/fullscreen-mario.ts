// C 游戏页：完整 Super Mario Bros 复刻（FullScreenMario）的宿主适配。
//
// FullScreenMario 自带 32 关地图、敌人（板栗仔/乌龟/食人花/炮弹…）、道具（蘑菇/火焰花/
// 无敌星/金币）、大小形态、火球、音效/计分/生命/时间，以及原版比例的 512×464（NES
// 256×232 ×2）画面。这里只做三件事：
//   1. 在游戏页的容器里启动它（屏幕放大到 560×464，让生命数也显示出来）；
//   2. 把 Player 的绘制换成当前皮肤的鲸鱼娘（素材朝左，朝右时镜像）；
//   3. 接管键盘（忽略输入框里的键）与触屏按钮的按下/松开，并在卸载时清理。

import { loadMarioChunk } from './mario-chunk.ts';
import { spriteBitmap } from './bitmap.ts';
import { heroFor } from '../game/hero.ts';
import type { Hero, HeroPose } from '../game/hero.ts';
import type { Artwork } from '../skin/model.ts';

/** 游戏窗尺寸：NES 原版 256×232 放大 2 倍；宽 560 才显示 LIVES 一栏。 */
export const MARIO_W = 560;
export const MARIO_H = 464;

type AnyRecord = Record<string, any>;

export interface MarioGameOptions {
  container: HTMLElement;
  heroArt?: Artwork | null;
}

export interface MarioGameHandle {
  destroy(): void;
  key(code: number, down: boolean): void;
}

/** 游戏里用到的按键码（和 FullScreenMario 的 settings/input.js 一致）。 */
export const KEY_LEFT = 37;
export const KEY_UP = 38;
export const KEY_RIGHT = 39;
export const KEY_DOWN = 40;
export const KEY_SPACE = 32;
export const KEY_SHIFT = 16;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') return false;
  const el = target as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return !!el.isContentEditable;
}

export async function startMarioGame(opts: MarioGameOptions): Promise<MarioGameHandle> {
  const mod = await loadMarioChunk();
  const namespace = mod.FullScreenMario as AnyRecord;
  const Constructor = namespace.FullScreenMario as any;
  if (!Constructor || typeof Constructor !== 'function') {
    throw new Error('FullScreenMario constructor missing');
  }

  // 原版音效和主题音乐（42 个 mp3）以 data URL 打包在 chunk 里：把 AudioPlayr 的
  // 音频元素直接指向这些 data URL，不发网络请求、不受宿主页面路径影响。
  const sounds = mod.SOUNDS || {};
  const AudioNamespace = mod.AudioPlayr as AnyRecord | undefined;
  const AudioClass = AudioNamespace && (AudioNamespace.AudioPlayr as AnyRecord | undefined);
  if (AudioClass && AudioClass.prototype) {
    AudioClass.prototype.createAudio = function embeddedAudio(name: string, directory: string): HTMLAudioElement {
      const audio = document.createElement('audio');
      const data = sounds[directory + '/' + name];
      if (data) {
        const source = document.createElement('source');
        source.type = 'audio/mpeg';
        source.src = data;
        audio.appendChild(source);
        audio.preload = 'auto';
      }
      audio.volume = 0;
      audio.setAttribute('volumeReal', '1');
      audio.setAttribute('used', '0');
      return audio;
    };
    AudioClass.prototype.playSound = function playSoundSafely(sound: HTMLAudioElement | null): boolean {
      try {
        if (!sound || typeof sound.play !== 'function') return false;
        const result = sound.play();
        if (result && typeof result.catch === 'function') result.catch(() => undefined);
        return true;
      } catch {
        return false;
      }
    };
    AudioClass.prototype.pauseSound = function pauseSoundSafely(sound: HTMLAudioElement | null): boolean {
      try {
        if (sound && typeof sound.pause === 'function') sound.pause();
        return !!sound;
      } catch {
        return false;
      }
    };

  }

  const game = new Constructor({ width: MARIO_W, height: MARIO_H }) as AnyRecord;
  const hero = opts.heroArt ? heroFor(opts.heroArt) : null;
  const palette = opts.heroArt ? opts.heroArt.palette : [];

  // 主角绘制：用当前皮肤的鲸鱼娘取代 Mario；其余图块/敌人/道具全部保持原样。
  const drawer = game.PixelDrawer as AnyRecord;
  const originalDraw = drawer.drawThingOnContext as (ctx: CanvasRenderingContext2D, thing: AnyRecord) => void;

  function frameFor(player: AnyRecord, now: number): HeroPose | null {
    if (!hero) return null;
    const moving = Math.abs(Number(player.keys && player.keys.run) || 0) > 0;
    const sprinting = !!(player.keys && player.keys.sprint);
    if (player.jumping || !player.resting) return hero.jump;
    if (moving) {
      const ms = Math.max(55, hero.runFrameMs * (sprinting ? 0.62 : 1));
      const index = Math.floor(now / ms) % hero.run.length;
      return hero.run[index];
    }
    const idleMs = Math.max(80, hero.idleFrameMs);
    return hero.idle[Math.floor(now / idleMs) % hero.idle.length];
  }

  function drawWhale(context: CanvasRenderingContext2D, player: AnyRecord): void {
    if (!hero || !opts.heroArt) return;
    if (player.hidden || (player.opacity !== undefined && player.opacity < 0.02)) return;
    const unitsize = Number(game.unitsize) || 4;
    const width = Number(player.width) * unitsize;
    const height = Number(player.height) * unitsize;
    if (!(width > 0) || !(height > 0)) return;
    const left = Number(player.left) || 0;
    const top = Number(player.top) || 0;
    const centerX = left + width / 2;
    const feetY = top + height;
    const pose = frameFor(player, nowMs());
    const bitmap = pose ? spriteBitmap(pose.sprite, palette, 1) : null;
    if (!pose || !bitmap) return;

    // 小形态盒 32×32，大形态盒 32×64；按高度把鲸鱼娘等比放进去（脚底对齐、水平居中）。
    const fit = (height * 0.94) / Math.max(1, hero.boxH);
    const boxW = hero.boxW * fit;
    const dx = centerX - boxW / 2 + (pose.sx - hero.boxLeft) * fit;
    const dy = feetY - (hero.boxBottom - pose.sy) * fit;
    const dw = pose.sw * fit;
    const dh = pose.sh * fit;
    if (dw <= 0 || dh <= 0) return;

    context.save();
    if (!player.lookleft) {
      // 素材朝左；人物朝右时绕中心水平镜像。
      context.translate(Math.round(centerX * 2), 0);
      context.scale(-1, 1);
    }
    context.imageSmoothingEnabled = false;
    context.drawImage(bitmap, pose.sx, pose.sy, pose.sw, pose.sh, dx, dy, dw, dh);
    context.restore();
  }

  drawer.drawThingOnContext = function patchedDraw(context: CanvasRenderingContext2D, thing: AnyRecord): void {
    if (thing === game.player) {
      drawWhale(context, thing);
      return;
    }
    originalDraw.call(this, context, thing);
  };

  const container = opts.container;
  container.appendChild(game.container as HTMLElement);
  const host = game.container as HTMLElement;
  host.style.width = MARIO_W + 'px';
  host.style.height = MARIO_H + 'px';

  // 键盘：只在游戏窗打开时监听，焦点在输入框里时一个键都不吃。
  const down = (game.InputWriter as AnyRecord).makePipe('onkeydown', 'keyCode') as (event: KeyboardEvent) => void;
  const up = (game.InputWriter as AnyRecord).makePipe('onkeyup', 'keyCode') as (event: KeyboardEvent) => void;
  const handled = new Set<number>([
    KEY_LEFT, KEY_UP, KEY_RIGHT, KEY_DOWN, KEY_SPACE, KEY_SHIFT, 17, 65, 68, 87, 83, 80,
  ]);

  const onKeyDown = (event: KeyboardEvent): void => {
    if (isTypingTarget(event.target)) return;
    if (handled.has(event.keyCode)) event.preventDefault();
    down(event);
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    if (isTypingTarget(event.target)) return;
    if (handled.has(event.keyCode)) event.preventDefault();
    up(event);
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);

  try {
    game.gameStart();
  } catch (err) {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    if (host.parentNode) host.parentNode.removeChild(host);
    throw err;
  }

  // 焦点在打开游戏的按钮上时先挪开，免得空格/回车又激活它。
  try {
    const active = document.activeElement as HTMLElement | null;
    if (active && typeof active.blur === 'function') active.blur();
  } catch {
    // ignore
  }

  return {
    key(code: number, isDown: boolean): void {
      const event = { keyCode: code, preventDefault() {} } as unknown as KeyboardEvent;
      if (isDown) down(event);
      else up(event);
    },
    destroy(): void {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      try {
        (game.GamesRunner as AnyRecord).pause();
      } catch {
        // ignore
      }
      try {
        (game.AudioPlayer as AnyRecord).clearAll();
      } catch {
        // ignore
      }
      if (host.parentNode) host.parentNode.removeChild(host);
      drawer.drawThingOnContext = originalDraw;
    },
  };
}
