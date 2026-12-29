import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { MARIO_H, MARIO_W, KEY_LEFT, KEY_RIGHT, KEY_SPACE } from '../src/platform/fullscreen-mario.ts';
import {
  FIRE_PALETTE,
  NORMAL_PALETTE,
  heroFacesLeft,
  heroPoseFor,
  marioHeroFrame,
} from '../src/game/mario-hero.ts';

const root = resolve(import.meta.dirname, '..');
const vendor = resolve(root, 'vendor/fullscreenmario/Source');

test('完整复刻：FullScreenMario 的 32 关地图、20+ 敌人道具系统和 42 个原版音效都在', () => {
  const files = readFileSync(resolve(root, 'vendor/fullscreenmario/FILES.txt'), 'utf8')
    .split(/\n/).map((x) => x.trim()).filter(Boolean);
  assert.ok(files.length >= 80, 'vendor 文件清单不完整');
  assert.ok(files.includes('FullScreenMario.js'));
  for (const rel of files) assert.ok(existsSync(resolve(vendor, rel)), `缺少 ${rel}`);
  const maps = readdirSync(resolve(vendor, 'settings/maps')).filter((n) => n.endsWith('.js'));
  for (const world of ['1-1', '1-2', '1-3', '1-4', '8-4']) {
    assert.ok(maps.includes(world + '.js'), `${world} 地图缺失`);
  }
  assert.ok(maps.length >= 33, '应有 32 关 + Random 地图');
  const sounds = [
    ...readdirSync(resolve(vendor, 'Sounds/Sounds/mp3')).map((n) => 'Sounds/' + n),
    ...readdirSync(resolve(vendor, 'Sounds/Themes/mp3')).map((n) => 'Themes/' + n),
  ];
  assert.equal(sounds.length, 42, '42 个原版 mp3 音效/主题');
  assert.ok(sounds.includes('Sounds/Jump Super.mp3'));
  assert.ok(sounds.includes('Themes/Overworld.mp3'));

  assert.equal(MARIO_W, 560, '游戏窗宽 560 才显示 LIVES');
  assert.equal(MARIO_H, 464, 'NES 256×232 ×2 原版比例');
  assert.deepEqual([KEY_LEFT, KEY_RIGHT, KEY_SPACE], [37, 39, 32]);
});

test('主角精灵：尺寸对齐原版马里奥（小 32 / 大 64 / 蹲 44 CSS px），小与大与蹲都是独立像素行', () => {
  const small = marioHeroFrame(1, 'player normal small still');
  const big = marioHeroFrame(2, 'player normal large still');
  assert.equal(small.size, 'small');
  assert.equal(small.sprite.w, 24);
  assert.equal(small.sprite.h, 32, '小形态高 32 CSS px = 小马里奥 16×16 NES ×2');
  assert.equal(big.size, 'big');
  assert.equal(big.sprite.w, 48);
  assert.equal(big.sprite.h, 64, '大形态高 64 CSS px = 大马里奥 16×32 NES ×2');

  const crouch = marioHeroFrame(2, 'player normal large crouching');
  assert.equal(crouch.pose, 'crouch');
  assert.equal(crouch.sprite.h, 44, '下蹲 11 units × 4 = 44 CSS px');
  assert.equal(crouch.sprite.w, 48);

  const dead = marioHeroFrame(2, 'player normal small dead');
  assert.equal(dead.size, 'small', '死亡时 FSM 把盒子缩回小形态');
  assert.equal(dead.pose, 'dead');
  assert.ok(dead.sprite.w <= 32 && dead.sprite.h <= 32);

  // 精灵真的画了像素（不是空图），而且四角透明。
  const px = big.sprite.px;
  assert.ok(px.some((v) => v > 0));
  assert.equal(px[0], 0);
  assert.equal(px[px.length - 1], 0);
  for (const v of px) assert.ok(v < NORMAL_PALETTE.length, '像素下标必须在调色板内');
});

test('主角动作：跟着 FSM 的 className token 切帧，跑/跳/蹲/死亡都不同', () => {
  const pose = (power: number, name: string): string => heroPoseFor(power, name).pose;
  assert.equal(pose(2, 'player normal large running one'), 'run1');
  assert.equal(pose(2, 'player normal large running two'), 'run2');
  assert.equal(pose(2, 'player normal large running three'), 'run3');
  assert.equal(pose(2, 'player normal large jumping'), 'jump');
  assert.equal(pose(2, 'player normal large skidding'), 'run3');
  assert.equal(pose(2, 'player normal large crouching'), 'crouch');
  assert.equal(pose(1, 'player normal small crouching'), 'idle', '小形态不能蹲');
  assert.equal(pose(2, 'player normal small dead'), 'dead');

  const cases = ['still', 'running one', 'running two', 'running three', 'jumping', 'crouching'];
  const distinct = new Set(cases.map((cls) => {
    const frame = marioHeroFrame(2, `player normal large ${cls}`);
    return frame.pose + ':' + Array.from(frame.sprite.px).join(',');
  }));
  assert.equal(distinct.size, 6, '待机/三帧跑/跳/蹲的像素行各不相同');
  assert.equal(marioHeroFrame(2, 'player normal large running one'), marioHeroFrame(2, 'player normal large running one'), '帧对象缓存复用');
});

test('火焰形态只换调色板；普通态稳定；朝向看 flipHoriz 而不是 lookleft', () => {
  const normal = marioHeroFrame(2, 'player normal large still');
  const fire = marioHeroFrame(3, 'player fiery large still');
  assert.equal(normal.look, 'normal');
  assert.equal(fire.look, 'fire');
  assert.equal(normal.palette, NORMAL_PALETTE);
  assert.equal(fire.palette, FIRE_PALETTE);
  assert.notDeepEqual(FIRE_PALETTE, NORMAL_PALETTE);
  assert.equal(fire.sprite, normal.sprite, '同形态共用像素，只换颜色');

  assert.equal(heroFacesLeft(true, false), true);
  assert.equal(heroFacesLeft(false, true), false, 'flipHoriz 是当前是否镜像的真话');
  assert.equal(heroFacesLeft(undefined, true), true);
  assert.equal(heroFacesLeft(undefined, 0), false);

  const host = readFileSync(resolve(root, 'src/platform/fullscreen-mario.ts'), 'utf8');
  assert.ok(!host.includes('lookleft'), 'Player.lookleft 不会跟着左右走变，旧写法会让鲸鱼娘倒着跑');
  assert.ok(host.includes('heroFacesLeft(player.flipHoriz'), '朝向必须读 FSM 的 flipHoriz');
});
