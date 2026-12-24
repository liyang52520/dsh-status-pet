// The CSS, inlined into the components as a <style> element so unmounting
// removes it.  Two copies are harmless (the dock and the settings page may each
// mount one), and states accents come last so they outrank :hover at equal
// specificity.
//
// Tokens only — colours, radii and fonts are the host's design system.  State
// accents are wrapped in `color-mix(…, transparent)` so a renamed token degrades
// to an untinted pill instead of breaking the render.

import { GAME } from '../game/engine.ts';
import { SKY_ORB_MS } from '../game/sky.ts';

// ── 弹窗的几何 ──
//
// 面板要做到**约 1:1**（正方形）：拓麻歌子的屏就是一块方的机器，宽高差一截看着像
// 被压扁了。 而面板的宽高不是写死的两个数 —— 它们是「字幕框宽」和「舞台高」顺着
// 内边距、行高、键高长出来的。 所以这里把所有参与加法的数**集中一处**，CSS 由它们
// 拼出来，`popupSize()` 再拿同一组数把宽高算一遍：改一个数，宽度和高度同时知道。
//
// 它同时是唯一能"钉住"这件事的办法 —— 注释说"这里配对，改一个看一眼另一个"是守不住
// 的；`test/game.test.ts` 直接断言 `popupSize().w === popupSize().h`。
export const POPUP_METRICS = {
  /** 面板的边框（`.5px` 是宿主那套细边框的写法）。 */
  border: 0.5,
  /** 面板的内边距：上 8、左右 8、下 7。 */
  padTop: 8,
  padSide: 8,
  padBottom: 7,
  /** 面板里两行之间的缝，也是三颗键之间的缝。 */
  gap: 5,
  /** 液晶自己的内边距（上下 4、左右 5）和它两行之间的缝。 */
  screenPadY: 4,
  screenPadX: 5,
  screenGap: 3,
  /** 字幕那一行的高度 = `.status-pet-popup-title` 的 `line-height`。 */
  captionLine: 11,
  /** 一颗键：上下内边距、边框，以及它那两行字（字母 / 名字）的高度。 */
  keyPadY: 2,
  keyBorder: 0.5,
  keyLetterLine: 11,
  keyLabelLine: 13,
  /** 字幕框宽 —— 面板的**宽度**就是它撑出来的（它是面板里最宽的东西）。
   *
   *  120 不是随手挑的：舞台长到 `GAME.h` 75 之后，面板的高度算出来是 147，而正方形
   *  要求宽度也是 147 —— 反过来减掉液晶和面板的左右内边距、两条边框，字幕框就得是
   *  120。 换句话说这个数是**被高度解出来的**，不是被文案长度定的：改 `GAME.h` 之后
   *  跑一遍 `popupSize()`，它会把新的答案告诉你（`test/game.test.ts` 是那道门）。 */
  lineW: 120,
  /** 舞台高 = 那局游戏的逻辑高度（单一来源：`GAME.h`）。 */
  stageH: GAME.h,
} as const;

/** 液晶**整块屏**的高度：上下内边距 + 舞台 + 缝 + 字幕行。
 *  云影要在「太阳/月亮被云挡住的格子」里画回同一块屏底色 —— 那条渐变是按整块屏
 *  的高度铺的，所以云影的 `background-size` 也得用这个数（见天空那段）。 */
const SCREEN_H = 2 * POPUP_METRICS.screenPadY + POPUP_METRICS.stageH
  + POPUP_METRICS.screenGap + POPUP_METRICS.captionLine;

/** 弹窗的边框盒尺寸（CSS px）。 纯算术，没有 DOM —— 所以测试能直接验。
 *
 *  宽度：字幕框 + 液晶的左右内边距 + 面板的左右内边距 + 两条边框。
 *  高度：边框 + 上内边距 + 液晶（上下内边距 + 舞台 + 缝 + 字幕行）+ 缝 + 三颗键
 *        + 下内边距。
 *
 *  窄屏上字幕框会缩到 `50vw`（`POPUP_LINE_W` 的 `min()`），那时面板不再是正方形 ——
 *  这是有意的：宁可窄，也不要让一块面板顶满手机宽度。 */
export function popupSize(): { w: number; h: number } {
  const m = POPUP_METRICS;
  const w = m.lineW + 2 * m.screenPadX + 2 * m.padSide + 2 * m.border;
  const keyH = 2 * m.keyPadY + 2 * m.keyBorder + m.keyLetterLine + m.keyLabelLine;
  const h = 2 * m.border + m.padTop + SCREEN_H + m.gap + keyH + m.padBottom;
  return { w, h };
}

/** 弹窗字幕的框宽 —— 和 `.status-pet-popup-title` 的 CSS **同一个值**，所以这里
 *  导出它：popup 的滚动 hook 要拿它当"几何记号"（框宽变了才重量），两边写两遍
 *  就会悄悄错开。 悬浮层不跟 dock 的窄/中/宽走，也不跟台词内容走（内容一变宽，
 *  锚在宠物上的面板就跟着一胀一缩）。 它同时**决定面板有多宽**：预览是 80px 的
 *  身体，字幕框是面板里最宽的东西，所以框收窄 = 面板收窄，两侧的空白也跟着收。 */
export const POPUP_LINE_W = `min(${POPUP_METRICS.lineW}px,50vw)`;

const M = POPUP_METRICS;

/** 液晶屏的底色（扫描线 + 纵向绿渐变）—— 屏和「云影」共用这一串，不许各写一份。 */
const SCREEN_BG = 'var(--status-pet-scan),linear-gradient(#adc06d,#93a758)';

/** 爱心：7×6 的像素心（两瓣 + 尖底）。 旧的 box-shadow 画出来是个十字，不是心。 */
const HEART_IMG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 7 6' shape-rendering='crispEdges'%3E%3Cpath fill='%23c8436f' d='M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z'/%3E%3C/svg%3E")`;

export const THEME = [
  '.status-pet-pill{box-sizing:border-box;border-radius:999px;border:none;background:transparent;color:var(--dsw-alias-label-tertiary);display:inline-flex;align-items:center;justify-content:center;padding:1px 7px;cursor:pointer;line-height:0;flex:none;transition:background .15s ease;}',
  '.status-pet-pill:hover{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-pill:active{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-pill:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;}',
  '.status-pet-anchor{display:inline-flex;line-height:0;}',
  // 状态栏那扇窗：宠物画布比它大（RESIDENT_CROP = 3/5），居中之后多出来的部分被
  // `overflow:hidden` 裁掉 —— 露出来的正好是中间那 3/5。 纯遮罩，不参与重采样，
  // 所以裁切边落在半像素上也无所谓。 尺寸由 pill.ts 内联写死（20px），因为这个盒子
  // 没有任何内容能撑开它（画布是绝对定位的）。
  // `contain:strict` 是安全的，而且正是这个盒子的形状允许的：它**有**自己的显式尺寸
  // （size containment 的前提，画布是绝对定位的、撑不开它），绝对定位那层本来就在
  // 自己的定位祖先里（layout containment 不改变结果），`overflow:hidden` 也本来就在
  // 裁（paint containment 只是把"这里外互不相干"声明给浏览器）。 于是这场 20px 的小窗
  // 不再参与任何祖先的布局/绘制失效传播 —— 弹窗闪烁、动画、台词每一拍都不必让它重算。
  '.status-pet-resident{position:relative;display:block;flex:none;overflow:hidden;contain:strict;}',
  '.status-pet-resident>canvas{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);}',
  // 状态栏**没有台词框了**（`.status-pet-line` / `.left` / `.right` 随设置一起删掉）：
  // dock 现在只演动画，台词只在弹窗的字幕行里读。
  //
  // 下面这个 run 是**那条字幕的本体**（`.status-pet-popup-title` 是它的固定宽度框）：
  // 先按内容宽度排（`max-content`），装不下就省略号裁掉 —— 这是"不滚"时的样子，也是
  // 还没量过时的样子。 滚动时解掉裁剪与钳制，交给外面那个固定宽度的框去裁（否则位移
  // 出去的部分会被自己裁掉，右边反而留白）。 框宽是 `--status-pet-line-w`，由
  // `.status-pet-popup-title` 自己写（POPUP_LINE_W），不再是用户设置。
  '.status-pet-line-run{display:block;width:max-content;max-width:100%;overflow:hidden;text-overflow:ellipsis;}',
  // 一句**只滚一趟**：放完停在末尾（`forwards`），而末尾是贴着右缘的（位移 = 溢出量）
  // ——右边不会剩下一条空白。 循环播放等于把同一句话一遍遍重放
  // ——台词还没换它就一直重头来，看的人烦。 换台词时 `key={line}` 重挂 run，自然又
  // 从左边开始；宽度改动也不会让它再动一次。
  '.status-pet-line-run.scrolling{max-width:none;overflow:visible;animation-name:statusPetScroll;animation-duration:4000ms;animation-timing-function:linear;animation-iteration-count:1;animation-fill-mode:forwards;}',
  // 12% / 88% 与 line-scroll.ts 的 `SCROLL.holdPct` 配对：两端各停一拍，中间匀速走完。
  //
  // 终点是**布局表达式**，不是 JS 量的数字：`--status-pet-line-w` 是框宽（继承下来），
  // `100%` 是 run 自己的宽度 = 内容宽度，所以 `min(0px, 框宽 - 内容宽)` 正好是"内容
  // 右缘贴住框右缘"——内容够宽时取 0（不动），溢出时取负的溢出量。 浏览器按真实排版
  // 算，量错、换字体、动画途中重排都不可能让它多滚或少滚，更不会在动画结束后把文字
  // 再推一下（旧写法把位移放进 CSS 变量，一改就等于改动画目标值）。
  '@keyframes statusPetScroll{0%,12%{transform:translateX(0)}88%,100%{transform:translateX(min(0px,calc(var(--status-pet-line-w) - 100%)))}}',
  // Visually hidden, still announced: the popup's live region.
  '.status-pet-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;}',
  // 弹窗 = 她的小机器（拓麻歌子）：一块液晶屏 + 三颗键。 面板宽度仍然由**字幕框**
  // 决定 —— 屏宽 = 字幕框 + 屏的内边距，所以面板和以前一样窄，变小的只有屏里的
  // 宠物（LCD_ZOOM，32 CSS px 的画）；腾出来的地方放信息页、游戏页和按键。
  // 面板锚在宠物上，一胀一缩就得重新量位置，所以屏里所有覆盖层都画在**固定高度**
  // 的舞台里，翻页不会让液晶长高。
  // 面板是这台小机器的外壳：宿主令牌（亮/暗都对）打底，再压一层液晶绿的微光 —— 壳和
  // 屏是同一件东西，不是一块灰底上贴了一块绿。 只染 16%，两种主题都不会被它压倒。
  '.status-pet-popup{position:fixed;z-index:70;box-sizing:border-box;cursor:pointer;user-select:none;background-color:var(--dsw-specific-menu);background-image:linear-gradient(180deg,color-mix(in srgb,#adc06d 16%,transparent),transparent 46%);backdrop-filter:var(--dsw-menu-backdrop-filter);border:' + M.border + 'px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);box-shadow:var(--dsw-elevation-panel);padding:' + M.padTop + 'px ' + M.padSide + 'px ' + M.padBottom + 'px;display:flex;flex-direction:column;align-items:center;gap:' + M.gap + 'px;}',
  '.status-pet-tama{display:flex;flex-direction:column;gap:' + M.gap + 'px;align-items:center;min-width:0;}',
  // 液晶：绿底 + 内阴影（一块玻璃）。 颜色写死是有意的 —— 它是一块**屏**，不是宿主的
  // 设计令牌；深色主题里这块绿反而成了辨识度。
  '.status-pet-tama-screen{box-sizing:border-box;display:flex;flex-direction:column;gap:' + M.screenGap + 'px;padding:' + M.screenPadY + 'px ' + M.screenPadX + 'px;border-radius:7px;background-image:' + SCREEN_BG + ';box-shadow:inset 0 0 0 1px rgba(47,58,24,.45),inset 0 3px 6px rgba(47,58,24,.25),0 1px 0 rgba(255,255,255,.35);--status-pet-scan:repeating-linear-gradient(0deg,rgba(255,255,255,.055) 0 1px,transparent 1px 2px);}',
  // 舞台：固定高度，宠物站在底下的地面上。 信息页/游戏页/爱心都是它的绝对定位覆盖层。
  // 高度是 `GAME.h` —— 那局游戏的逻辑高度**就是**这块舞台的 CSS 高度（画布一个逻辑
  // 像素落一个 CSS px），所以两边共用一个数：舞台长高 = 场地长高，游戏画布不会露馅。
  // 它同时是面板高度里最大的一块（见 POPUP_LINE_W 那段：宽高两个数配对成正方形）。
  '.status-pet-tama-stage{position:relative;display:flex;align-items:flex-end;justify-content:center;height:' + GAME.h + 'px;overflow:hidden;isolation:isolate;}',
  // 地面：2px 的点线，像真机屏幕里那条基线。 canvas 抬 3px 站在它上面。
  '.status-pet-tama-stage::after{content:"";position:absolute;left:8%;right:8%;bottom:2px;z-index:3;height:2px;background-image:linear-gradient(to right,rgba(60,74,28,.5) 0 2px,transparent 2px 4px);background-size:4px 100%;background-repeat:repeat-x;}',
  // 宠物站在地面上：全身脸的底边本来就有 16px 的余量（1:4 之后是 4px），地面又在
  // bottom:2px，所以往上提 3px 正好让脚踩在线上 —— 提掉的是**空的余量**，不是像素；
  // 舞台已经 `overflow:hidden`，多出来的那 1px 也不会露到字幕行上。
  '.status-pet-tama-petwrap{position:relative;z-index:1;display:flex;align-items:flex-end;justify-content:center;}',
  // 走路那一层：宠物真正的**位置**在它身上 —— `transform` 由 platform/roam.ts 每帧
  // 独占（画布自己的 width/height 归 surface，互不打架）。 `will-change:transform`
  // 让它待在合成层里：位移只挪一层已经画好的像素，主线程不用重绘。
  // 居中仍然是 petwrap 的 `justify-content:center` 做的，位移是对**居中位置**的偏移
  // —— 驱动会减掉 span/2，所以 0 px 就是正中。
  '.status-pet-tama-roam{display:flex;align-items:flex-end;justify-content:center;will-change:transform;}',
  // 选择器写 ` canvas`（不是 `>canvas`）：中间多了走路那一层，画布已经是曾孙了。
  '.status-pet-tama-petwrap canvas{position:relative;margin-bottom:-3px;}',
  // 信息页开着时那条地面线也收起来：宠物已经藏了，一线虚线横在字后面只是噪点。
  '.status-pet-tama-stage.info::after{display:none;}',
  // 信息页翻开时把宠物藏起来（仍然占位，舞台高度不变）。
  '.status-pet-tama-petwrap.hidden{visibility:hidden;}',
  // ── 天空 ──
  //
  // 舞台里**一直**有一层布景：太阳/月亮、两道山脊、云（`view/dock/sky.ts`）。 素材是
  // `game/art.ts` 的像素行，和游戏画布上那批云是同一批字。 位移只碰 `transform`、
  // 呼吸只碰 `opacity` —— 两样都在合成器上，主线程每一帧都是零。 弹出即挂载、关闭即
  // 卸载（整个弹窗都没了），所以它不会在后台占着什么。
  //
  // 扫描线压在布景之上（`::after`）：屏的质感不能因为底下多画了几朵云就没了。
  // 相位不靠后台计时：关掉弹窗整层就卸载了，锚点见 view/dock/sky-clock.ts。
  '.status-pet-tama-sky{position:absolute;inset:0;z-index:0;overflow:hidden;pointer-events:none;transition:opacity 200ms ease;}',
  '.status-pet-tama-sky::after{content:"";position:absolute;inset:0;background-image:var(--status-pet-scan);}',
  // 信息页：字要读得清，天退到很淡的一层（还留着一点纵深，不是一块死绿）。
  // **只在信息页** —— 游戏页也带着 `.info`（`away` 那个 class 一视同仁），但游戏页的
  // 天必须和宠物页一模一样：同一层、同一份动画，翻页不重置任何东西。 所以这里
  // `:not(.game)` 把游戏页摘出去，游戏页什么规则都不加。
  '.status-pet-tama-stage.info:not(.game) .status-pet-tama-sky{opacity:.14;}',
  '.status-pet-sky-orb{position:absolute;background-repeat:no-repeat;background-size:100% 100%;image-rendering:pixelated;animation:statusPetSkyGlow ' + SKY_ORB_MS + 'ms ease-in-out infinite;}',
  '@keyframes statusPetSkyGlow{0%,100%{opacity:.6}50%{opacity:1}}',
  // 山脊：整块图横着铺满（`width = 舞台宽 + 一块的宽`），平移动一**整块**就无缝。
  // 宠物页/信息页都停在原地（天空是静止的构图，云自己飘）；游戏页整层隐藏。
  '.status-pet-sky-hill{position:absolute;left:0;background-repeat:repeat-x;background-position:0 100%;image-rendering:pixelated;animation:statusPetSkyDrift linear infinite;animation-play-state:paused;}',
  '@keyframes statusPetSkyDrift{from{transform:translateX(0)}to{transform:translateX(calc(-1 * var(--status-pet-sky-tile,0px)))}}',
  // 云：从右边进、左边出，起点终点的 px 写在 `--status-pet-sky-from/to` 里（见 view）。
  '.status-pet-sky-cloud{position:absolute;background-repeat:no-repeat;background-size:100% 100%;image-rendering:pixelated;animation:statusPetSkyFly linear infinite;}',
  // 云影：一块和整块液晶**同底色、同 y 坐标**的「天空补丁」，外面套一层云的实心
  // 剪影当 mask（`silhouetteUrl`，由 view 内联）。 它盖在太阳/月亮上，等于让那一格
  // 又露出干净的天空，云自己的半透明墨再画上去 —— 看起来就是云真的挡住了它。
  // 不用 mix-blend-mode：CSS 的 mix-blend-mode 根本没有 destination-out 这个值；
  // 也不能拿那张 0.431 alpha 的墨当 mask，它只挡得住四成。 渐变按整块屏的
  // SCREEN_H 铺，再用 `background-position` 对齐云所在的 y（view 里算）。
  '.status-pet-sky-cloud-veil{position:absolute;background-repeat:no-repeat;background-image:' + SCREEN_BG + ';background-size:100% ' + SCREEN_H + 'px;image-rendering:pixelated;mask-repeat:no-repeat;mask-size:100% 100%;-webkit-mask-repeat:no-repeat;-webkit-mask-size:100% 100%;animation:statusPetSkyFly linear infinite;}',
  '@keyframes statusPetSkyFly{from{transform:translateX(var(--status-pet-sky-from,0px))}to{transform:translateX(var(--status-pet-sky-to,0px))}}',
  // 游戏页：整块舞台交给一块 canvas（逻辑尺寸 = 舞台的 CSS 尺寸，backing store 是它的
  // 4 倍整数倍）。 画布自己铺满原版 super_mario 的底色 RGB(147,144,254)，把液晶的
  // 绿底/扫描线盖在下面 —— 游戏就是原版那个画面，不是重新上色的 LCD 版。
  //
  // `image-rendering:pixelated` 和 surface.ts 里那条规矩一样：像素画只能整数倍放大。
  // 画布的宽高由 platform/game.ts 按量出来的舞台宽度写（它独占这两个属性 + style）。
  '.status-pet-tama-game{position:absolute;inset:0;z-index:2;display:flex;align-items:flex-end;justify-content:center;cursor:pointer;touch-action:none;}',
  '.status-pet-tama-game-canvas{display:block;image-rendering:pixelated;pointer-events:none;}',
  // 游戏页：新游戏自带整张关卡的云/山/灌木，把宠物页那层天空收起来；
  // 舞台底下的虚线地面也收起来（游戏画自己的地面砖）。
  '.status-pet-tama-stage.game .status-pet-tama-sky{display:none;}',
  '.status-pet-tama-stage.game::after{display:none;}',
  // C 页塞不下 512×464 的原版画面：打开游戏时把面板居中放大成 560×464 的大窗
  // （宽 560 才显示 LIVES 一栏），人物与场景保持 NES 原版比例。 字幕与大窗同屏时
  // 只会挡住游戏，所以游戏页收起字幕行；三颗键仍在下面。
  '.status-pet-popup.game-open{left:50% !important;top:50% !important;transform:translate(-50%,-50%);cursor:default;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;}',
  '.status-pet-popup.game-open .status-pet-tama{width:560px;max-width:100%;}',
  '.status-pet-popup.game-open .status-pet-tama-screen{padding:0;gap:0;background-image:none;background:#000;box-shadow:inset 0 0 0 1px rgba(47,58,24,.55),0 2px 10px rgba(0,0,0,.45);overflow:hidden;}',
  '.status-pet-popup.game-open .status-pet-popup-title{display:none;}',
  '.status-pet-popup.game-open .status-pet-tama-stage{width:560px;height:464px;max-width:100%;align-items:stretch;background:#000;}',
  '.status-pet-popup.game-open .status-pet-tama-game{position:relative;inset:auto;width:560px;height:464px;max-width:100%;display:block;cursor:default;}',
  '.status-pet-tama-fsm{width:560px;height:464px;max-width:100%;overflow:hidden;background:#000;}',
  '.status-pet-tama-fsm canvas{display:block;width:560px;height:464px;max-width:100%;image-rendering:pixelated;}',
  '.status-pet-tama-fsm-msg{position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);color:#fff;font-size:12px;pointer-events:none;}',
  // 触屏方向键：只有粗指针设备（手机/平板）显示，桌面用键盘。
  '.status-pet-tama-game-pad{display:none;}',
  '@media (hover:none),(pointer:coarse){',
  '.status-pet-tama-game-pad{position:absolute;inset:0;z-index:4;display:block;pointer-events:none;}',
  '.status-pet-tama-game-pad-btn{position:absolute;bottom:4px;width:22px;height:20px;padding:0;border:1px solid rgba(47,58,24,.5);border-radius:5px;background:rgba(173,192,109,.8);color:#2f3a18;font-family:inherit;font-size:10px;line-height:18px;text-align:center;pointer-events:auto;touch-action:none;user-select:none;}',
  '.status-pet-tama-game-pad-btn.left{left:4px;}',
  '.status-pet-tama-game-pad-btn.right{left:28px;}',
  '.status-pet-tama-game-pad-btn.jump{right:4px;}',
  '}',
  // 信息页：**盖住宠物那一片**（B 是"翻页"，不是并排显示），而它自己**没有底色** ——
  // 宠物已经被藏起来，字就直接落在液晶本身的那层渐变和扫描线上。 早先这里铺了一层
  // 自己的渐变，于是屏幕中间出现一块更亮的矩形：渐变是按各自盒子算的，覆盖层总要从
  // 自己的顶边重新开始。
  '.status-pet-tama-info{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;justify-content:center;gap:2px;padding:0 1px;}',
  '.status-pet-tama-truth{font-size:10px;line-height:12px;font-weight:600;color:#2f3a18;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}',
  '.status-pet-tama-playing{font-size:9px;line-height:11px;color:#3c4a1c;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
  // 爱心：摸她时从宠物身上浮起三颗。 900ms 与 REACTIONS.petted 的时长配对。
  '.status-pet-tama-hearts{position:absolute;inset:0;z-index:2;pointer-events:none;}',
  '.status-pet-tama-hearts i{position:absolute;bottom:10px;width:7px;height:6px;background:' + HEART_IMG + ' center/100% 100% no-repeat;animation:statusPetHeart 900ms ease-out both;}',
  '.status-pet-tama-hearts i:nth-child(1){left:calc(50% - 19px);}',
  '.status-pet-tama-hearts i:nth-child(2){left:calc(50% - 4px);animation-delay:120ms;}',
  '.status-pet-tama-hearts i:nth-child(3){left:calc(50% + 14px);animation-delay:240ms;}',
  '@keyframes statusPetHeart{0%{transform:translateY(2px) scale(.7);opacity:0}30%{opacity:1}100%{transform:translateY(-20px) scale(1);opacity:0}}',
  // 三颗键：A 抚摸 / B 状态 / C 游戏。 它们撑满液晶的宽度（`align-self:stretch` 跟着
  // 屏宽走），所以按键永远和屏一样宽，不用第二组数字。
  '.status-pet-tama-keys{display:flex;gap:5px;align-self:stretch;}',
  '.status-pet-tama-key{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:' + M.keyPadY + 'px 0;border:' + M.keyBorder + 'px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;cursor:pointer;line-height:1;}',
  '.status-pet-tama-key:hover{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-tama-key:active{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-tama-key:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;}',
  '.status-pet-tama-key.active{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent);}',
  '.status-pet-tama-key-letter{font-size:9px;line-height:' + M.keyLetterLine + 'px;letter-spacing:.4px;color:var(--dsw-alias-label-tertiary);}',
  '.status-pet-tama-key-label{font-size:10px;line-height:' + M.keyLabelLine + 'px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
  // 弹窗字幕：和 dock 一样是固定宽度 —— 台词在弹窗里也每 7~9 秒换一次，宽度跟着
  // 内容走的话，锚在宠物上的面板会跟着一胀一缩。 悬浮层不跟 dock 的窄/中/宽走，它
  // 就是**液晶屏的宽度**（屏只比它多一圈内边距）：它是屏上最宽的东西，于是面板的
  // 宽度仍然由 `POPUP_LINE_W` 一个数决定，和以前一模一样。 短句居中
  // （`margin:0 auto`），长句解掉钳制后从左滚。
  //
  // 字号刻意留在 9px/11px：这是**设备屏上的一行小字**，和状态页的「在演：…」同一档，
  // 别按 dock 的 12px/16px 去"对齐"它 —— 那一行是状态栏里的正文，比它大一号就会显得
  // 屏上只有它在喊。 仪表行撤掉之后它就是屏上唯一的正文，字号仍然跟着面板宽度走：
  // 框宽不变，面板宽度就不变。
  // 墨色是液晶的墨，不是宿主的次要文字色：这块绿底上后者几乎没有对比度。
  '.status-pet-popup-title{--status-pet-line-w:' + POPUP_LINE_W + ';box-sizing:border-box;width:var(--status-pet-line-w);overflow:hidden;font-size:9px;line-height:' + M.captionLine + 'px;white-space:nowrap;color:#2f3a18;}',
  '.status-pet-popup-title .status-pet-line-run{margin:0 auto;}',
  // 「等你批准」的呼吸：动画只碰 `opacity`，一行合成就够 —— 它挂在 `::after` 上，
  // 所以主线程每帧什么都不用做。 以前直接动 `background`，而背景色**不在合成器**
  // 的名单里：于是只要有东西在等你，整条 dock 就每帧重算样式 + 重绘一次，一直不停。
  '@keyframes statusPetPulse{0%,100%{opacity:0}50%{opacity:1}}',
  // `isolation:isolate` 让伪元素能待在 `z-index:-1`：涂层落在按钮自己的背景之上、
  // 内容（头像和台词）之下 —— 和以前"把背景色染上"是同一个观感，一行没差。
  '.status-pet-pill{position:relative;isolation:isolate;}',
  '.status-pet-pill.attention::before{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;pointer-events:none;background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 24%, transparent);animation:statusPetPulse 1.6s ease-in-out infinite;}',
  '.status-pet-pill.error{background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, transparent);}',
  '@media (prefers-reduced-motion: reduce){.status-pet-pill.attention::before{animation:none;opacity:1;}.status-pet-line-run.scrolling{animation:none;max-width:100%;overflow:hidden;}.status-pet-tama-hearts i{animation:none;}.status-pet-tama-sky *{animation:none!important;}}',
  '.status-pet-section{flex-direction:column;width:100%;display:flex;}',
  '.status-pet-preview-button{border:none;background:transparent;cursor:pointer;line-height:0;border-radius:var(--dsw-radius-md);padding:8px;font-family:inherit;}',
  '.status-pet-preview-button:hover{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-preview-button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;}',
  '.status-pet-gallery-title{font-size:14px;line-height:20px;padding:16px 0 8px;}',

  '.status-pet-axis{display:flex;gap:4px;align-items:center;padding:12px 0 8px;border-bottom:.5px solid var(--dsw-alias-border-l2);}',
  '.status-pet-axis .status-pet-mini-button{font-size:13px;line-height:20px;padding:3px 14px;}',
  '.status-pet-workshop{display:flex;flex-direction:column;gap:2px;min-width:0;}',
  // 状态两栏：左栏是 24 行状态（比右栏高得多），右栏是动作库。 两边**同一个旋钮**
  // ——`--status-pet-scroll-h`：右栏的库拿它限高，左栏的外框拿它兜底，窄容器里
  // 它一起收窄，不需要第二套数字。 左栏的滚动窗口比右栏的库高（右栏顶上还有头像
  // 和搜索行），但两边**底边齐平**，左栏不会在下面空出一条。
  // 左栏分成「外框 + 滚动区」两层：外框 `align-self:stretch` 撑满整行（那道竖直分隔线
  // 因此和右栏一样长），滚动区**占满外框**、自己滚，行数再多也不把整页拉长。
  // 滚动区是绝对定位的 `inset:0`：一是它因此不参与外框的固有高度（行高由右栏决定，
  // 而不是让 24 行的内容把整页顶长），二是它上边贴外框顶、下边贴外框底 —— 右栏的
  // 库底下到哪儿，左栏的滚动窗口就下到哪儿，两栏底边齐平，下面不会剩一条空白带。
  // 外框自己带 `min-height:var(--status-pet-scroll-h)`：右栏被搜索过滤短了的时候，
  // 左栏也不会矮于那个旋钮。
  '.status-pet-columns{--status-pet-scroll-h:min(44vh,360px);display:grid;grid-template-columns:176px minmax(0,1fr);gap:0;align-items:start;min-width:0;margin:14px 0;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:14px;}',
  '.status-pet-state-list{position:relative;align-self:stretch;display:flex;flex-direction:column;gap:1px;min-width:0;min-height:var(--status-pet-scroll-h);padding-right:14px;border-right:.5px solid var(--dsw-alias-border-l2);}',
  '.status-pet-state-scroll{position:absolute;inset:0 14px 0 0;display:flex;flex-direction:column;gap:1px;min-width:0;overflow:auto;overscroll-behavior:contain;}',
  '.status-pet-list-caption{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);padding:10px 8px 3px;}',
  '.status-pet-list-caption:first-child{padding-top:2px;}',
  '.status-pet-state-row{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;min-width:0;padding:5px 8px;border:none;border-radius:6px;background:transparent;color:inherit;font-family:inherit;text-align:left;cursor:pointer;}',
  '.status-pet-state-row:hover{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-state-row.active{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent);}',
  '.status-pet-state-name{font-size:13px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
  '.status-pet-state-row.active .status-pet-state-name{color:inherit;font-weight:600;}',
  '.status-pet-state-meta{margin-left:auto;flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}',
  '.status-pet-edit{display:flex;flex-direction:column;gap:12px;min-width:0;padding-left:14px;}',
  '.status-pet-confirm{position:fixed;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;padding:16px;background:color-mix(in srgb, #000 42%, transparent);}',
  '.status-pet-confirm-card{display:flex;flex-direction:column;gap:10px;max-width:320px;width:100%;padding:14px 16px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-specific-menu);box-shadow:var(--dsw-elevation-panel);}',
  '.status-pet-confirm-title{font-size:14px;line-height:20px;font-weight:600;}',
  '@container (max-width:479px){.status-pet-columns{grid-template-columns:minmax(0,1fr);gap:12px;--status-pet-scroll-h:min(38vh,300px);}',
  // 堆叠之后外框回到文档流：高度就是滚动区的高度，所以取消 stretch、取消那个
  // min-height，滚动区也回到普通流并重新用旋钮限高 —— 24 行照样不把页面顶长。
  '.status-pet-state-list{align-self:auto;min-height:0;padding-right:0;padding-bottom:12px;border-right:none;border-bottom:.5px solid var(--dsw-alias-border-l2);}',
  '.status-pet-state-scroll{position:static;max-height:var(--status-pet-scroll-h);}',
  '.status-pet-edit{padding-left:0;}}',
  '.status-pet-workshop{container-type:inline-size;}',
  '.status-pet-skins{display:flex;gap:8px;flex-wrap:wrap;padding:4px 0 8px;}',
  '.status-pet-skin-card{position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:transparent;cursor:pointer;font-family:inherit;color:inherit;}',
  '.status-pet-skin-card:hover{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-skin-card.active{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent);}',
  '.status-pet-skin-name{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
  '.status-pet-mini-button{font-size:12px;line-height:18px;padding:2px 10px;white-space:nowrap;flex:none;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l2);background:transparent;cursor:pointer;font-family:inherit;color:inherit;}',
  '.status-pet-mini-button:hover{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-mini-button:disabled,.status-pet-mini-button[aria-disabled=true]{opacity:.45;cursor:not-allowed;}',
  '.status-pet-mini-button:disabled:hover,.status-pet-mini-button[aria-disabled=true]:hover{background:transparent;}',
  '.status-pet-mini-button.active{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent);}',
  '.status-pet-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);}',
  '.status-pet-field{display:flex;align-items:flex-start;gap:10px;min-width:0;}',
  '.status-pet-field-label{flex:0 0 40px;font-size:12px;line-height:18px;padding-top:3px;color:var(--dsw-alias-label-tertiary);}',
  '.status-pet-field-body{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
  '.status-pet-library{flex:1 1 100%;display:flex;flex-direction:column;gap:1px;min-width:0;max-height:var(--status-pet-scroll-h,min(44vh,360px));overflow:auto;overscroll-behavior:contain;}',
  // `contain:layout paint`：行里是一块**每帧都在画**的缩略图（ActionThumb），107 行同时
  // 挂在滚动区里。 它只声明"这一行的内部排版与绘制和外面无关"，**不改尺寸**：行高仍由
  // 内容（80px 画布 + 5px 内边距）撑出来，`layout`（不是 `size`）不参与固有尺寸计算，
  // 行内也没有绝对定位的后代。 收益是缩放/换皮/滚动的失效传播被切在这一行之内。
  '.status-pet-library-row{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;min-width:0;cursor:pointer;contain:layout paint;}',
  '.status-pet-library-check{flex:none;margin:0;cursor:pointer;}',
  '.status-pet-library-row canvas{flex:none;border-radius:3px;}',
  '.status-pet-library-name{font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}',
  '.status-pet-library-row.assigned .status-pet-library-name{color:inherit;font-weight:600;}',
  '.status-pet-library-row:hover{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-library-meta{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);margin-left:auto;flex:none;}',
  '.status-pet-import-search{box-sizing:border-box;width:100%;font-family:inherit;font-size:12px;line-height:16px;border:.5px solid var(--dsw-alias-border-l2);border-radius:6px;padding:4px 8px;background:transparent;color:inherit;}',
  '.status-pet-search-row{flex:1 1 100%;display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0;}',
  '.status-pet-search-row .status-pet-import-search{flex:1 1 100px;width:auto;min-width:0;}',
  '.status-pet-search-row .status-pet-bulk-ops{margin-left:auto;flex:none;}',
  '.status-pet-bulk-ops{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}',
  '.status-pet-full{color:var(--dsw-alias-state-warn-primary);}',
  '.status-pet-library-group{padding:4px 4px 0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}',
  // 同上：选择器里一行一缩略图，同样只隔离、不改尺寸。
  '.status-pet-row{display:flex;align-items:center;gap:8px;min-width:0;padding:4px 6px;border:.5px solid transparent;border-radius:6px;background:transparent;color:inherit;font-family:inherit;text-align:left;cursor:pointer;width:100%;box-sizing:border-box;contain:layout paint;}',
  '.status-pet-row:hover{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-row.active{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent);}',
  '.status-pet-row.hi{background:var(--dsw-alias-interactive-bg-hover);}',
  '.status-pet-row canvas{flex:none;border-radius:3px;}',
  '.status-pet-row-text{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1 1 auto;}',
  '.status-pet-row-name{font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
  '.status-pet-row.active .status-pet-row-name{color:inherit;font-weight:600;}',
  '.status-pet-row-meta{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
  '.status-pet-combo{position:relative;flex:1 1 220px;min-width:0;}',
  '.status-pet-combo-input{box-sizing:border-box;width:100%;font-family:inherit;font-size:13px;line-height:18px;border:.5px solid var(--dsw-alias-border-l2);border-radius:6px;padding:5px 24px 5px 9px;background:transparent;color:inherit;cursor:pointer;}',
  '.status-pet-combo-input:focus{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;cursor:text;}',
  '.status-pet-combo-caret{position:absolute;right:9px;top:50%;width:0;height:0;margin-top:-2px;border-left:4px solid transparent;border-right:4px solid transparent;border-top:5px solid var(--dsw-alias-label-tertiary);pointer-events:none;}',
  '.status-pet-combo-pop{position:absolute;z-index:30;top:calc(100% + 4px);left:0;right:0;display:flex;flex-direction:column;min-width:260px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-specific-menu, transparent);box-shadow:var(--dsw-elevation-panel);padding:4px;gap:4px;}',
  '.status-pet-combo-list{display:flex;flex-direction:column;gap:1px;max-height:264px;overflow:auto;min-width:0;}',
  '.status-pet-studio{display:flex;flex-direction:column;gap:12px;margin:14px 0;container-type:inline-size;}',
  '.status-pet-canvas-card{border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:12px;display:flex;flex-direction:column;gap:12px;min-width:0;}',
  '.status-pet-action-row{flex:1 1 100%;display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;}',
  '.status-pet-action-row .status-pet-combo{flex:1 1 180px;min-width:0;}',
  '.status-pet-stage{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start;min-width:0;flex:1 1 100%;}',
  '.status-pet-stage-cell{display:flex;flex-direction:column;align-items:center;gap:6px;min-width:0;width:100%;}',
  '.status-pet-inspect{width:auto;}',
  '.status-pet-board-wrap{position:relative;display:flex;width:min(100%,52vh,512px);aspect-ratio:1;}',
  // 画板只画两层：底下是**一张画布**（原分辨率、1:1 绘制，交给合成器 `pixelated`
  // 放大），上面是一层 CSS 网格（`::after`）。 以前这里是一格一个 div —— 一张
  // 128×128 的脸就是 16384 个节点、每格一条内阴影，整页卡住。 网格间距写成
  // `100% / n`，`n` 由 board.ts 内联给出（128），所以画板不管被 flex 拉成多大，
  // 网格永远是一根 1 CSS px 的网线。
  '.status-pet-grid{--status-pet-grid-n:32;position:relative;flex:1 1 auto;min-width:0;min-height:0;contain:layout style;}',
  '.status-pet-grid>canvas{position:absolute;inset:0;width:100%;height:100%;}',
  '.status-pet-grid::after{content:"";position:absolute;inset:0;pointer-events:none;background-image:linear-gradient(to right,var(--dsw-alias-border-l2,rgba(127,127,127,.45)) 1px,transparent 1px),linear-gradient(to bottom,var(--dsw-alias-border-l2,rgba(127,127,127,.45)) 1px,transparent 1px);background-size:calc(100% / var(--status-pet-grid-n)) calc(100% / var(--status-pet-grid-n));}',
  '.status-pet-filmstrip{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:2px 0;min-width:0;}',
  // 缩略图格子：2px 内边距 + 一整块画布，尺寸完全自足（和上面两行同理，只隔离不设尺寸）。
  '.status-pet-frame-thumb{padding:2px;border:.5px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;cursor:pointer;line-height:0;flex:none;contain:layout paint;}',
  '.status-pet-frame-thumb.active{border-color:var(--dsw-alias-state-business-primary);outline:1px solid var(--dsw-alias-state-business-primary);}',
  '.status-pet-frame-thumb canvas{border-radius:3px;}',
  '@container (min-width:380px){.status-pet-stage{grid-template-columns:minmax(0,512px) auto;justify-content:center;}}',
].join('');
