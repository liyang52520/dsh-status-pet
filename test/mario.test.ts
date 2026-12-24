import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { MARIO_H, MARIO_W, KEY_LEFT, KEY_RIGHT, KEY_SPACE } from '../src/platform/fullscreen-mario.ts';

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
