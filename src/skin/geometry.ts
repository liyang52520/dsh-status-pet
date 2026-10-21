// The pet's body plan: two faces, and the geometry each one is drawn with.
//
// A face is a CROP of the character, not a scaling: the avatar is the head
// window the dock shows, the body is the whole character the popup shows.
// `body.size` is exactly 4 × `avatar.size`, which is what makes the avatar→body
// fallback an exact integer upscale and lets one authored gesture mean the same
// hop on both faces (offsets are authored in avatar units — see skin/face.ts).
//
// A canvas is LARGER than its face on both axes, so a frame's `dx`/`dy` has
// headroom: `baseY` above, the remainder below, `padX` on each side (the sprite
// draws at `padX + dx`).  `maxOffset === padX` is the invariant re-derived from the
// real artwork (test/skin.test.ts), so a legal offset can never clip a pixel.

export type FaceName = 'avatar' | 'body';

/** Both faces, in the order the Workshop's face switch lists them. */
export const FACE_NAMES: readonly FaceName[] = ['avatar', 'body'];

export const AVATAR_FACE: FaceName = 'avatar';
export const BODY_FACE: FaceName = 'body';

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

export const FACES: Record<FaceName, FaceSpec> = {
  avatar: { size: 32, canvasH: 40, baseY: 4, padX: 4, maxOffset: 4, canvasW: 40 },
  body: { size: 128, canvasH: 160, baseY: 16, padX: 16, maxOffset: 16, canvasW: 160 },
};

/** Integer upscale factor from the avatar face to the body face. */
export const BODY_SCALE = FACES.body.size / FACES.avatar.size; // 4

/** Display zoom of the pet in the two LIVE layers — the dock pill and the click
 *  popup: exactly half the rendered crop, i.e. 16 CSS px of avatar and 64 CSS px
 *  of body.  A pure 1:2 CSS downscale of the SAME rendered pixels (the sprite is
 *  never re-rendered smaller), so `image-rendering: pixelated` resolves every
 *  destination pixel to one source pixel. */
export const LIVE_ZOOM = 1 / 2;

/** 状态栏那只宠物的缩放。 状态栏现在也演**全身**（不再只给头像那个裁切），
 *  而 160 的全身脸按 1:8 缩正好是 **20 CSS px 的画**（128 px 的人 → 16 CSS px）——
 *  和以前头像按 1:2 缩出来的盒子**一模一样大**，所以状态栏不会因为她换了张脸而长高。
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
 *  全身脸：160 × 0.2083 = 33.33 CSS px，窗口 = 33.33 × 3/5 = 20 ✓
 *  头像脸（没有全身脸的皮肤）：40 × 0.8333 = 33.33，窗口同样是 20 ✓ */
export function residentCanvasZoom(boxZoom: number): number {
  return boxZoom / RESIDENT_CROP;
}

/** 弹窗里那块「液晶」的缩放。 拓麻歌子的屏幕本来就小，缩小之后液晶才有地方放仪表、
 *  信息页和字幕 —— 所以那里的宠物是 **32 CSS px 的画**（128 的全身脸按 1:4 缩，
 *  仍然是整数比，`pixelated` 依旧一格一像素）。 没有全身脸的皮肤退回头像脸 1:1，
 *  画出来同样 32 px，不会因为换皮就缩成一个小点。 */
export const LCD_ZOOM = 1 / 4;

export function isFaceName(value: unknown): value is FaceName {
  return value === 'avatar' || value === 'body';
}

/** The face a request falls back to: the body only exists when the artwork
 *  carries one. */
export function fallbackFace(face: FaceName): FaceName {
  return isFaceName(face) ? face : AVATAR_FACE;
}
