// The pet's body plan: ONE face — the whole character.
//
// There used to be two faces: a 32 px `avatar` head crop and the 128 px `body`,
// with the body derived from the avatar at an exact 4× when an action did not
// carry one.  Both live layers (the dock and the popup) draw the whole character
// now, so the avatar was dead weight — in the code and in the 15 MB catalog
// itself (every one of the 424 frozen frames carried both, and the avatar was
// never read).  There is exactly one drawing per frame, and it IS the body.
//
// A canvas is LARGER than its face on both axes, so a frame's `dx`/`dy` has
// headroom: `baseY` above, the remainder below, `padX` on each side (the sprite
// draws at `padX + dx`).  `maxOffset === padX` is the invariant re-derived from the
// real artwork (test/skin.test.ts), so a legal offset can never clip a pixel.

export interface FaceSpec {
  /** The face's square size in sprite pixels. */
  size: number;
  /** Backing-store height: the face plus its vertical headroom. */
  canvasH: number;
  /** Headroom above the face. */
  baseY: number;
  /** Horizontal headroom on EACH side. */
  padX: number;
  /** Max |dx| / |dy| a frame may declare, in sprite pixels. */
  maxOffset: number;
  /** Backing-store width: the face plus its horizontal headroom. */
  canvasW: number;
}

/** The one face: the whole character, 128 px, on a 160 px backing store. */
export const FACE: FaceSpec = { size: 128, canvasH: 160, baseY: 16, padX: 16, maxOffset: 16, canvasW: 160 };

/** Display zoom of the Workshop's previews — the skin cards, the library rows'
 *  playing thumbnails and the 动作 view's preview.  A pure 1:2 CSS downscale of
 *  the SAME rendered pixels (the sprite is never re-rendered smaller), so
 *  `image-rendering: pixelated` resolves every destination pixel to one source
 *  pixel: 160 → **80 CSS px**.  The two live layers have zooms of their own
 *  (RESIDENT_ZOOM / LCD_ZOOM). */
export const LIVE_ZOOM = 1 / 2;

/** 状态栏那只宠物的缩放。 160 的全身脸按 1:8 缩正好是 **20 CSS px 的画**
 *  （128 px 的人 → 16 CSS px）。
 *
 *  1:8 是一次狠缩（每个画点只占 1/8 个 CSS px），所以这一层**不开 pixelated**：
 *  最近邻在 8:1 下会丢掉 63/64 的像素，整个人碎成噪点（见 pet-canvas 的 `smooth`）。
 *  剩下每一层（工作台的 1:1 / 1:2 / 1:4）都还是整数比 + pixelated。 */
export const RESIDENT_ZOOM = 1 / 8;

// 状态栏那扇窗只取画布的中间 3/5（= 96 px 的窗口）。
//
// 160 的画布 = 128 的画 + 两侧各 16 的位移余量（`padX`），而**冻结的 106 个动作里没有
// 一个用到 dx/dy**（424 帧全为 0）—— 那一圈在状态栏上就是纯粹的死空间。 裁到 96 之后
// 角色高 11.6 → **19.4 CSS px**（放大 1.67×），代价按真实素材量过（`test/artwork.test.ts`
// 把这几个数钉住了）：
//   · 角色本人停在 ±48 以内（含手持物），窗口正好 ±48 —— 她本人不会被切；
//   · 51/106 个动作的道具/特效被切，最狠 **16 px**（窗口的 1/6，约 3.3 CSS px）；
//   · 再狠就没有意义了：窗口小于 ±46 就开始切她自己。
export const RESIDENT_CROP = 3 / 5;

/** 状态栏**画布元素**的缩放：盒子的缩放 ÷ 窗口占比 —— 于是画布比盒子大，多出来的
 *  部分被盒子 `overflow:hidden` 裁掉，露出来的正好是中间那 3/5。
 *  160 × 0.2083 = 33.33 CSS px，窗口 = 33.33 × 3/5 = 20 ✓ */
export function residentCanvasZoom(boxZoom: number): number {
  return boxZoom / RESIDENT_CROP;
}

/** 弹窗里那块「液晶」的缩放。 拓麻歌子的屏幕本来就小，缩小之后液晶才有地方放仪表、
 *  信息页和字幕 —— 所以那里的宠物是 **32 CSS px 的画**（128 的全身脸按 1:4 缩，
 *  仍然是整数比，`pixelated` 依旧一格一像素）。 */
export const LCD_ZOOM = 1 / 4;
