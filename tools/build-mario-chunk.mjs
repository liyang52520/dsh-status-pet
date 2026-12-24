// 把 vendor/fullscreenmario 的完整 Super Mario Bros 复刻（FullScreenMario，MIT）
// 打成一个按需加载的 chunk：client.mario.js（和 client.artwork.js 一样由模块加载器
// require.async('./client.mario.js') 拉取）。 源码/地图/像素素材都在 vendor 里，
// 这个脚本只负责按 index.html 的顺序拼成一个自包含 IIFE，不改内容。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = resolve(root, 'vendor/fullscreenmario/Source');
const list = readFileSync(resolve(root, 'vendor/fullscreenmario/FILES.txt'), 'utf8')
  .split(/\n/)
  .map((line) => line.trim())
  .filter(Boolean);

const parts = [];
for (const rel of list) {
  const code = readFileSync(resolve(vendor, rel), 'utf8').replace(/^\uFEFF/, '');
  // 防止 vendor 代码里出现字面量 </script> 提前闭合加载器的 script 标签
  parts.push('/* ' + rel + ' */\n' + code.replace(/<\/script/gi, '<\\/script'));
}

// 原版音效/主题（42 个 mp3，共 ~0.8 MB）转成 data URL 一并打包：不受页面路径影响，
// 也不发网络请求。 key 是 "Sounds/Name" / "Themes/Name"（AudioPlayr 的 directory）。
const soundDirs = ['Sounds', 'Themes'];
const sounds = {};
for (const dir of soundDirs) {
  const folder = resolve(vendor, 'Sounds', dir, 'mp3');
  let names = [];
  try {
    names = readdirSync(folder).filter((n) => n.endsWith('.mp3'));
  } catch {
    names = [];
  }
  for (const file of names) {
    const name = file.slice(0, -4);
    const data = readFileSync(resolve(folder, file)).toString('base64');
    sounds[dir + '/' + name] = 'data:audio/mpeg;base64,' + data;
  }
}
const soundCount = Object.keys(sounds).length;

const out = `(function () {
window.__ModuleLoader__.load({
  id: '@local/dsh-status-pet',
  chunk: 'client.mario.js',
  factory: function () {
${parts.join('\n')}
    return { FullScreenMario: FullScreenMario, AudioPlayr: AudioPlayr, SOUNDS: ${JSON.stringify(sounds)} };
  }
});
})();
`;

const target = resolve(root, 'client.mario.js');
writeFileSync(target, out);
console.log('client.mario.js', (out.length / 1024 / 1024).toFixed(2) + ' MB', list.length + ' files', soundCount + ' sounds');
