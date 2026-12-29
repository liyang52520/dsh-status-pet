import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_BAND,
  DAMPING_SPEED_SEQUENCE,
  DIR_BOTTOM,
  GAME,
  MAP,
  WORLD_H,
  WORLD_W,
  createGame,
  nextWakeMs,
  parseMap,
  pressJump,
  releaseJump,
  sanitizeWidth,
  setLeft,
  setRight,
  stepGame,
  visibleEntities,
  visibleWorldWidth,
  type GameState,
} from '../src/game/engine.ts';
import {
  ORIGINAL_SPRITES,
  decodeBase64,
  decodeOriginal,
  resetOriginalCache,
  type OriginalKind,
} from '../src/game/assets.ts';

interface Harness {
  state: GameState;
  now: number;
  tick(frames?: number): void;
  advance(ms: number): void;
  settle(): void;
}

function harness(width = 120): Harness {
  const state = createGame(0, width);
  const h: Harness = {
    state,
    now: 0,
    tick(frames = 1) {
      for (let i = 0; i < frames; i++) {
        h.now += GAME.stepMs;
        stepGame(state, h.now);
      }
    },
    advance(ms: number) {
      let left = ms;
      while (left > 0) {
        const step = Math.min(left, GAME.stepMs);
        h.now += step;
        left -= step;
        stepGame(state, h.now);
      }
    },
    settle() {
      h.tick(12);
    },
  };
  return h;
}

function floorOf(state: GameState): GameState['sprites'][number] {
  const floor = state.sprites.find((s) => s.kind === 'floor');
  assert.ok(floor);
  return floor;
}

test('原始素材：20 张 super_mario PNG 无损搬进来，尺寸与像素行对得上', () => {
  const expected: Array<[OriginalKind, number, number]> = [
    ['floor', 64, 56],
    ['block', 64, 56],
    ['brick', 64, 56],
    ['brickSecret', 64, 56],
    ['question', 64, 56],
    ['tube2', 128, 112],
    ['tube3', 128, 168],
    ['tube4', 128, 224],
    ['cloud3', 192, 112],
    ['cloud4', 256, 112],
    ['cloud5', 320, 112],
    ['hill3', 192, 112],
    ['hill5', 320, 168],
    ['bush3', 192, 56],
    ['bush4', 256, 56],
    ['bush5', 320, 56],
    ['castle', 320, 280],
    ['flag', 128, 56],
    ['flagpole', 64, 504],
    ['greenball', 64, 56],
  ];
  resetOriginalCache();
  for (const [kind, w, h] of expected) {
    const raw = ORIGINAL_SPRITES[kind];
    assert.equal(raw.w, w, `${kind} 宽`);
    assert.equal(raw.h, h, `${kind} 高`);
    assert.ok(raw.palette.length >= 2 && raw.palette.length <= 6, `${kind} 调色板`);
    for (const color of raw.palette) assert.ok(color.startsWith('rgba('), `${kind} 颜色 ${color}`);
    const decoded = decodeOriginal(kind);
    assert.equal(decoded.w, w);
    assert.equal(decoded.h, h);
    let painted = 0;
    for (const group of decoded.groups) {
      assert.ok(group.runs.length > 0);
      for (const run of group.runs) {
        assert.ok(run.x >= 0 && run.x + run.w <= w, `${kind} 像素段出界`);
        assert.ok(run.y >= 0 && run.y < h);
        painted += run.w;
      }
    }
    assert.ok(painted > w * h * 0.1, `${kind} 太稀`);
  }
  // base64 解码往返：'AAECAw==' -> 0,1,2,3
  assert.deepEqual(Array.from(decodeBase64('AAECAw==')), [0, 1, 2, 3]);
});

test('地图：冻结的 208×13 两层关卡与图块数量', () => {
  assert.equal(MAP.cols, 208);
  assert.equal(MAP.rows, 13);
  assert.equal(MAP.layers, 2);
  assert.equal(WORLD_W, 208 * 64);
  assert.equal(WORLD_H, 13 * 56);
  assert.equal(parseMap().sprites.length, MAP.sprites.length);

  const counts: Record<string, number> = {};
  for (const s of MAP.sprites) {
    counts[s.kind] = (counts[s.kind] || 0) + 1;
    assert.ok(s.layer === 0 || s.layer === 1);
  }
  assert.ok((counts.floor || 0) > 150);
  assert.ok((counts.block || 0) > 50);
  assert.ok((counts.brick || 0) > 10);
  assert.ok((counts.question || 0) >= 4);
  assert.equal(counts.tube2, 3);
  assert.equal(counts.tube3, 1);
  assert.equal(counts.tube4, 2);
  assert.equal(counts.castle, 1);
  assert.equal(counts.flagpole, 1);
  assert.equal(counts.flag, 1);
  assert.equal(counts.greenball, 1);
  assert.equal(counts.brickSecret, 1);
  assert.ok((counts.cloud3 || 0) + (counts.cloud4 || 0) + (counts.cloud5 || 0) >= 8);
});

test('开局：出生在 (2*64, 10*56)，按原版重力落到地面（y=617）', () => {
  const h = harness();
  const s = h.state;
  assert.equal(s.player.globalX, 2 * 64);
  assert.equal(s.player.globalY, 10 * 56);
  assert.equal(s.player.width, 56);
  assert.equal(s.player.height, 56);
  assert.equal(s.player.status, 'stand');
  assert.equal(s.player.action, 'stand');
  assert.equal(s.player.direction, 1);
  assert.equal(s.viewX, 0);
  assert.equal(nextWakeMs(s), GAME.frameMs);

  h.tick(12);
  const floor = floorOf(s);
  assert.equal(s.player.globalY, floor.globalY - 56 + 1, '停在离地精确 1 px 重叠处（原版算法）');
  assert.equal(s.player.globalY, 617);
  assert.equal((s.player.collisionDirs & DIR_BOTTOM) !== 0, true);
  assert.equal(s.player.vy, 0);
  assert.equal(s.player.status, 'stand');
  assert.equal(visibleWorldWidth(s), 120 * (GAME.viewH / GAME.h));
  assert.ok(CLOUD_BAND[1] < GAME.floor);
});

test('移动：加速度 2 / 摩擦 1 / 最高速 20，原版逐帧数值', () => {
  const h = harness();
  h.settle();
  const s = h.state;
  const x0 = s.player.globalX;

  setRight(s, true);
  const seq: number[] = [];
  for (let i = 0; i < 25; i++) {
    h.tick(1);
    seq.push(s.player.vx);
  }
  assert.deepEqual(seq, [
    2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    20, 20, 20, 20, 20, 20,
  ]);
  assert.ok(s.player.globalX > x0);
  assert.equal(s.player.direction, 1);
  assert.equal(s.player.status, 'run');
  // 原版 run0 / run1 / run2 每 3 帧换一次
  const actions = new Set<string>();
  for (let i = 0; i < 12; i++) {
    h.tick(1);
    if (s.player.action.startsWith('run')) actions.add(s.player.action);
  }
  assert.deepEqual([...actions].sort(), ['run0', 'run1', 'run2']);

  // 松手：摩擦先 2 后 1 地减速到 0，然后回 stand
  setRight(s, false);
  const dec: number[] = [];
  for (let i = 0; i < 30; i++) {
    h.tick(1);
    dec.push(s.player.vx);
    if (s.player.vx === 0) break;
  }
  assert.deepEqual(dec, [18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  assert.equal(s.player.status, 'stand');
  h.tick(1);
  assert.equal(s.player.action, 'stand');

  // 反向按左：先 brake，速度过零回到 run，方向变左
  setRight(s, true);
  h.tick(30);
  assert.ok(s.player.vx > 0);
  setRight(s, false);
  setLeft(s, true);
  h.tick(1);
  assert.equal(s.player.status, 'brake');
  h.tick(1);
  assert.equal(s.player.action, 'brake');
  for (let i = 0; i < 20; i++) h.tick(1);
  assert.equal(s.player.direction, -1);
  assert.ok(s.player.vx < 0);
  setLeft(s, false);
});

test('跳跃：固定 -50 起跳、顶点 275 px、滞空 21 帧；按早了留到落地', () => {
  const h = harness();
  h.settle();
  const s = h.state;
  const groundY = s.player.globalY;

  pressJump(s);
  h.tick(1);
  assert.equal(s.player.status, 'jump');
  assert.equal(s.player.action, 'stand', '原版起跳这一帧 action 还没切');
  assert.equal(s.player.vy, -50);
  assert.equal(s.player.globalY, groundY - 50);
  assert.equal(s.player.isSpaceKeyDown, false, '起跳消耗掉空格');
  h.tick(1);
  assert.equal(s.player.action, 'jump');

  let minY = s.player.globalY;
  let frames = 1;
  let landedAt = -1;
  while (frames < 60) {
    h.tick(1);
    frames++;
    minY = Math.min(minY, s.player.globalY);
    if ((s.player.collisionDirs & DIR_BOTTOM) !== 0 && s.player.globalY > 560) {
      landedAt = frames;
      break;
    }
  }
  assert.equal(groundY - minY, 275, '离地顶点 275 px（原版离散积分）');
  assert.equal(landedAt, 21);
  assert.equal(s.player.globalY, groundY);
  h.tick(1);
  assert.equal(s.player.status, 'stand');
  assert.equal(s.player.action, 'jump', '落地的这一帧先由 jump 状态切回 stand');
  h.tick(1);
  assert.equal(s.player.action, 'stand');

  // 空中按一下空格不会叠速度；落地后（还按着）会接跳 —— 原版 isSpaceKeyDown 行为
  pressJump(s);
  h.tick(5);
  const vyBefore = s.player.vy;
  pressJump(s);
  h.tick(1);
  assert.equal(s.player.vy, vyBefore + GAME.gravity, '空中按跳只缓冲');
  let guard = 0;
  while (!((s.player.collisionDirs & DIR_BOTTOM) !== 0 && s.player.globalY === groundY) && guard++ < 60) {
    h.tick(1);
  }
  let rejumped = false;
  for (let i = 0; i < 6; i++) {
    h.tick(1);
    if (s.player.status === 'jump' && s.player.vy < 0) {
      rejumped = true;
      break;
    }
  }
  assert.equal(rejumped, true, '落地后接跳');
  assert.equal(s.player.isSpaceKeyDown, false, '接跳把缓冲消耗掉');
  releaseJump(s); // 原版 keyup 对空格不动
  // 这一轮落地不会再跳
  guard = 0;
  while (!((s.player.collisionDirs & DIR_BOTTOM) !== 0 && s.player.globalY === groundY) && guard++ < 60) {
    h.tick(1);
  }
  h.tick(10);
  assert.notEqual(s.player.status, 'jump', '没有缓冲时落地不跳');
});

test('碰撞：管道侧面挡人、会站在管道顶上；世界左右可走', () => {
  const h = harness();
  h.settle();
  const s = h.state;
  const pipe = s.sprites.find((sp) => sp.kind === 'tube2');
  assert.ok(pipe);

  // 放到管道左边同高度的地面上，向右走会被挡住
  s.player.globalX = pipe.globalX - 56 - 40;
  s.player.globalY = 617;
  s.player.vx = 0;
  s.player.vy = 0;
  s.player.status = 'stand';
  s.player.action = 'stand';
  s.player.collisionDirs = DIR_BOTTOM;
  setRight(s, true);
  h.tick(90);
  assert.equal(s.player.globalX + 55, pipe.globalX, '右边缘（含端点的 56 px 盒）贴住管道左边缘');
  assert.equal(s.player.vx, 0);
  setRight(s, false);

  // 放到管道上方自由落体，会站在管道顶
  s.player.globalX = pipe.globalX + 4;
  s.player.globalY = pipe.globalY - 56 - 30;
  s.player.vx = 0;
  s.player.vy = 0;
  s.player.status = 'stand';
  s.player.action = 'stand';
  s.player.collisionDirs = 0;
  h.tick(30);
  assert.equal((s.player.collisionDirs & DIR_BOTTOM) !== 0, true);
  assert.equal(s.player.globalY, pipe.globalY - 56 + 1, '站在管道顶（原版 1 px 重叠判定）');
  assert.equal(s.player.vy, 0);
});

test('砖块：从下面顶到会播原版 13 帧弹跳序列；问号箱/实心块不动', () => {
  const h = harness();
  h.settle();
  const s = h.state;
  const brick = s.sprites.find((sp) => sp.kind === 'brick');
  assert.ok(brick);
  assert.equal(DAMPING_SPEED_SEQUENCE[0], -11);
  assert.equal(DAMPING_SPEED_SEQUENCE[12], 0);

  const homeY = brick.globalY;
  s.player.globalX = brick.globalX + 4;
  s.player.globalY = brick.globalY + brick.height + 10;
  s.player.vx = 0;
  s.player.vy = -20;
  s.player.status = 'jump';
  s.player.action = 'jump';
  s.player.collisionDirs = 0;

  let bumped = false;
  for (let i = 0; i < 20; i++) {
    h.tick(1);
    if (brick.bumpStatus === 'damping') {
      bumped = true;
      break;
    }
  }
  assert.ok(bumped, '顶到砖块底触发 damping');
  const offsets: number[] = [];
  for (let i = 0; i < 14; i++) {
    h.tick(1);
    offsets.push(brick.globalY - homeY);
  }
  assert.equal(brick.bumpStatus, 'static');
  assert.equal(brick.globalY, homeY, '弹完回原位');
  assert.deepEqual(offsets.slice(0, 12), [-11, -16, -16, -12, -6, 0, 4, 7, 6, 5, 2, 0]);

  // 问号箱是普通实心块（原版没有触发器）
  const box = s.sprites.find((sp) => sp.kind === 'question');
  assert.ok(box);
  assert.equal(box.trigger, false);
  assert.equal(box.bumpStatus, 'static');
});

test('镜头：主角离 viewX 超过 6 格（384）时把 viewX 拉过去；往回走不后退', () => {
  const h = harness();
  h.settle();
  const s = h.state;
  setRight(s, true);
  h.tick(80);
  assert.ok(s.player.globalX > GAME.startX + 384);
  const vx = s.player.vx;
  assert.equal(s.viewX, s.player.globalX - vx - GAME.cameraMargin, '镜头在上一帧主角位置后 6 格');
  setRight(s, false);
  h.tick(30);
  h.tick(2);
  assert.equal(s.viewX, s.player.globalX - GAME.cameraMargin, '站定后镜头精确对齐');
  const cam = s.viewX;
  setLeft(s, true);
  h.tick(40);
  assert.equal(s.viewX, cam, '往回走镜头不后退');
  assert.ok(s.player.globalX - s.viewX < GAME.cameraMargin);
  setLeft(s, false);
});

test('掉出世界：落到视野下方就放回出生点（唯一的原版之外兜底）', () => {
  const h = harness();
  h.settle();
  const s = h.state;
  // 第一处坑：找第 12 行没有地板的一列
  const floors = new Set(s.sprites.filter((sp) => sp.kind === 'floor' && sp.row === 12).map((sp) => sp.col));
  let gap = -1;
  for (let col = 0; col < MAP.cols; col++) {
    if (!floors.has(col)) {
      gap = col;
      break;
    }
  }
  assert.ok(gap > 0, '地图里有坑');
  s.player.globalX = gap * 64 + 4;
  s.player.globalY = 700;
  s.player.vx = 0;
  s.player.vy = 0;
  s.player.status = 'jump';
  s.player.collisionDirs = 0;
  s.viewX = 2000;
  let reset = false;
  for (let i = 0; i < 60; i++) {
    h.tick(1);
    if (s.player.globalX === GAME.startX && s.player.globalY === GAME.startY) {
      reset = true;
      break;
    }
  }
  assert.ok(reset, '掉到 y > 728+112 之后回到出生点');
  assert.equal(s.viewX, 0);
  assert.equal(s.player.vx, 0);
  assert.equal(s.player.vy, 0);
});

test('时间：不同帧率序列同样落点；大 dt 被夹住；NaN 不污染', () => {
  const a = harness();
  const b = harness();
  a.settle();
  b.settle();
  setRight(a.state, true);
  setRight(b.state, true);
  // 24 个固定帧 = 1000 ms；b 用 60 次 1000/60 ms 喂进去
  for (let i = 0; i < 24; i++) a.tick(1);
  let left = 1000;
  while (left > 0) {
    const dt = Math.min(left, 1000 / 60);
    b.now += dt;
    left -= dt;
    stepGame(b.state, b.now);
  }
  assert.ok(Math.abs(a.state.player.globalX - b.state.player.globalX) <= 1);
  assert.ok(Math.abs(a.state.frame - b.state.frame) <= 1);

  const c = harness();
  c.settle();
  const f0 = c.state.frame;
  c.now += 10000;
  stepGame(c.state, c.now);
  assert.ok(c.state.frame - f0 <= 2, '时间断层最多推进一个钳住的 dt');

  const d = harness();
  d.settle();
  setRight(d.state, true);
  stepGame(d.state, Number.NaN);
  stepGame(d.state, Number.POSITIVE_INFINITY);
  assert.ok(Number.isFinite(d.state.player.globalX));
  assert.ok(Number.isFinite(d.state.player.globalY));
  assert.ok(Number.isFinite(d.state.player.vx));
  assert.ok(Number.isFinite(d.state.player.vy));
});

test('实体顺序与视野：层 0 先画、层 1 后画，按列/行排序；可见列表只含视野附近', () => {
  const h = harness();
  const s = h.state;
  const all = s.sprites;
  for (let i = 1; i < all.length; i++) {
    const prev = all[i - 1];
    const cur = all[i];
    const order = prev.layer - cur.layer || prev.col - cur.col || prev.row - cur.row || prev.order - cur.order;
    assert.ok(order <= 0, `第 ${i} 个物体顺序不对`);
  }
  const visible = visibleEntities(s);
  assert.ok(visible.length > 0 && visible.length < all.length);
  assert.equal(visible[0].layer, 0);
  assert.equal(visible[visible.length - 1].layer, 1);
  assert.equal(sanitizeWidth(0), GAME.minW);
  assert.equal(sanitizeWidth(Number.NaN), GAME.w);
});

test('弹窗：舞台是游戏窗的 1/3（约 187×155），没有"点开游戏再放大"的另一套规则', async () => {
  const { popupSize, POPUP_METRICS, THEME } = await import('../src/platform/theme.ts');
  const { STAGE, STAGE_ZOOM, STAGE_VIEW } = await import('../src/game/stage.ts');
  assert.equal(STAGE.w, 560);
  assert.equal(STAGE.h, 464);
  assert.equal(STAGE_ZOOM, 3);
  assert.ok(Math.abs(STAGE_VIEW.w - STAGE.w / 3) < 1e-9);
  assert.ok(Math.abs(STAGE_VIEW.h - STAGE.h / 3) < 1e-9);
  assert.equal(POPUP_METRICS.stageW, STAGE_VIEW.w);
  assert.equal(POPUP_METRICS.stageH, STAGE_VIEW.h);
  assert.equal(POPUP_METRICS.lineW, STAGE_VIEW.w);
  const { w, h } = popupSize();
  assert.ok(w > STAGE_VIEW.w && h > STAGE_VIEW.h, '面板 = 舞台 + 外围内边距/字幕/按键');
  assert.ok(w < 240 && h < 260, '面板是约 214×227 的小窗，不是半个屏幕');
  assert.ok(!THEME.includes('game-open'), '点击游戏不该再把面板放大成另一扇窗');
  assert.ok(THEME.includes('transform:scale(0.3333333333333333)'), '游戏画布按 1/3 缩小显示');
});
