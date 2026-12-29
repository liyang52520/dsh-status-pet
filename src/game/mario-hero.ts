// 游戏页的鲸鱼娘主角精灵（FullScreenMario 宿主用）。
//
// 造型不是手绘：把现有皮肤的待机 / 奔跑 / 跳跃动作帧截图作为参考图交给生图模型，
// 得到与原画一致的 6 个动作像素画，再离线按角色音区压成 14 色索引、重采样到
// **原版马里奥的屏幕盒子**（画面 1 像素 = 1 CSS px）：
//   小形态 24×32（原版小马里奥 16×16 NES px ×2 = 32×32 CSS，脚底对齐）
//   大形态 48×64（原版大马里奥 16×32 NES px ×2 = 32×64 CSS，脚底对齐）
//   下蹲 48×44（原版蹲下 11 units × 4 = 44 CSS）
//   倒地 32×23（死亡时 FSM 会缩回小盒子）
// 精灵全部朝右（和原版马里奥素材同向）；朝左由宿主按 Player.flipHoriz 镜像。
// 火焰形态只换一套调色板（红橙发色 + 白围裙），跑跳帧与普通形态共用像素。
// 生成源图与处理脚本不进仓库，这里只留最终像素行。

import type { Sprite } from '../skin/model.ts';

export type MarioHeroSize = 'small' | 'big';
export type MarioHeroPose = 'idle' | 'run1' | 'run2' | 'run3' | 'jump' | 'crouch' | 'dead';
export type MarioHeroLook = 'normal' | 'fire';

export interface MarioHeroFrame {
  size: MarioHeroSize;
  pose: MarioHeroPose;
  look: MarioHeroLook;
  sprite: Sprite;
  palette: string[];
}

/** 每个像素字符对应的调色板下标（1..14；'.' 透明 = 0）。 */
const ROLE_INDEX: Record<string, number> = {
  k: 1, A: 2, B: 3, C: 4, D: 5, E: 6, F: 7,
  W: 8, w: 9, g: 10, S: 11, s: 12, P: 13, G: 14,
};

/** 普通形态：沿用现有鲸鱼娘的钢蓝 / 奶白 / 浅肤色配色。 */
const NORMAL_INKS = [
  '#1a2440', // k 轮廓、瞳孔
  '#1f2d58', // A 深海蓝（发根 / 裙影）
  '#2e3f6e', // B 海军蓝（头发 / 裙身）
  '#44598f', // C 中蓝
  '#5e79b4', // D 亮蓝（发丝高光 / 围裙小鲸鱼）
  '#88a4d6', // E 浅海蓝
  '#a9c2ea', // F 最浅高光
  '#fbf6f4', // W 白（发箍 / 围裙 / 袜子）
  '#d4cfdd', // w 白阴影
  '#8f95a8', // g 灰蓝阴影
  '#fbe6d8', // S 肤色
  '#eeb6a4', // s 肤色阴影 / 腮红
  '#e89aa2', // P 嘴 / 腮红点缀
  '#e8c45a', // G 金色小星
];

/** 火焰形态：只把蓝发/蓝裙换成红橙（白围裙保留），像原版火焰马里奥换色。 */
const FIRE_INKS = [
  '#33181f',
  '#4a1c20',
  '#7c2624',
  '#b3342a',
  '#d9482e',
  '#f06a3a',
  '#ff9d5c',
  '#fff6f0',
  '#e6d4cc',
  '#b09a94',
  '#fbe6d8',
  '#eeb6a4',
  '#e89aa2',
  '#ffd768',
];

export const NORMAL_PALETTE: string[] = ['', ...NORMAL_INKS];
export const FIRE_PALETTE: string[] = ['', ...FIRE_INKS];

interface PoseSet {
  idle: string[];
  run1: string[];
  run2: string[];
  run3: string[];
  jump: string[];
  crouch?: string[];
  dead: string[];
}

const BIG_ROWS: PoseSet = {
    idle: [
    '......................kkkkkk....................',
    '.....................kkWWWWkkkkkk...............',
    '.................kkkkkkWWWWWWWWWkkkkk...........',
    '...............kkAWWWWWWWWWWAWWWWWWWAk..........',
    '.............kkkkWWWWWWkkWWWAWWWAWWWWk..........',
    '...........kkkkWWWAWWkkkkkkkkkkkkWWWWkkkkkk.....',
    '..........kAAAWWWWAWkkAAAAAAAAAAkkWWWkWWWWk.....',
    '.........kkAAAWWWWkkAAAAAAAAAAAAAkkkWWWWWWk.....',
    '........kAAAAAWWWWAAAAAAAAAAAAAAAAAAkWWWWWk.....',
    '........kAAAAWWkWAAAAAAAAAAAAAAAAAAAkkWWWkk.....',
    '.......kAAAAAkWWkAAAAAAAAAAAAAAAAAAAAAkWkk......',
    '......kkAAAAkkkAAAAAAAAAAAAAAAAAAAAAAAkWkk......',
    '......kkAAAkWWkkAAAAAAAAAAAAAAAAAAAAAAAkkk......',
    '......kkAAAkkWWkAAAAAAAAAAAAAAAAAAAAAAAAk.......',
    '......kkAAkkkkkAAAAAAAAAAAAAAAkkAAAAAAAAk.kkkk..',
    '......kkAAkWWWkAAAAAAAAkkkAAAAkSkkAAAAAAkkkkkkk.',
    '......kkAAkWWWkAAAAAAAkkkkAAAAkSSSkAAAAAkEEEEEk.',
    '..kkkkkkkkkkWWkAAAAAAAkSSkAAAkkSSSSkkkkkkEEEEEk.',
    '..kkEEDDDDDAkkkAAAAAkkSSSkkkkkkSSSSSSSkEEEEEEkk.',
    '..kkEDDDDDDDDDkAAAkkkSSSSSSSSSSSSkkkkSkkEEEEEkk.',
    '..kkDDDDDDDDDDkAAAkkSkkkkkkSSSSSkkkkkSkkkkDFk...',
    '...kkDDDDFDkkkkkAAkkSkkkkkkSSSSSkkkWkSkkSkDAk...',
    '....kkDkEEkSSSSSAAkkkkkkkkSSSSSSkkkWkSkkGSkk....',
    '....kAkEEEkSSSSSkkkkkkkkkkSSSSSSkkkWkSkkkk......',
    '....kAkkkkkssSSsSSkkkkkkkkSSSSSSSkkSSSSkkk......',
    '....kAAkkkkSSSSSSSkksSSSSSSSSSSSSSSSSSSkk.......',
    '.....kAAAAkSSSSSSSkksSSSSSSSSkkSSSSSSSkk........',
    '......kkAAAkkSSSSSkkSSSSSSSSSSSSSSSSSkkk........',
    '......kkAAAAkkkkkAkSSSSSSSSSSSSSSSSkkAkk........',
    '......kAAAkAAAAAAAkkkkkkkkkkkkkkkkkk.kkk........',
    '.......kkkkAAAkkkAkkWWkkWWkWkWkkkkkk............',
    '.......kkkkkkkkkkAkkWWWkkWWkkWWkkkkk............',
    '...............kkkkkkWWWkAAAAkkkWkAkkk..........',
    '..............kAAAAAAkWWkkAAAkkkWkAAAAkk........',
    '.............kkAAAAAAkWWkkkkkkkWWkAAAAAkk.......',
    '.............kAAAAAAAkWWWWWWWWWWWWkAAAAAkk......',
    '.............kAAAAAAAkWWWWDDDWWWWWkAAAAkkkkkkk..',
    '............kkkAAAAAAkWWWDWDDDDWWWkAAAkkSSSSSkk.',
    '...........kkSSkkkkkAkWWWDDDDDDWWWkAAkSSSSSSSSSk',
    '.........kkkSSSSkkkkAkWWWWWDDWWWWkkAAkSSSSSSSSSk',
    '.........kkSSSSSSkAAAkWWWWWWWWWWWkkkk.kkSSSSSSSk',
    '........kkSSSSSSSkkkkkkkkkkkkkkkkk.....kkSSSSSSk',
    '........kkSSSSSkkkkkkkkkWkkkkkkWWkk......kSSSSk.',
    '........kkSSSSSkkkWWkWWWWWWWWWWWWWkk.....kkkkk..',
    '........kkkSSSkAAAkkWWWWWWWWWWWWWWWkk.....kkk...',
    '.........kkkkSkAAAAkWWWWWWWWWWWWWWWWkk..........',
    '...........kkkkAAAAkWWWWWWWWWWWWWWWWAkk.........',
    '...........kAkAAAAAAWWWWWWWWWWWWWWWWAAAk........',
    '..........kAAAAAAAAAAWWWWWWWWWWWWWWAAAAAk.......',
    '..........kAAAAAAAAAAWWWWWWWWWWWWkAAAAAAkk......',
    '.kkkkkk...kkAAAAAAAAAkkkWWWWWWWWWAAAAAAAAk......',
    'kEkkkkkk...kkkAAAAAAAAAkkkkkkkkkkAAAAAkkk.......',
    'kDDDDDDkkkkkDAAkAAAAAAAAAAAAAAAAAAAAkkkkk.......',
    '.kDDDDDDkkkDDkkkkkAAAAAAAAAAAAAAAAkkkk..........',
    '.kkkDDDDkkDDDDDDkkkkkkkkkkkkkkkkkkkkk...........',
    '..kkDDDDDDDDDDDDkSkkkkkkkkkkkkkkkkkk............',
    '....kkDDkkDDDDDDkSSSSSSk...kkSSSSSSk............',
    '.....kDDkkkDDDDDkSSSSSSk...kkSSSSSSk............',
    '....kDDDkk.kkkkkkWWWWWWk...kkWWWWWWk............',
    '...kkDDDkk....kkkkWWWWWk...kkWWWWWkk............',
    '...kkDDkk.......kAAAAAAkkk.kAAAAAAAk............',
    '...kkDDkk.......kAAAAAAAAk.kkAAAAAAk............',
    '...kkDkk........kAAAAAAAkk..kAAAAAAk............',
    '.....kk..........kkkkkkkkk...kkkkkk.............',
  ],
    run1: [
    '..........................kkkkk.................',
    '.........................kWWWWkkkkk.............',
    '......................kkkkWWWWkkWWWkkkk.........',
    '....................kkkWWWWWWWWWWWWkkkk.........',
    '....................kkWWWWWAWWWWWWAWWWWk........',
    '..................kkkWWWWWWkkkkkkkkWWWWkkkkk....',
    '................kkAWWWWAWkkAAAAAAAAkWWWkWWWk....',
    '...............kAAkWWWWkkAAAAAAAAAAAAWWAWWWk....',
    '..............kAAAkWWWkAAAAAAAAAAAAAAAAWWWWk....',
    '..............kAAkWWWWkAAAAAAAAAAAAAAAAWWEkk....',
    '.............kAAAkWWkAAAAAAAAAAAAAAAAAAkWEk.....',
    '............kkAAAkkWAAAAAAAAAAAAAAAAAAAAkFk.....',
    '............kkAAAWWAAAAAAAAAAAAAAAAAAAAAkFk.....',
    '............kkAAAWWAAAAAAAAAAAAAAAAAAAAAAkk.....',
    '............kkAAkkWkAAAAAAAAAAAAAkkAAAAAAk......',
    '............kkAAkWkkAAAAAAAkkAAAkkkkAAAAAk.kkkk.',
    '............kkAAkWWkAAAAAAAkkkAAkSSkkAAAAkkEEEEk',
    '........kkkkkkkkkWWkAAAAAAkSkkAAkSSSkkkkAkDEEEEk',
    '........kkkkkkkkkkWkAAAAAkSSkkkkkSSSSSSkkDDDDEEk',
    '........kEDDDDDDDkkkAAAAkSSSSkkkkSSSSSSSkDDDDDkk',
    '........kDDDDDDDDDkkAAAkSSSSSSSSSSSkkkkSkkkDDkk.',
    '........kkDDDDDDkkkkAAAkkkkkkkSSSSkkkkkSkSSADk..',
    '.........kkDDAFkkkkkkAkkkkkkkkSSSSSkkWkSkSSkkk..',
    '..........kDDEEkSSSSSkkkkkkkkkSSSSSkkWkSkSkkk...',
    '...........kkEEkssssSSkSkkkkkkSSSSSkkWkSkSkk....',
    '...........kkkkkSsSSSSkSkSkkkSSSSSSSSSSSSkk.....',
    '...........kAAAkSsSSSSkSsSSSSSSSSSSSSSSSSk......',
    '...........kAAAAkSSSSSkSsSSSSSSSSkSSSSSSk.......',
    '............kAAAAkkkkkkSSSSSSSSSSSSSSSkkk.......',
    '...........kkkkAAAAAAAkkSSSSSSSSSSSSSSkkk.......',
    '...........kAAkkAAAAkkkkkkkkkkkkkkkkkkk.k.......',
    '............kAAkkkkkkkkAWWWkWWWWWkWk............',
    '.............kkkkkkkAAAAkWWkWAAWWkWkkk..........',
    '..................kAAAAAAkWkkAAkkkWkkk..........',
    '...............kkkkAAAAAAkWkkkkkkkWkkkk.........',
    '..............kkkSSkAAAAAkWkkkkkkWWWkkkkkk......',
    '.............kkSSSSkAAAAkkWWWWWWWWWWkSSSSSkk....',
    '............kkSSSSSSkkkAAkWWWDDDWWWWkSSSSSSk....',
    '............kkSSSSSSkkAAAkWWCDDDCWWWkSSSSSSk....',
    '............kkSSSSSkkkAAAkWWWDDDCWWkkSSSSSSk....',
    '............kkSSSSk.kkAAAkWWWWWWWWkkkkSSSSSk....',
    '..kk.........kSSSk.kkkkAkkWWWWWWWWk..kkSSSk.....',
    '.kkEkkk.......kkkkkkkkkkkkkkkkkkkkkk..kkkk......',
    '.kkDDkkk......kkkkAAAWkkWWWWWWWWWWWkk..kkk......',
    '.kkDDDDkk......kAAAAAWkWWWWWWWWWWWWWkk..........',
    '.kkDDDDDk......kAAAAAAWWWWWWWWWWWWWWkk..........',
    '..kkDDDDk....kkAAAAAAkWWWWWWWWWWWWWWAkkk........',
    '..kkkDDDkkkkkkAAAAAAAkWWWWWWWWWWWWWkkAAkk.......',
    '.kDDDDEkkDDDDkAAAAAAAAAkWWWWWWWWWWAAAAAkk.......',
    'kDDDDDEkDDDDDDkAAAAAAAAkWWWWWWWWWWAAAAk.........',
    'kkDDDDkkDDDDDDDkAAAAAAAkkkWWWWWWkkAAAkkkk.......',
    '.kkkkkk.kkDDDDDkkAAAAAAAAkkkkkkkkAAAkkSSk.......',
    '..kkkkk.kkkkkkkkkkkAAAAAAAAAAAAAAAAkkSSSAkkk....',
    '.........kkkkkkkkkkkAAAAAAAAAAAAAAkkSSSPWkkkk...',
    '....k.........kkSSSSkkkkkkkkkkkkkkkSSSSWAAAAAk..',
    '............kkkSSSSSSkk..kkkkkk...kkSSkWAAAAAk..',
    '...........kkkSSSSSSk..............kkkWAAAAAkk..',
    '...........kkWSSSSSkk...............kkkAAAAkk...',
    '..........kkkWWSSSkk..................kkAAkk....',
    '..........kAAAWSSkk...................kkkkkk....',
    '..........kAAAAWWk......................kkk.....',
    '..........kAAAAkk...............................',
    '..........kkAAAk................................',
    '...........kkkk.................................',
  ],
    run2: [
    '.........................kkkkkk.................',
    '.........................kWWWWkkkkk.............',
    '.....................kkkkkWWWWWWWWWkkk..........',
    '...................kkkWWWWWWWWWWWWWWWWk.........',
    '.................kkkkWWWWWWkWWWWWWAWWWk.........',
    '................kkkWWWkWWWkkkkkkkkkWWWWkkkkk....',
    '..............kkkkWWWWkWkkAAAAAAAAAkkWWkWWWk....',
    '.............kkAAkWWWWkkAAAAAAAAAAAAkkkkWWWk....',
    '.............kAAAkWWWAAAAAAAAAAAAAAAAAkWWWWk....',
    '............kAAAAWkWWAAAAAAAAAAAAAAAAAkWWWWk....',
    '...........kAAAkkWWkkAAAAAAAAAAAAAAAAAAkWWkk....',
    '...........kAAAkWWWAAAAAAAAAAAAAAAAAAAAAWWkk....',
    '..........kkAAAkWWkAAAAAAAAAAAAAAAAAAAAAAWk.....',
    '..........kkAAAkWWkAAAAAAAAAAAAAAAAAAAAAAkk.....',
    '..........kkAAAkkkkAAAAAAAAAAAAAkkkAAAAAAkk.....',
    '..........kkAAAkWkAAAAAAAAkkkAAAkSkkAAAAAkGkkkk.',
    '..........kkAAAkWkAAAAAAAAkkkAAAkSSSkAAAAkkkEEEk',
    '.......kkkkkAAkkWkAAAAAAAkkSkAAAkSSSSkkkkkEEEEEk',
    '.......kkkkkkkkkkkAAAAAAkSSSkkkkkSSSSSSSkEEEEEEk',
    '.......kDDEEEEEEkkkAAAAkSSSSSSSSSSSkkkkSkEEEEEkk',
    '.......kDDDDDEDDEEkAAAkSkkkkkSSSSSkkkkkSkkkEEkk.',
    '.......kDDDDDEEkkkkkAAkSkkkkkkSSSSSkkWkSkSkEkk..',
    '........kDDDAEkkSSSSAAkkkWkkkSSSSSSkkWkSkSSkk...',
    '.........kkDDkkSSSSSkkkkkWkkkSSSSSSkkWkSkSkk....',
    '.........kkkEkkSsSSSkkkSkWkkkSSSSSSkkSkSkkk.....',
    '.........kkkkkkSSSSSBkkskSSSSSSSSSSSSSSSSkk.....',
    '.........kAAAAkSSSSsBBkssSSSSSSSkkSSSSSSkk......',
    '..........kkAAAkSSSSBBkSSSSSSSSSSSSSSSSSk.......',
    '..........kkAAAAkkkkkBkSSSSSSSSSSSSSSkkkk.......',
    '..........kAAkAAAAAAkkkkkkkkkkkkkkkkkkkkk.......',
    '..........kAAkkAAAAkkkkWWkkWkWWWkkkkk...k.......',
    '...........kk.kkkkkkkkWWWkkWWkWWkWkkk...........',
    '.................kkkkkkWWkkkAAkkkWkAkk..........',
    '...............kkkAAAAAkWWkkAAkAkWkAAAk.........',
    '...............kAAAAAAAkWWkkkkkkkWkkAAAk........',
    '...............kAAAAAAAAWWWWWWWWWWWkAAAk........',
    '..............kkAAAAAAAAWWWWDDWWWWWkAAAkkkkk....',
    '.........kkkkkSSkAAAAAAAWWWCWDDCWWWkAAkSSSSSkk..',
    '........kkSkSSSSSkkkkkAAkWWCDDDCWWWkkkSSSSSSSkk.',
    '........kkSSSSSSSkkkkAAAkWWWDDDWWWWkkkSSSSSSSkk.',
    '........kkSSSSSSkkkkkAAAkWWWWWWWWWkkkkkSSSSSSkk.',
    '........kkSSSSSkk.kkkkkkkkkkkkkkkkkk...kSSSSSkk.',
    '.........kkSSSkk..kCkkkkkkkkkkkkWWkk....kSSSkk..',
    '..kkk....kkkkkk.kkAkWkkWWWWWWWWWWWkkk...kkkkk...',
    '..kkkkkk..kkkk.kkAAAAWWWWWWWWWWWWWWWkk..........',
    '..kkDkkAkk...kkkAAAAAWWWWWWWWWWWWWWWWkk.........',
    '..kkDDDDkk...kkAAAAAAWWWWWWWWWWWWWWWAAkk........',
    '...kDDDDDk..kAAAAAAAAAWWWWWWWWWWWWWWAAAkk.......',
    '...kkDDDDk..kAAAAAAAAAkWWWWWWWWWWWWAAAAAkk......',
    'kkkEkDDDDkkkkkAAAAAAAAkWWWWWWWWWWWkAAAAAAk......',
    'kADDDDDDDkDDkkkAAAAAAAAkkWWWWWWWWkkAAAAkk.......',
    'kADDDDDkDDDDDDkkkAAAAAAAkkkkkkkkkAAAAAkkk.......',
    '.kkDkkkkDDDDDDDDkkkAAAAAAAAAAAAAAAAAAkk.........',
    '..kkkkkkkDDDDDDDkkkkkAAAAAAAAAAAAAAkkk..........',
    '........kkkDDDkkkSSSkkkkkkkkkkkkkkkkSkk.........',
    '.........kkkkkkAWSSSSkkkkkkkkkkkkkkSSkkk........',
    '..........kkkkkAWWSSSkk.........kSSSSSWk........',
    '............kkAAAWWSkk..........kSWWWWWk........',
    '............kAAAAAWkk...........kWWWkkkkk.......',
    '............kAAAAAAk............kkAAAAAAk.......',
    '............kkAAAAk..............kAAAAAAk.......',
    '............kkAAAAk..............kAAAAAkk.......',
    '.............kkAAk...............kAAAkkk........',
    '..............kkkk................kkkk..........',
  ],
    run3: [
    '.........................kkkkkk.................',
    '........................kWWWWWkkkkk.............',
    '....................kkkkkWWWWWAWWWWkkkk.........',
    '..................kkkWWWWWWWWWAWWWWWWWkk........',
    '................kkkkWWWWWWWkWWAWWWAWWWWAkkkk....',
    '..............kkkkWWWAWWkkkkkkkkkkkWWWWAkkkkk...',
    '.............kkkkWWWWAWWkAAAAAAAAAkkkWWkWWWkk...',
    '............kkAAkkWWWAAAAAAAAAAAAAAkkkkWWDDkk...',
    '...........kkAAkWkWWWAAAAAAAAAAAAAAAAkkWWDDk....',
    '...........kkAAkWWAWAAAAAAAAAAAAAAAAAAAAWDkk....',
    '..........kkAAAkWWWkAAAAAAAAAAAAAAAAAAAAkEkk....',
    '..........kAAAkWWWAAAAAAAAAAAAAAAAAAAAAAkEkk....',
    '..........kAAAkWWWAAAAAAAAAAAAAAAAAAAAAAAkkk....',
    '..........kAAAkWWWkAAAAAAAAAAAAAAAAAAAAAAkk.....',
    '..........kAAAkkkkAAAAAAAAAkkAAAkkkkAAAAAkk.kkk.',
    '..........kAAAkWWkAAAAAAAAkkkAAAkkSkkAAAAkkkkkkk',
    '.........kkAAkkWWkAAAAAAAkkSkAAAkkSSkkAAAkkDDDDk',
    '......kkkkkkkkkWWkAAAAAAkkSSkkkkkkSSSkkkkkkDDDDk',
    '......kAAADDDDDAAkAAAAAkkSSSkkkkkSSSSSSSkDDDDDDk',
    '......kADAAAAADDDkAAAAkkSSSSSSSSSSSkkkkkkkDDDDkk',
    '......kAAAAAAAADDkAAAkkSkkkkkkSSSSkkkkkkkkkkADk.',
    '......kkAAAAEkkkkkkkAkkSkkkkkSSSSSSkkkkkkkSSAk..',
    '.......kAAADDkkSSSSkkkkkkkkkkSSSSSSkkkkkkkSkk...',
    '........kkDDDkSSSSSkAkkkkkkkkSSSSSSkkkkkkkkkk...',
    '........kkkkkkSsssSkAkkkkkkkkSSSSSSSSSSSSkk.....',
    '........kAkkkkSsSSSkAkksSSSSSSSSSSSSSSSSSkk.....',
    '.........kAAAkkSSSSkAkksSSSSSSSSSPSSSSSSkkk.....',
    '.........kkAAAkkkkkkAkkSSSSSSSSSSSSSSSSSkk......',
    '.........kAAAAAkkkkkAkkSSSSSSSSSSSSSSkkkkk......',
    '.........kAAkAAAAAAAAkkkkkkkkkkkkkkkkkkkkk......',
    '.........kkkkkAAkkkkAkkWWkkWkWWWkkWkk...........',
    '..........kk.kkkkkkkkkkWWkkWWkkWWkWkk...........',
    '................kkkAAAAkWWkkkkkkkkWkkk..........',
    '...............kkkAAAAAAkWkkkkkkkkWkAAk.........',
    '..............kkkAAAAAAAkWWkkkkkkWWkAAAk........',
    '.............kkkkAAAAAAAkWWWWWWWWWWWkkkkkkkk....',
    '..........kkkSSSkkAAAAkAkWWWWAAAWWWWkkkkkkkkk...',
    '.........kSSSSSSSkkkkkAAkWWWAWAAAWWWkkSSSSSSkk..',
    '.........kSSSSSSSSkkkAAAkWWWAAAAAWWWkSSSSSSSSk..',
    '.........kSSSSSSSkkkkAAAkWWWWAAWWWWWkSSSSSSSSk..',
    '.........kSSSSSSkkkkkAAAkWWWWWWWWWkkkkkSSSSSSk..',
    '.........kkSSSSkkkkkkkkkkkkkkkkkkkkk..kkkSSSk...',
    '..........kkkkk.kkkkkkkkWWWWWWWWWWWkk...kkkk....',
    '...........kkk.kkAAAWkkWWWWWWWWWWWWkkk..........',
    '.k.kkkk.......kAAAAAkWWWWWWWWWWWWWWWWkk.........',
    '.kkkkkkk.....kAAAAAAkWWWWWWWWWWWWWWWWkkk........',
    '.kkAAAAkk....kAAAAAAAWWWWWWWWWWWWWWWWkkk........',
    '.kkAAAAAkk..kAAAAAAAAkkWWWWWWWWWWWWWAAAAkk......',
    '..kkAAAAkkkkkkAAAAAAAAkWWWWWWWWWWWWAAAAAAkk.....',
    '.kDkkAAAkkkkkkkAAAAAAAkWWWWWWWWWWWkAAAAAAk......',
    'kAAAkkAAkkAAAkkkAAAAAAAAkWWWWWWWWWkAAAAkk.......',
    'kkAAAAkkAAAAAAAkkkkAAAAAkkkkkkkkkkAAAkk.........',
    '.kkAAAkkAAAAAAAAkkkAAAAAAAAAAAAAAAAAAk..........',
    '..kkkkkkkAAAAAkkssSkkkAAAAAAAAAAAAkkk...........',
    '........kkkkkkkkSSSSSkkkkkkkkkkkkkkkk...........',
    '........kkkkkkWssSSSSkkkkkkkkkkSSSSkk...........',
    '............kkWWWSSSkk.......kSSSSSSkk..........',
    '...........kAAAWWSSSk........kkSSSSSkk..........',
    '...........kAAAAWWkk..........kkWWWWkkk.........',
    '...........kAAAAAkkk..........kkkAAAAAk.........',
    '............kAAAAkk............kAAAAAAkk........',
    '............kkAAAk.............kAAAAAAkk........',
    '.............kkkk..............kAAAAkkk.........',
    '................................kkkkk...........',
  ],
    jump: [
    '.............................kkkkk.kk.k.........',
    '...........................kkkWWWWkkkkk.........',
    '.........................kkkkWWWWWAWWWAkkkk.....',
    '.......................kkWkWWWWWWWAWWWAWWWkk....',
    '....................kkkkWWWWWWWkWWkWWWAWWWWkkkkk',
    '..................kkkAkWWWWkWWkkkkkkkkkWWWWkkkkk',
    '..................kAAAkkWWkkkkAAAAAAAAAkkWWAAWWk',
    '.................kAAAAWAWWkAAAAAAAAAAAAAAkkWWWWk',
    '..........kkkk..kAAAAkWWkkAAAAAAAAAAAAAAAAAkWWWk',
    '.........kkkkkkkkAAAAkWWkAAAAAAAAAAAAAAAAAAkWWk.',
    '........kkSSSkkGkAAAkWAkAAAAAAAAAAAAAAAAAAAAkWk.',
    '.......kkSSSSSkGkAAAkWWAAAAAAAAAAAAAAAAAAAAAAkk.',
    '.......kkSSSSSSkAAAAkkWAAAAAAAAAAAAAAAAAAAAAAkk.',
    '.......kkSSSSSSkAAAAWWkAAAAAAAAAAAAAAkkAAAAAAk..',
    '........kkSSSSSkAAAWWWkAAAAAAAAkAAAAkkkAAAAAAkk.',
    '.........kkSSSSSkAAkWWkAAAAAAkkkkAAAkkSkkAAAAAk.',
    '.........kkSSSSSSkkkkkkAAAAAkkSSkAAAkkSSSkAAAk..',
    '..........kSSSSSSkkDDkkAAAAkSSSSkkkkkSSSSSSkkk..',
    '...........kSSSSSSkDDkkAAAkSSSSSSSSSSSSSSSSSkkk.',
    '............kSSSSSkkkkkkAAkSkkkkkSSSSSkkkkkSkkkk',
    '............kkSSSSkkSSSkkkkkkkkkkkkSSSWkkkkSkSSk',
    '............kkkSSSSkkSSSkkkkkkkkkSSSSSWkkkkSkSSk',
    '............kAkSSSSkkkSSkkSkkkkkkSSSSSWkkkkSkSSk',
    '............kAAkSSAAAAksgkSsSSkkkSSSSSSkkkSSkkk.',
    '............kkkkkkAAAAAkEkSsSSSSSSSSSSSSSSSSkk..',
    '.............kkkAAAAAAAkDkSSSSSSSSSSkkSSSSSSkk..',
    '.............kAkAAAAAAAkDkSSSSSSSSSSSSSSSSSkk...',
    '.............kAkAAAAAAAkkkkkkkkSSSSSSSSSSSkkk...',
    '..............kkAAAAAAAkWWWkWWkkkkkkkkkkkkkkk...',
    '..............kkkAAAAAAkkWWkWWkkWWkWkkkkkkk.....',
    '.................kAAAAAAkWWkkkAAkkkWkkkk........',
    '..................kAAAAAkWWkkAAkkkkWkkkk........',
    '..................kkAAAAkWWkkkkkkkkWkkAkk.......',
    '...................kAAAAkWWWWWWWWWWWWkAAkk......',
    '....................kAAAkWWWWDDDWWWWWkAAAk......',
    '....................kAAAkWWWDWDDWCWWWkAAkkk.....',
    '....................kAAAkWWWDDDDCCWWWkAkSkkk....',
    '...................kkkkkkWWWWDDDWWWWWkkkSSSkkk..',
    '..................kkkWWkkkkkWWWWWWWkkkSSSSSSSkk.',
    '.................kkAAkWWWWWkkkkkkkkkkkkSSSSSSSkk',
    'k..............kkAAAAkWWWWWWWWWWWWWkk.kkSSSSSSkk',
    'kkkkkkk.......kkAAAAAkWWWWWWWWWWWWWWkk.kkSSSSSkk',
    'kkDDDDkk..kkkkAAAAAAAkWWWWWWWWWWWWWWWkk.kkSSSkk.',
    'kkDDDDDDkkDDDkAAAAAAAkWWWWWWWWWWWWWWWWkkkkkkkk..',
    '.kkDDDDDkkDDDkkAAAAAAkWWWWWWWWWWWWWWWWkk..kkk...',
    '..kkDDDDkDDDDDDkAAAAAAAkWWWWWWWWWWWWWAAkk.......',
    '..kkDDDDDkDDDDDkkkAAAAAkWWWWWWWWWWWWAAAAAk......',
    '....kkDDkkDDDDDDkkkAAAAAkkWWWWWWWWWkAAAAAAk.....',
    '....kkDDk.kkkkkkkkkkkAAAAkkkkkkkkkkkAAAkkkk.....',
    '...kkDDDk..kkAAAWWkkkkAAAAAAAAkkkAAAAkkk........',
    '...kkDDDk...kAAAWWSSkkkkkAAAAAAAAAkkkkk.........',
    '...kkDDkk...kAAAWWSSSSSkkkkkkkkkkkkkkk..........',
    '...kkDkk....kAAAWWSSSSSk.kkkkkkkkkSSSk..........',
    '...kkk......kAAAWWWSSSk.......kkSSSSSk..........',
    '............kkkkkkkkkkk.......kkSSSSSk..........',
    '.............kkkkkkkkk........kkkWWWWk..........',
    '...............................kkWWWWk..........',
    '...............................kkWWWWk..........',
    '...............................kkWWWWk..........',
    '...............................kkkkkkkkk........',
    '...............................kkAAAAAkk........',
    '...............................kkAAAAAAk........',
    '................................kkAAAAkk........',
    '................................kkkkkkkk........',
  ],
    crouch: [
    '......................kkkkkk....................',
    '.................kkkkkkWWWWWWWWWkkkkk...........',
    '...............kkAWWWWWWWWWWAWWWWWWWAk..........',
    '...........kkkkWWWAWWkkkkkkkkkkkkWWWWkkkkkk.....',
    '..........kAAAWWWWAWkkAAAAAAAAAAkkWWWkWWWWk.....',
    '........kAAAAAWWWWAAAAAAAAAAAAAAAAAAkWWWWWk.....',
    '........kAAAAWWkWAAAAAAAAAAAAAAAAAAAkkWWWkk.....',
    '.......kAAAAAkWWkAAAAAAAAAAAAAAAAAAAAAkWkk......',
    '......kkAAAkWWkkAAAAAAAAAAAAAAAAAAAAAAAkkk......',
    '......kkAAAkkWWkAAAAAAAAAAAAAAAAAAAAAAAAk.......',
    '......kkAAkWWWkAAAAAAAAkkkAAAAkSkkAAAAAAkkkkkkk.',
    '......kkAAkWWWkAAAAAAAkkkkAAAAkSSSkAAAAAkEEEEEk.',
    '..kkEEDDDDDAkkkAAAAAkkSSSkkkkkkSSSSSSSkEEEEEEkk.',
    '..kkEDDDDDDDDDkAAAkkkSSSSSSSSSSSSkkkkSkkEEEEEkk.',
    '...kkDDDDFDkkkkkAAkkSkkkkkkSSSSSkkkWkSkkSkDAk...',
    '....kkDkEEkSSSSSAAkkkkkkkkSSSSSSkkkWkSkkGSkk....',
    '....kAkkkkkssSSsSSkkkkkkkkSSSSSSSkkSSSSkkk......',
    '....kAAkkkkSSSSSSSkksSSSSSSSSSSSSSSSSSSkk.......',
    '.....kAAAAkSSSSSSSkksSSSSSSSSkkSSSSSSSkk........',
    '......kkAAAAkkkkkAkSSSSSSSSSSSSSSSSkkAkk........',
    '......kAAAkAAAAAAAkkkkkkkkkkkkkkkkkk.kkk........',
    '.......kkkkkkkkkkAkkWWWkkWWkkWWkkkkk............',
    '...............kkkkkkWWWkAAAAkkkWkAkkk..........',
    '.............kkAAAAAAkWWkkkkkkkWWkAAAAAkk.......',
    '.............kAAAAAAAkWWWWWWWWWWWWkAAAAAkk......',
    '............kkkAAAAAAkWWWDWDDDDWWWkAAAkkSSSSSkk.',
    '...........kkSSkkkkkAkWWWDDDDDDWWWkAAkSSSSSSSSSk',
    '.........kkSSSSSSkAAAkWWWWWWWWWWWkkkk.kkSSSSSSSk',
    '........kkSSSSSSSkkkkkkkkkkkkkkkkk.....kkSSSSSSk',
    '........kkSSSSSkkkkkkkkkWkkkkkkWWkk......kSSSSk.',
    '........kkkSSSkAAAkkWWWWWWWWWWWWWWWkk.....kkk...',
    '.........kkkkSkAAAAkWWWWWWWWWWWWWWWWkk..........',
    '...........kAkAAAAAAWWWWWWWWWWWWWWWWAAAk........',
    '..........kAAAAAAAAAAWWWWWWWWWWWWWWAAAAAk.......',
    '.kkkkkk...kkAAAAAAAAAkkkWWWWWWWWWAAAAAAAAk......',
    'kEkkkkkk...kkkAAAAAAAAAkkkkkkkkkkAAAAAkkk.......',
    '.kDDDDDDkkkDDkkkkkAAAAAAAAAAAAAAAAkkkk..........',
    '.kkkDDDDkkDDDDDDkkkkkkkkkkkkkkkkkkkkk...........',
    '....kkDDkkDDDDDDkSSSSSSk...kkSSSSSSk............',
    '.....kDDkkkDDDDDkSSSSSSk...kkSSSSSSk............',
    '....kDDDkk.kkkkkkWWWWWWk...kkWWWWWWk............',
    '...kkDDkk.......kAAAAAAkkk.kAAAAAAAk............',
    '...kkDDkk.......kAAAAAAAAk.kkAAAAAAk............',
    '.....kk..........kkkkkkkkk...kkkkkk.............',
  ],
    dead: [
    '................kkkkkkk.........',
    '..............kkkWWWWWkkk.......',
    '............kkkWWkWWWWAWWkkk....',
    '..........kkkWWWWkkkkkkWWkWkk...',
    '.........kAAWWkkAAAAAAAAkWWFk...',
    '........kAAkWWAAAAAAAAAAAAWkk...',
    '........kAAWWkAAAAAAAAAAAAkk....',
    '.......kAAkWkAAAAAAAAAAAAAAk....',
    '.......kAAkkAAAAAAAAAAkAAAAkkkkk',
    '.......kAAkWkAAAAkkAAkSkAAAkEEEk',
    '.....kkkkkkWkAAAkSkkAkSSkkkkDDk.',
    '.....kDDDDDAAAAkSSSSSSSSSSkSkk..',
    '.....kDDDDkkkAAkSSSSSSSSSSkSkk..',
    '......kkEEkSSAAkSSSkSSSkkSkkk...',
    '.....kAkkkSsSsAkkkkSSSSSSSSkk...',
    '...kkAAAAASSSSAkSSSSSSSSSSkkkkk.',
    '..kAAAAAAAASSkAkSSSSSSSSkkkkSSkk',
    '.kAAAAkAAAAAkkAkkkkkkkWkAkkkkSSk',
    'kBAAkkkSkAAAkkkWWWWWWWWAASSSkkSk',
    'kBBkSSSSSAAkSSSkWWWWWWWkASSSSkkk',
    'kBBkSSSSSkkSSSSkWkAWWWWkkSSSSkk.',
    '.kkkkSkkkkkkSSSkkkkkkkk..kkkk...',
    '.....k......kkkk................',
  ],
};

const SMALL_ROWS: PoseSet = {
    idle: [
    '..........kWWkkk........',
    '.......kAWWWWWWWWWk.....',
    '.....kkWWWkkkkkkWWkkk...',
    '....kAAWWkAAAAAAkkWWW...',
    '....AAWkAAAAAAAAAAkWk...',
    '...kAAkAAAAAAAAAAAAWk...',
    '...kAkWkAAAAAAAAAAAA....',
    '...kAWWAAAAkkAASkAAAkkk.',
    '.kkkkkWAAAASkAkSSkkkEEE.',
    '.kDDDDDAAkSSSSSSkkSkEEk.',
    '.kDDFkkkAkkkkSSSkWSkkA..',
    '..AEESSSkkkkkSSSkWSkk...',
    '..AkkSSSSkSSSSSSSSSk....',
    '...kAkSSSkSSSSSSSSkk....',
    '...AAAAAAkkkkkkkkkkk....',
    '...kkkkkAkWkWkWkkk......',
    '.......AAAkWkAkkkAAk....',
    '......kAAAkWWWWWWAAAk...',
    '......kAAAkWDDDWWAAkSSk.',
    '....kkSSkkkWWDWWkAkSSSSk',
    '....kSSSkkkkkkkkk..kSSSk',
    '....kSSkkWWWWWWWWk..kkk.',
    '....kkSAAkWWWWWWWWk.....',
    '.....kkAAAWWWWWWWWAk....',
    '.....AAAAAWWWWWWkAAAk...',
    'Ekkk.kkAAAAkkkkkAAAk....',
    'kDDDkDkkkAAAAAAAAkk.....',
    '.kDDDDDDSkkkkkkkkk......',
    '..kDkDDDSSSk.kSSSk......',
    '.kDDk..kkWWk.kWWWk......',
    '.kDk....AAAAkkAAAk......',
    '..k.....kkkkk.kkk.......',
  ],
    run1: [
    '............kWWkk.......',
    '..........kWWWWWWkk.....',
    '.........kWWWkkkkWWkkk..',
    '.......kAWWkAAAAAAWAWk..',
    '.......AkWWAAAAAAAAWEk..',
    '......kAkWAAAAAAAAAAF...',
    '......kAWAAAAAAAAAAAk...',
    '......kAWkAAAkAAkkAAkkk.',
    '....kkkkWkAAASkASSkkkEEk',
    '....EDDDkkAASSkkSSSSDDDk',
    '....kDDDkkAkkkkSSkkSSAk.',
    '.....DEkSSkkkkkSSkWSSk..',
    '.....kkksSSSSkSSSSSSk...',
    '.....kAASSSSSSSSkSSS....',
    '.....kkAAAAkSSSSSSSk....',
    '......AkkkkAWkWWkk......',
    '.........AAAkkAkkkk.....',
    '.......kSkAAkkkkWWkkk...',
    '......kSSSkAkWDDWWSSSk..',
    '......kSSkkAkWDDWkSSSk..',
    '.k....kSkkkAkWWWW.kSS...',
    'kDkk...kkAWkWWWWWk.kk...',
    'kDDD...kAAAWWWWWWWk.....',
    '.kDDkkkAAAkWWWWWWkAk....',
    'DDDkDDDAAAAkWWWWWAA.....',
    'kkk.kDDkAAAAkkkkAAkS....',
    '....kkkkkkAAAAAAAkSPkk..',
    '......kSSSk.kkk..kSWAAk.',
    '.....kWSSk........kAAk..',
    '.....AASk..........kkk..',
    '.....AAk................',
    '.....kk.................',
  ],
    run2: [
    '............kWWkk.......',
    '.........kkWWWWWWWW.....',
    '........kWWWWkkkkWWkkk..',
    '......kAkWWkAAAAAAkkWk..',
    '......AAWWAAAAAAAAAWWk..',
    '.....kAkWAAAAAAAAAAAWk..',
    '.....kAkWAAAAAAAAAAAk...',
    '.....kAkkAAAAkAASkAAkkk.',
    '...kkkAkkAAAkSAASSkkkEEk',
    '...kDEEEkAAkSSSSSkkSEEEk',
    '...kDDEkkkASkkkSSkWSSEk.',
    '....kDkSSSkkWkSSSkWSSk..',
    '....kkkSSSksSSSSSSSSk...',
    '.....kAkSSBSSSSSSSSS....',
    '.....AkAAAkkkkkkkkkk....',
    '.....k.kkkkWkWkWWk......',
    '.......kkAAkWkAAWAA.....',
    '.......kAAAAWWWWWkAk....',
    '....kkkSAAAAWCDCWkASSSk.',
    '....kSSSkkAAWWDWWkkSSSk.',
    '....kSSk.kkkkkkkkk.kSSk.',
    '.k..kkk.kkkWWWWWWk..kk..',
    '.kkAk.kkAAWWWWWWWWk.....',
    '.kDDk.AAAAAWWWWWWWAk....',
    'kEDDkkkAAAAWWWWWWAAAk...',
    'ADDkDDDkAAAAkkkkAAAk....',
    '.kkkDDDDkkAAAAAAAkk.....',
    '....kkkASSkkkkkkkSkk....',
    '......kAWSk.....SWWk....',
    '......AAAk......kAAA....',
    '......kAA.......kAAk....',
    '.......kk........kk.....',
  ],
    run3: [
    '............WWWkk.......',
    '.........kWWWWWWWWWk....',
    '.......kkWAWkkkkkWWAkk..',
    '......kAkWAAAAAAAkkWDk..',
    '.....kAkWWAAAAAAAAAADk..',
    '.....AAWWAAAAAAAAAAAEk..',
    '.....AAWWAAAAAAAAAAAk...',
    '.....AAWkAAAAkAAkkAAkkkk',
    '...kkkkWkAAAkSkkkSkkkDDk',
    '...AAAADkAAkSSSSSkkkkDDk',
    '...kAAkkkkkSkkSSSkkkkSk.',
    '....kDkSSkkkkkSSSkkkkk..',
    '....AkksSkksSSSSSSSSk...',
    '....kAAkkkkSSSSSSSSSk...',
    '....kAAAAAkkkkkkkkkkk...',
    '.....kkkkkkWkWkWkk......',
    '.......kkAAAWkkkkkA.....',
    '......kkAAAAWWWWWWkkkk..',
    '....kSSSkkkAWWWAWWkSSSk.',
    '....kSSSkkAAWWAWWWSSSSk.',
    '....kSSkkkkkkkkkkk.kSS..',
    '.....kkkAAkWWWWWWkk.....',
    'kkkk..kAAAWWWWWWWWkk....',
    'kAAAk.AAAAkWWWWWWWAAk...',
    'kkAAkkkAAAAWWWWWWAAAk...',
    'kAAkAAAkkAAAkkkkkAk.....',
    '.kkkAAAkskkAAAAAAk......',
    '....kkksSSkkkkkSSk......',
    '.....kAWSS....kSSSk.....',
    '.....kAAkk.....kAAA.....',
    '......kAk......kAAAk....',
    '................kk......',
  ],
    jump: [
    '.............kkWWkk.....',
    '...........kWWWWWWWWWk..',
    '.........kAWWkWkkkkWWkkk',
    '........kAAAWAAAAAAAkWWk',
    '....kkkkAAkWAAAAAAAAAkW.',
    '...kSSSGAAWAAAAAAAAAAAk.',
    '...kSSSkAAWAAAAAAAkAAAk.',
    '....kSSSAkWAAAkkAAkkAAA.',
    '.....SSSkDkAAkSSkkSSSkk.',
    '......SSSkkkASkkSSSkkSkk',
    '......kSSkSSkkkkSSSkkSSk',
    '......AkSAAsksSkSSSkkSk.',
    '......kkAAAkkSSSSSkSSSk.',
    '......kkAAAkkkkSSSSSSk..',
    '.......kAAAkWkWkWWkkk...',
    '.........AAAWkAkkWkk....',
    '.........kAAWWWWWWkAk...',
    '..........AAWWWDCWkAk...',
    '.........kkkWWDDWWkkSkk.',
    '........kAkWWkkkkkkSSSSk',
    'kkk....kAAkWWWWWWWkkSSSk',
    'kDDDkDkAAAkWWWWWWWWkkkk.',
    '.kDDDDDkAAAkWWWWWWAk....',
    '..kDkDDDkAAAkWWWWkAAA...',
    '.kDD.kAAWkkAAAAkAAkk....',
    '.kDk..AAWSSkkkkkkkk.....',
    '.kk...AAWSS....kSSk.....',
    '......kkkkk....kWWk.....',
    '...............kWWk.....',
    '...............kkkkk....',
    '...............kAAAk....',
    '................kkkk....',
  ],
    dead: [
    '.............kkkkkk.......',
    '...........kkkWWWWkk......',
    '........kkkWWWkkkkkWkWkk..',
    '.......kAAWkkAAAAAAkWWFk..',
    '......kAAkWAAAAAAAAAAWkk..',
    '......kAAWWAAAAAAAAAAkk...',
    '......AAkWkAAAAAAAAAAAk...',
    '......AAkWkAAAkAAkSAAAkEEk',
    '....kkkkkWkAAkSkAkSkkkkDk.',
    '....kDDDDAAAkSSSSSSSSkSk..',
    '....kDDDkkkAkSSSSSSSSkSk..',
    '.....kEEkSSAkSSkSSSkSkkk..',
    '..kkAAAASSSAkSSSSSSSSkkkk.',
    '..AAAAAAASSAkSSSSSSkkkkSkk',
    '.kAAAkAAAAkAkkkkkkWAkkkkSk',
    'kBAkkkkAAAkkWWWWWWWASSSkSk',
    'kBkSSSSAAkSSkWWWWWWASSSSkk',
    '.kkkSkkkkkSSkkkkkkk.kkkk..',
    '....k.....kkk.............',
  ],
};

const ROWS: Record<MarioHeroSize, PoseSet> = { big: BIG_ROWS, small: SMALL_ROWS };

function spriteFromRows(rows: string[]): Sprite {
  const h = rows.length;
  const w = rows[0].length;
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    if (row.length !== w) throw new Error('mario hero rows must be rectangular');
    for (let x = 0; x < w; x++) {
      const index = ROLE_INDEX[row[x]];
      if (index !== undefined) px[y * w + x] = index;
    }
  }
  return { w, h, px, dx: 0, dy: 0 };
}

const SPRITES = new Map<string, Sprite>();
function spriteFor(size: MarioHeroSize, pose: MarioHeroPose): Sprite {
  const key = size + ':' + pose;
  let sprite = SPRITES.get(key);
  if (!sprite) {
    const rows = ROWS[size][pose] ?? ROWS[size].idle;
    sprite = spriteFromRows(rows);
    SPRITES.set(key, sprite);
  }
  return sprite;
}

/** 由 FSM 的 power / className 决定形态与动作姿态。
 *
 *  className 是 FullScreenMario 自己维护的 token 表（'player normal large running one'、
 *  'jumping'、'skidding'、'crouching'、'dead'…），所以跑跳节奏与移动速度天然同步。 */
export function heroPoseFor(power: number, className: string): { size: MarioHeroSize; pose: MarioHeroPose } {
  const tokens = String(className || '').split(/\s+/);
  const has = (token: string): boolean => tokens.includes(token);
  if (has('dead')) return { size: 'small', pose: 'dead' };
  let size: MarioHeroSize = power >= 2 ? 'big' : 'small';
  if (has('shrooming')) {
    // 吃蘑菇的变身闪烁：在大小两形态间交替。
    size = has('shrooming1') || has('shrooming3') ? 'small' : 'big';
  }
  let pose: MarioHeroPose = 'idle';
  if (has('jumping')) pose = 'jump';
  else if (has('crouching')) pose = size === 'big' ? 'crouch' : 'idle';
  else if (has('skidding')) pose = 'run3';
  else if (has('paddling')) pose = 'jump';
  else if (has('climbing')) pose = 'idle';
  else if (has('one')) pose = 'run1';
  else if (has('two')) pose = 'run2';
  else if (has('three')) pose = 'run3';
  else if (has('running')) pose = 'run2';
  if (pose === 'crouch' && size === 'small') pose = 'idle';
  return { size, pose };
}

/** 精灵画的时候朝右；FSM 的 flipHoriz 为真表示面朝左（moveleft 是兜底）。 */
export function heroFacesLeft(flipHoriz: unknown, moveleft: unknown): boolean {
  if (typeof flipHoriz === 'boolean') return flipHoriz;
  return !!moveleft;
}

const FRAMES = new Map<string, MarioHeroFrame>();

/** 取当前形态/动作/色板的缓存帧对象（同步、零分配，供每帧绘制调用）。 */
export function marioHeroFrame(power: number, className: string): MarioHeroFrame {
  const { size, pose } = heroPoseFor(power, className);
  const look: MarioHeroLook = power >= 3 && pose !== 'dead' ? 'fire' : 'normal';
  const key = size + ':' + pose + ':' + look;
  let frame = FRAMES.get(key);
  if (!frame) {
    frame = {
      size,
      pose,
      look,
      sprite: spriteFor(size, pose),
      palette: look === 'fire' ? FIRE_PALETTE : NORMAL_PALETTE,
    };
    FRAMES.set(key, frame);
  }
  return frame;
}
