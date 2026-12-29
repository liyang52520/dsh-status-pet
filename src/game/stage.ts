// 弹窗舞台的统一尺寸：原版 Super Mario Bros 的 NES 画面按 2 倍放大
// （256×232 ×2 = 512×464；宽 560 才显示 LIVES 一栏）。
//
// 这一块舞台同时是宠物页 / 信息页 / 游戏页的共用画框：不再等点开 C 游戏才把
// 面板突然放大成另一扇窗，而是从打开弹窗那一刻起就是这么大。 三个页面的内容
// 都在同一块 560×464 的舞台里翻，翻页只换内容，面板尺寸一像素都不变。
//
// 纯常量，不 import 任何其它模块 —— theme.ts、game/sky.ts、platform/fullscreen-mario.ts
// 都从这里取同一个数。

export const STAGE = {
  /** 舞台宽（= 游戏窗宽，显示 LIVES 一栏）。 */
  w: 560,
  /** 舞台高（NES 256×232 ×2）。 */
  h: 464,
  /** 地平线：舞台下沿往上 3px，和地面虚线、山脚、宠物脚底同一条线。 */
  floor: 461,
} as const;

/** 弹窗里舞台的显示缩放：游戏是 560×464 逻辑像素，窗口按 1/3 显示
 *  （约 187×155 CSS px）—— 灵活的小窗口，不是一开就占掉半个屏幕的大窗。
 *  游戏画布仍然按逻辑像素 560×464 渲染，再整体缩小，占比不变。 */
export const STAGE_ZOOM = 3;

/** 舞台在弹窗里的 CSS 尺寸（逻辑尺寸 ÷ STAGE_ZOOM）。 */
export const STAGE_VIEW = {
  w: STAGE.w / STAGE_ZOOM,
  h: STAGE.h / STAGE_ZOOM,
  floor: STAGE.floor / STAGE_ZOOM,
} as const;
