# Status Pet — AGENTS.md

Whale-chan (鲸鱼娘) — a tiny pixel-art whale maid — lives in the DSH conversation
composer dock (the status bar above the chat input).  **It shows what the agent is
doing** — sleeping when nothing happens, working while a tool runs, bowing up when
something needs your approval, sheepish when a turn fails.  The dock itself is
**animation only** — the WHOLE character, one drawing per frame, no crop and no text beside it — while
**she still talks**: a line is still written for the state she is in and rendered with the
REAL context of what you are doing (`{file}`, `{cmd}`, `{pat}`, `{secs}`, …), and it is read
on the click popup's screen (that caption is the only place a line is ever displayed, and
nothing can switch it off).  V2 gave her **22 states** and **sequences + bridges**; **V3 gave her a discourse
engine** — a recency window so she stops repeating herself, bursts and murmurs so the
rhythm is not a metronome, **event reactions** to what YOU just did, **topic continuity**
(same file / new file / the Nth one), and a mood that shifts with a losing or winning
streak.  ~3,200 lines per locale.  Click it and a **Tamagotchi pops up**: an anchored
panel whose screen holds two care meters, the pet's whole body and the same line the dock
is saying, plus three keys — **A 抚摸 / B 状态 / C 游戏** — that actually do something, and C
is a real game: a runner on the LCD **whose player is her**, with a high score that survives a reload.
And she is not a looping animation standing in the middle of the screen: the body **walks**.
`behavior/roam.ts` decides where she is on the LCD's ground, `platform/roam.ts` writes that
position as a transform on its own layer, and while her legs move the LCD plays one of her own
walk actions (the same deal feeding makes — the dock still owns the line).  She crosses the
screen, turns to face the way she goes, and stops **where she stands** whenever you pet her,
feed her, flip to the info page or the dock says she is asleep.
The Settings tab swaps **skins**, shows her
whole **action library** one animation at a time, and lets you change **which of a
skin's own actions each state plays**.

### The three layers

| Layer | Where | What lives here | Rendering |
|---|---|---|---|
| Resident | dock, far left | the pet itself — animation only, no line | the whole character — ONE 128 px drawing on a 160×160 backing, at `RESIDENT_ZOOM = 1/8` → **20 CSS px of box**, exactly the box the old 32 px avatar crop filled, so the status bar never changes size.  Inside that box it shows only the middle `RESIDENT_CROP = 3/5` of the canvas (a 33.33 px canvas clipped by a 20 px window, `overflow:hidden`) — **19.4 rather than 11.6 CSS px of character**.  `smooth`, not `pixelated`: 1:4.8 is a resample (surface.ts's `canvasAttrs`) |
| Peek | the click popup — her little machine | the LCD: two care meters, the whole character on a ground line, **the speech line** (the only place it is displayed), the info page, **the game page**, and three keys | the same ONE 128 px drawing on a 160×160 backing, at `LCD_ZOOM` → **32 CSS px of art**; the game page draws its own 120×44 canvas — the player is HER, cropped from this same library (`game/hero.ts`) |
| Workshop | Settings → Status Pet | skin cards, ONE axis **状态** / **动作** (the two display settings are gone — see below) | 动作 board at 1:1; every library row a PLAYING thumbnail at `LIVE_ZOOM` |

---

## Project Overview

| Field | Value |
|---|---|
| Package | `@local/dsh-status-pet` — client-plugin bundle, flat root |
| Mount points | `conversation.composer.dock` (id `status-pet`, order **−1000**, far left); `settings.section` (order 30, after agent-presets) |
| Rendering | Canvas 2D, **integer ratios only** |
| Sprite model | One action = one animation with ONE drawing per frame — `art` (required) IS the whole 128 px character, 1–8 frames. Frame `ms` / `dx` / `dy` are SINGLE SOURCE (offsets are plain sprite px). A state holds a list of action ids (≤64); empty/absent = follow idle. The dock leads, the popup mirrors, and **both LIVE layers draw the same drawing** (`activeSkin()` / `bestSkin()` are the same resolution). |
| Text model | TWO kinds of text, deliberately separate — the **status** (22 keys + `toolNamed`, tooltip + `aria-label`, derived from facts, never moved by artwork) and the **line** (~3,200 per locale across five layers: state pools with **sequences**, **bridges** per transition, **continuers** (murmurs), **events** (edge reactions) and **topics** (target continuity), rendered with live context variables). The dock OWNS the line and hands the same string to the popup — which is the only place it is displayed. |
| Discourse model | `stepDiscourse` is a pure fold: recency window (shuffle-bag), bursts (`beat`), continuers that **do not break sequence memory**, event preemption on fact edges, topic edges that speak once per change, and tone choice biased by mood. Every beat speaks: there is no silent beat. Every rule is unit-tested against synthetic tables (`test/discourse.test.ts`) and the real tables are pinned too (`test/lines.test.ts`, `test/pools.test.ts`). |
| State model | 22 states + 2 reactions, every one backed by a real signal: pending interaction kind (incl. `plan-review`), running tool calls (name→category, raw args, turn/step, start time, concurrency), assistant stream block kind (text/reasoning/tool-call). |
| Dependencies | `react` (mandatory) + `react-dom`'s `createPortal` from the web shell — those two ARE the popup gate; `@deepseek-ai/dsh-client-ui-primitives` is OPTIONAL and only for `Tooltip` (guarded; native `title` fallback).  Positioning + outside-dismissal are the plugin's own (`view/dock/anchor.ts`) — **a `primitives` export moving must never disable the popup again** (DSH 0.2.2-alpha.2 removed `useAnchoredPosition` and that is exactly what broke the click; pinned by `test/deps.test.ts`) |
| Build | **tsdown**, two IIFE builds: `src/index.ts` → `client.js` (**490 kB** minified, gzip ≈133 kB), `src/artwork.ts` → `client.artwork.js` (**14.5 MB**, fetched on demand, deliberately NOT minified: pure data, minifying buys nothing) |

---

## File Structure

```
src/
  index.ts / artwork.ts / plugin.ts   entry (thin)
  game/                                     the popup's runner (no DOM, no clock)
    engine.ts          the WHOLE ruleset：重力/跳跃、障碍生成、**两条不变量**
                       （间距 + 跳得过去）、AABB 碰撞、分数与加速、重开冷却。 随机源与
                       时刻都是入参，所以 test/game.test.ts 能在 node 里跑完一局
    hero.ts            the PLAYER: 从皮肤自己的动作库里挑帧（跑姿**整组** 2–8 帧、跳、
                       摔）、量出内容包围盒、裁到那个盒子 —— 主角是鲸鱼娘本人，不是画
                       进去的恐龙
    art.ts             布景：三种仙人掌、云、3×5 的数字 —— `#`/`+` 的 ASCII 行，没有 canvas
  behavior/                                 pure domain (no DOM, no React)
    tuning.ts          rhythm knobs (artwork AND text)
    facts.ts           PetFacts + deriveState (state machine)
    vocabulary.ts      STATES / REACTIONS / STATE_NAMES / TONES
    discourse.ts       the speech ENGINE (V3): recent window, beats, continuers,
                       events, topics, mood — pure, tables and random injectable
    line-pools.ts      the pool STRUCTURE: state lines + bridges + continuers +
                       events + topics (GENERATED)
    tool-catalog.ts    wire tool name → work category (shell/read/search/write/web/agent/plan/deliver)
    context.ts         argsRaw → line variables; varsForFacts; renderLine (the `{var}`
                       renderer, including the missing-variable fallbacks)
    roam.ts            「真的在走」的纯策略：休息/走路状态机（位置、朝向、出发与停留
                       的随机时长，随机源注入）+ WALK_ACTIONS / pickWalkAction ——
                       px 坐标与时刻入、姿势出，没有 DOM、没有时钟
  labels/                              i18n (shared across layers)
    en.ts  zh.ts       the two shipped locales + the settings copy
    index.ts           NS + LABELS (state copy + ~3200 lines) + translatorOrFallback
    lines/zh.ts        every line entry, zh — 3,192 (GENERATED header, but it IS the source)
    lines/en.ts        every line entry, en — 3,192
  skin/                                artwork model + wardrobe
    geometry.ts        FACE (the whole character, 128) + headroom + the zooms
                       (LIVE_ZOOM 1/2 for the Workshop's previews, LCD_ZOOM 1/4
                       for the popup, RESIDENT_ZOOM 1/8 for the status bar) and
                       RESIDENT_CROP 3/5 — the window the status bar looks through
    pixels.ts          two-char pixel codec (NIBBLE, parse, serialize, blanks)
    model.ts           Drawing / Frame / Action / Artwork + limits
    library.ts         action library reads + assignment mutations
    overrides.ts       user diff + sanitizer (applyDiff)
    storage.ts         schema 1 + read/write (memoized by raw text); `care`
    tones.ts           action → tone side table (GENERATED), 106 entries
    registry.ts        built-in registry (the chunk installs here)
    documents.ts       documentOf / libraryOf (reads, memoized per store revision)
    resolve.ts         Artwork → ResolvedSkin (pure, identity-memoized)
    session.ts         LIVE wardrobe: activeSkin (the same resolved skin both live
                       layers draw) / bestSkin (the popup's alias for it), skinFor,
                       chooseSkin, saveAssignments, installCatalog, onSkinChange
    walk.ts            walkActionFor(name) — 这套皮肤演走路用哪个动作（读 document，
                       挑不到退 null，弹窗于是不走）
    validate.ts        invariant check — no runtime caller; `test/artwork.test.ts`
                       runs it over every built-in
    catalog.ts         built-in artwork (14 MB, frozen, hand-edited)
  player/                              pure playback policy
    rotation.ts        which animation, how long it is held
    timeline.ts        tick reducer: elapsed → frame + **nextChangeMs** (when it
                       next needs to be called); reuses a caller-owned result
                       object, so a tick allocates nothing (pure, unit-testable)
    scheduler.ts       **限期驱动的时钟本身**（纯）：ticker 报出「下次什么时候需要
                       我」，只叫醒到期的那些；很近走 rAF，还早走 setTimer；
                       maxSleepMs 是防漏唤醒的安全网。计时器全部注入，所以能在
                       node 里用假时钟测（test/clock.test.ts）
    sync.ts            lead/follow channel (the take is a reused object)
  platform/                            host adapter layer
    deps.ts            bare-specifier injection (react / react-dom / primitives);
                       `POPUP_OK` = "can portal", never "does primitives have hook X"
    clock.ts           `player/scheduler.ts` 的薄适配：performance / rAF /
                       setTimeout / visibilitychange（隐藏即 suspend，可见即
                       resume 并立刻补一帧）
    visibility.ts      ONE IntersectionObserver: off-screen canvases are not
                       even called (they detach from the clock)
    raster.ts          sprite → canvas (a reused ImageData / fallback)
    bitmap.ts          pre-rendered sprite bitmaps, in a **byte-budgeted LRU**
                       (BITMAP_BUDGET_BYTES = 8 MiB; rebuild ≈ 20 µs, so eviction
                       is free) + bitmapStats() / resetBitmapCache()
    surface.ts         per-canvas driver (sizing, dirty-check, **dirty-rectangle**
                       clear, drawImage); owns the `smooth` exception and the
                       deferred backing store (see Rendering)
    roam.ts            走路的驱动：共享时钟上把 roam 的 x 写成一个整数 px 的
                       transform（同一像素不重写、量一次宽度、hold/reduced 暂停并
                       冻结在原地）。 它的到期时间就是走路的**节奏**本身：腿在动时
                       贴帧（16ms），站着时精确睡到这段休息结束 —— 她站着不动的时间
                       是**零**唤醒，`hold` 翻转由 `RoamHandle.wake()` 立刻通知
    game.ts            那局游戏的驱动：共享时钟上的 ticker + 一块 120×44 的画布
                       （backing store ×4，透明底，整数像素）。 主角从 `game/hero.ts`
                       来，**水平镜像**成朝右跑；一颗键 press() 管开局/跳/重开；只有
                       run 阶段贴帧，其余时候 `Infinity` 睡到下一次按键；断层不补跑
    theme.ts           stylesheet (inlined <style>)
  view/                                React components
    pet-canvas.ts      <PetCanvas> — the ONE playing element
    line.ts            useLine — the pure text policy on a self-driving timer
    line-scroll.ts     the popup caption's box: FIXED width + in-box scroll
                       (planScroll + hook)
    reduce-motion.ts   useReducedMotion
    reaction.ts        useReaction
    seat.ts            usePetStatus
    dock/              pill.ts (the dock button — the pet, the 20 px window it is
                       seen through, the status, and the line's ENGINE, which now
                       feeds the popup only), popup.ts (the little
                       machine: LCD, the line as a caption, three keys, info page, AND
                       the walk — it owns the three refs the roam driver needs),
                       care.ts (its pure guts: meters, sanitizer, which action counts
                       as "eating"), record.ts (the game's high score: read + write,
                       sanitized by game/engine.ts), anchor.ts (the popup's OWN placement +
                       outside-dismissal, pure `placeAnchoredPanel`/`isOutsideTarget`
                       plus the two hooks)
    settings/          page.ts, skin-cards.ts,
                       action-panel.ts, action-picker.ts,
                       action-thumb.ts, assignment-list.ts, board.ts, filmstrip.ts,
                       frame-canvas.ts, field.ts, confirm.ts
test/                       the gate (node --test, no browser, no deps) — one line
                            each, the detail lives in §Testing below
  labels / lines / pools / discourse      the copy contract and the speech engine
  facts / artwork / skin                  the state table, the catalog, the wardrobe
  player / scroll / clock                 playback, the caption box, the deadline clock
  care / roam / game / game-driver        the toy: meters, the walk, the runner
  surface / bitmap / selection            the drivers, in pixels and in bytes
  anchor / deps                           the popup's placement and the host contract
```

`perf/` is the **measurement harness** (node only, never built, never writes into `src/`):
`pnpm perf` runs it against the real `player/` modules with an injected clock and canvas.
`bench/` and `docs/` were deleted deliberately, so the `GENERATED` headers on `line-pools.ts`,
`labels/lines/{zh,en}.ts` and `skin/tones.ts` are vestigial — those files ARE the source, and
the zh/en key sets must stay identical (`pnpm test` enforces it).

---

## Architecture

### Layers (dependency direction ↓)

```
behavior  ←  skin  ←  player  ←  platform  ←  view  ←  entry
```

- **behavior / labels / skin / player** — pure, no DOM, importable in Node.
- **platform** — the only layer that touches `window`, `document`, `requestAnimationFrame`, `canvas`.  `deps.ts` is the sole injection point.
- **view** — React components.  Stateless fragments are plain functions (e.g. `field.ts`), not components, so the rendered element tree stays flat.
- **entry** — `index.ts` registers with the module loader; `plugin.ts` assembles `skinTools` + slot registrations.  `skinTools` is deliberately small and honest — names, geometry, storage, the live wardrobe and the two UI components, with no aliases (`GRIDS`, `cellFor`), no no-op stubs and no `PixelEditor: undefined` carried "for the tests" (the suite imports those modules directly).

### How it loads

1. The bundle loader fetches `client.js`.  The factory receives `require`, seeds `platform/deps.ts`, arms `./client.artwork.js` to be requested **after the first paint** (`requestIdleCallback` with a timeout, a two-rAF fallback and a plain `setTimeout` underneath — the 14 MB chunk must not compete with the dock's first mount), and returns `{ inject: ['slots','locale'], skinTools, apply }`.
2. Until the artwork chunk lands, the registry is empty and the pet draws a blank canvas.  The loader retries the chunk once and then warns on the console — a missing chunk degrades to a blank pet, never to a `.catch(() => {})` silence.
3. When the chunk lands, `session.installCatalog` swaps the registry, re-resolves ACTIVE, and broadcasts — every canvas picks pixels up on the next rAF frame.

### Status sources

| Prop | Reads | Cost |
|---|---|---|
| `useSessionStatus` | the whole `pendingInteraction` instance (kind + `toolName`/`reason`/`questions`), `completionUnread` | lowest |
| `useSession` | `running`, `pendingSubmissions`, `openState`, `lastAgentError`, `promptError` | low |
| `useChat` | `legacy.runningCalls` (the store's own sub-object) and the last `legacy.partial.blocks` **kind as a primitive** — not `legacy.partial` itself, whose identity changes on every streamed token | forces Chat assembly |

**Selectors must return reference-stable values.**  `useChat` is a store subscription: a
freshly built array per call re-renders forever.  So `seat.ts` selects the store's own
sub-objects (which the store keeps identity-stable) or primitives, and derives the rest in
plain code.  It deliberately does NOT subscribe to `legacy.turnTimings` — that Map's
identity churns with the timeline, which would re-render the dock during streaming.

Fallbacks keep the hook count stable — a contract change degrades to a decorative pet, not a blank slot.

### Slot

```
conversation.composer.dock  id=status-pet  order=−1000
settings.section             id=status-pet  order=30
```

Fixed at the far left; position is deliberately not configurable.

---

## Artwork Model

```
Drawing   = { rows: string[]; prop?: { x, y, rows } }
Frame     = { ms?, dx?, dy?, art: Drawing }
Action    = { id, name, origin?, frameMs, frames: Frame[] }
Artwork   = { palette: string[], actions: Action[], states: StateTable }
```

- `art` is **required** and IS the whole character — one `Drawing` per frame, a 128 px face on
  a 160 px backing store.  There is no second, smaller crop any more: the old 32 px `avatar`
  half and its 4× fallback were deleted, from the code (`skin/face.ts`) and from all 428
  frozen frames, because both live layers had always drawn the full body.
- Offsets are plain sprite px on that one drawing — `dx`/`dy` (0 in the frozen catalog), no
  avatar unit and no `× 4` scale.  `validateArtwork` rejects any key other than `rows`/`prop`
  inside `art`, so a half-migrated catalog fails the gate instead of half-rendering.
- Everything not a pixel is SINGLE SOURCE — frame count, `frameMs`, `ms`, `dx`/`dy` are shared.

### The catalog

The built-in artwork is **baked and frozen**.  It was generated once from source gif material (now deleted), then paired into the canonical shape by a one-shot codemod (also deleted); a later sweep dropped that codemod's 32 px `avatar` twin from every frame, leaving one drawing.  `src/skin/catalog.ts` is the source of truth, hand-edited; `test/artwork.test.ts` runs `skin/validate.ts` over every built-in, so a botched edit fails `pnpm test` instead of failing in the popup.  Every action carries `name` (human label) and `origin` (provenance string — the source gif it was baked from).

### Palette

Up to 255 colours + `transparent` at slot 0.  Two-character per pixel: `..` = transparent, any other pair = hex index.  The palette belongs to the artwork and is never mutated.

---

## The Workshop

```
皮肤                    ← one card per built-in (live portrait at LIVE_ZOOM = 80 px)
[状态 | 动作]            ← the only navigation

状态   22 states + 2 reactions, and what each plays   (WRITES the assignment)
动作   the whole library, one action at a time   (only LOOKS)
```

**皮肤.**  `SkinCards` renders one card per `BUILTIN_SKINS`.  Selecting applies instantly: `chooseSkin(name)` persists and re-resolves ACTIVE.  A skin has exactly ONE face now, so the old 形象 / avatar–body switch is gone, together with its seven label keys (`settings.face*`, `settings.noBody`, `settings.emptyBody`) and the two `.status-pet-face-switch` / `.status-pet-empty-body` CSS rules.  The Workshop re-reads the document on every `onSkinChange`, not only when the name moves: the artwork chunk landing keeps the same skin NAME, so a `setSkin(equal)` would bail out and leave the panel empty — `page.ts` bumps a revision to make that change visible, and `assignment-list.ts` re-reads the same way.

**状态.**  Left column: 24 one-line rows — 22 states then the 2 reactions.  Right column: `StateAssignments` — the library as a checkbox per action, each a PLAYING thumbnail at `LIVE_ZOOM`, with search + 全选 + 清空.  No header (the old 80 px preview only repeated the left column and pushed the list down).  Display order is two groups (ticked first), each in library order; stored order is pure library order so the rotation never shifts.  **One knob, `--status-pet-scroll-h`** (44 vh / 360 px; 38 vh / 300 px stacked): the library reads it as `max-height`, the state column's frame as its `min-height` — two separately-written caps drift apart.  The frame is `align-self:stretch` so the divider runs the whole column; its scroller is absolutely positioned to the frame's edges (`inset:0 14px 0 0`) so the 24 rows never inflate the page and the scroller fills the column.

**动作.**  A picker that searches and selects, a 1:1 pixel board beside the action's live preview (at `LIVE_ZOOM`), and a filmstrip.  Nothing writes — the artwork is authored.

---

## The pet's little machine (the popup)

Click the dock pill and you get her device — in **function**, not in silhouette: a green
LCD, three keys, and pages you can flip.

```
LCD:  [饱食 ▓▓▓░░] [心情 ▓▓▓▓░]        ← the two meters, always on top (饱食 IS the feed button)
      ┌ 宠物页 ───────────────┐
      │   鲸鱼娘 站在地面上      │        ← the whole character at LCD_ZOOM = 32 CSS px of art
      ├ 信息页（B）───────────┤
      │ 正在改文件…            │        ← props.status — the TRUTH
      │ 在演：写代码           │        ← the action the dock says is playing
      ├ 游戏页（C）───────────┤
      │  👧 ▁▁▁▁▁▁▁ 🌵   0042 │        ← a real runner (she is the player), 120×44 px
      └──────────────────────┘
      那句台词（固定宽度，长句在框里滚）
[ A 抚摸 ]   [ B 状态 ]   [ C 游戏 ]
```

**A 抚摸** is the old whole-panel petting: the `petted` reaction, hearts on the LCD, the mood
meter up, and `onPet()` back to the dock so the animation and the caption stay in step (the
dock no longer displays the line, but it still owns it).  (The panel is still one big pet button; the keys `stopPropagation`, or B would pet
her on its way to the info page.)

**B 状态** flips the screen to the info page: the **truth** (`props.status`) plus the action
she is playing right now (`props.actionId`, handed down by the dock — it already knew it for
the tone — resolved to its catalog `name`).  Two different things share that screen and the
page keeps them apart: the meters are about HER, the status is about the AGENT.  The pet is
hidden with `visibility` — NOT unmounted, which would rebind the surface and restart the
animation — and the ground line goes with it.

**C 游戏** is a **real game** on the LCD — an endless runner, not a decoration, **whose player
is her**: `game/hero.ts` takes the run action's WHOLE frame list (up to 8 — one action's frames
are one animation, two frames borrowed from two actions are not), plus jump and crash frames,
out of the ACTIVE SKIN's own action library, measures their content bounding box, and the
driver blits that box, cycling the run poses by distance (`STRIDE_PX`), so the legs keep pace
with the speed-up.  The
player is therefore not drawn anywhere — change the skin and the runner changes with it.
Rules are `game/engine.ts` (pure: no DOM, no clock, no `Math.random` — the source is
injected), scenery is `game/art.ts` (cacti / cloud / digits), the driver is
`platform/game.ts`.  One button does everything (start, jump, restart): Space / ↑ / W, or a
tap.  Obstacles are cacti (short / tall / double), the speed ramps to `speedMax`, and there
are **two invariants, both computed from `GAME`'s own knobs rather than a feel**: the spacing
ramps so "land, then jump again" stays possible, and **a jump that leaves the ground can
actually clear every obstacle at every speed** — the second one was negative in the shipped
build (see §Testing).  The high score (`view/dock/record.ts`) survives a reload.

The page keeps the panel's size: the canvas is the **stage's own 120 × 44 CSS px**, so one
logical pixel is one screen pixel (backing store ×4, `image-rendering: pixelated`), and the
canvas is **transparent** — the LCD's green and its scanlines show through, so the game
reads as the same screen rather than a picture pasted on it.  The pet is hidden with
`visibility` (not unmounted, like the info page) and the game draws its own ground line.
The driver lives only while the page is open: leaving it tears the ticker down, and coming
back starts a fresh run.  While it runs it asks for one wake per frame; the moment it is not
`run` it asks for `Infinity` and sleeps until the next press.

**Feeding moved onto the tummy meter** when C became 游戏.  The 饱食 bar is a real button
(`role="button"`, keyboard reachable): it plays an eating action out of her own library
(`chi-*` via `pickEatAction`; `null` → only the meter moves), drops a pixel candy and raises
the tummy.  The old "press C to feed her" copy became a lie, so it changed in both locales.
Feeding is one of the two moments the LCD stops mirroring the dock — 2.2 s (`FEED_MS`, paired
with the candy's keyframe) — and the other is **walking**, below.

**Walking (真正意义上的动).**  The body used to move only inside its canvas while the ground
line stayed scenery.  Now she crosses it:

- `behavior/roam.ts` is the **pure policy**: a `rest → walk → rest` machine over a position
  measured as *px from the left end of the walkable range* (`stage width − pet width`, so
  `0 / span/2 / span` are exactly flush-left / centred / flush-right — the stage is a centred
  flex, so the two coordinate systems must agree).  A walk picks a target ≥ `minTravelPx` away,
  faces the way it goes, and ends by *arriving* (the step clamps onto the target) or by its
  deadline (`travel time × [1.12, 1.47]`).  `dt` comes from the previous tick, capped at
  `maxStepMs`, so a dropped frame cannot teleport her.
- `platform/roam.ts` is the **driver**: one `addTicker`, `translateX` of a rounded px on its own
  layer, written only when that px or the facing changes.  The range is measured at mount and
  re-measured through a guarded `ResizeObserver` (a layout read per frame is what `surface.ts`
  avoids).  Its two pauses are `hold` (frozen **where she stands**, never re-centred) and the
  shared reduced-motion ref (never walks at all).
- `skin/walk.ts` + `WALK_ACTIONS` pick the animation: `pangxie-zoulu` first, then
  `yuandi-piaofu-tabu`, then `gongzuozhuangtai-yuandi-duobu-zhangwang`.  The source material is
  all "原地" (legs move, the character does not), which is exactly why the translation has to be
  supplied here.  **No walk action ⇒ no walking** (a skin without one glides otherwise, and
  gliding reads as a bug), and she keeps mirroring the dock instead.
- `view/dock/popup.ts` owns the two questions the driver cannot answer: *when* (`roamActive` =
  the pet page, not feeding, no reaction playing, a walk action exists, and the dock is not
  saying `sleep`) and *what to play* — while `walking`, the LCD plays the walk action from her
  own library and stops following the dock, the same trade feeding makes, handed back the tick
  her legs stop.

**The two meters are the pet's own condition** (`view/dock/care.ts`).  Each is **a level plus
the instant it was recorded** (`care.full/fullAt/joy/joyAt`), so the value is a linear decay to
0 over its window (6 h / 4 h) and **no timer has to run for it to be right**.  A future
timestamp is dropped by the sanitizer (it would decay negative); feeding is `+34`, petting
`+22`; the never-touched default is `CARE.start` with no anchor, so she is not reported hungry
before you have ever fed her.  `test/care.test.ts` covers the decay and the sanitizer.

**Geometry.**  The SCREEN *is* the fixed-width line box plus a 5 px bevel, and the keys stretch
to it — so `POPUP_LINE_W` is the single number that decides how wide the anchored panel is.
Every overlay (info page, candy, hearts) sits in a **fixed-height stage**, because the panel is
anchored and a page flip must not resize it.  Measured **146 × 128** CSS px — the caption row is
the meters' 11 px line-height, and the panel is a fixed column, so 5 px off one row is 5 px off
the panel.

**The LCD's colours are hard-coded on purpose** — it is a screen, not host chrome, and that
green is the recognisable thing in a dark theme.  Its scanlines (and the ground line) are the
only decoration; the meters never take a state tint, or "she is hungry" would blur into "you are
blocked".

---

## The text layer (V2) + the discourse layer (V3)

Two kinds of text, deliberately not the same thing:

| | **status** (truth) | **line** (voice) |
|---|---|---|
| Where | tooltip, `aria-label`, the dock's hidden live region | the popup's caption — the ONLY place a line is displayed |
| Source | `t(state)` / `t('toolNamed')` — 22 keys + 1 | **five layers** per locale: state pools (2105), bridges (527), continuers (200), events (240), topics (120) |
| Chosen by | `deriveState(facts)` | `stepDiscourse` (V3): state + facts + events + topic + recency + beats + mood + tone |
| Rendered with | nothing | live variables (`{file}` `{cmd}` `{pat}` `{q}` `{url}` `{secs}` `{n}` `{turn}` `{step}` `{nq}` `{why}` `{name}` …) |
| Must be accurate | yes — a skin change may never move it | no, it is flavour |
| Can rotate | no | yes — every 7–9.5 s while things change, stretching to 21–28.5 s once the state has been still for a while (never silent: a beat always shows a line) |

**The dock owns the line, the popup displays it.**  `useLine` runs in `pill.ts` and the popup
gets the very same string as a prop — one rotation, one source of truth — but the dock draws no
text any more, so the caption on the device is the only reader.  That is why the engine runs
**unconditionally** (the old 关闭台词 switch stopped the timer too, and a caption that vanishes
when a status-bar setting changes is not a caption).  Petting calls back into the dock
(`onPet`), so animation and caption still change together.

**The caption box is FIXED width, and long lines scroll inside it** (`view/line-scroll.ts`:
`planScroll` + `useLineScroll`).  A width that followed the text would re-center the dock on
every beat, and the popup is ANCHORED, so it would breathe the whole device.  **Where it lands
is NOT a JS number**: the keyframe ends at
`translateX(min(0px, calc(var(--status-pet-line-w) - 100%)))`, computed by the browser, because
a JS-computed shift cannot be re-aimed mid-animation.  The run's `key` is
`text + geometry + duration`; **one pass only**, no re-measure.  Reduced motion falls back to
an ellipsis in the same box.  Caption size **9 px / 11 px** is paired with the meter labels —
change one and look at the other.

**How wide that box is is NOT a user setting.**  窄/中/宽 (`dockLineWidth`) and 关闭/左侧/右侧
(`dockText`) existed only to place text in the STATUS BAR, so they were deleted with it (two
stored fields, eight label keys).  The box is the constant `POPUP_LINE_W`, never derived from
the viewport or the text.  Old documents carrying those fields are simply not read.

**Where the context comes from.**  `seat.ts` folds DSH's signals into `PetFacts`;
`deriveState` names the WORK; `context.ts` turns `argsRaw` into variables; `renderLine`
substitutes them and, when one is missing, **fills a generic noun** (`VARS_FALLBACK`, zh or en
by whether the TEMPLATE contains Han characters).  Every sentence must still stand with every
variable empty (`test/lines.test.ts` asserts it for all ~3,200 × 2).  Commands and URLs go
through `redactSecrets`, which blanks `--token=x` / `Authorization: Bearer x` / `API_KEY=x` —
clipping length is NOT a privacy measure.

**Pools are state-bound; actions only narrow.**  Never bind a line to an ACTION: one
action can be ticked for several states, and `catalog.ts` action names are hard-coded
Chinese in a 14 MB frozen chunk.  `skin/tones.ts` tags each of the 106 actions with one
of five tones, and the surface reports the action on a **roll** (not per frame) so the
next draw prefers that tone.  A tone change does NOT re-draw — otherwise the text would
flap with the animation.

**Sequences and bridges are what make her sound like she is following along.**

- A **sequence** is 2–4 lines of ONE thought, written contiguously.  When the dwell
  expires and the current line has a next one, the engine continues it — no dice roll.
  A fresh draw only ever starts at a standalone line or a sequence's first line.
- A **bridge** is a pool keyed `from>to`: on a state change the pet speaks the bridge
  (if one is written for that transition) *before* the new state's own line.  101
  transitions, 527 bridges — a bridge may itself be a 2-line sequence.  A `from === to` key is
  unreachable (the engine only consults a bridge when the state CHANGED) and `test/pools.test.ts`
  fails if one comes back.

### The discourse engine (V3)

Independent draws read as "reading a line every 8 seconds" no matter how much copy you
write.  `behavior/discourse.ts` replaces the draw with a **conversation advance** — pure,
with the tables and the random source injectable, so the whole policy is testable without
a single real line:

| rule | what it fixes |
|---|---|
| **recency window** (`lineRecentWindow = 24`) | she stops repeating herself; the pool is a shuffle-bag, not dice.  When the tone/mood subset is SMALLER than the window the bag cannot cover it, so the engine hands back the least-recently-used lines — the repeat gap becomes the subset size instead of collapsing to "exclude the last 4" |
| **bursts** (`beat`, `lineBurstChance`, `lineBurstMs`) | the rhythm stops being a metronome — a thought can arrive in two quick beats |
| **continuers** (200 murmurs) | she has something to say between sentences — and a murmur **does not break sequence memory**, so she interrupts herself and then finishes the thought.  Its `source` deliberately stays on the thing being talked about, so `LineSource` has no `continuer` variant at all |
| **越久越稀** (`still`, `lineIdleStretch`, `lineIdleMax`) | 状态一直不换时，停顿逐级 ×1.5、×2、×2.5、封顶 ×3（7–9.5 s → 21–28.5 s）。 开场那种"有活干"的节奏是对的，但一个长工具跑几分钟之后它就只剩噪音；换状态/事实立刻归零重启 |
| **events** (10 fact edges) | she reacts to what YOU just did (queued a message, approved, answered, failed, opened her) instead of narrating her own state; each `failed` occurrence bumps `failStreak`, and `cleared`/`retry` reset it |
| **topics** (3 pools) | she notices the target changed / came back / that this is the Nth one — spoken **once per change**, never every beat |
| **mood** (`failStreak`, `spoken`) | a losing streak biases worry, a fresh start biases bright, a long clean run biases calm |

Order matters and is asserted: **topic edge → continuer → sequence continuation → state
pool**.  A changed subject makes the old sentence stale; an interjection must not lose the
thought; only then do we continue or start fresh.

**Fact edges** are computed in `seat.ts` (`detectEdges`, covered kind by kind in
`test/facts.test.ts`) and the UI edges (popup open/close) in `pill.ts`.  They are fed to the
engine **through two independent sequence numbers** (`view/line.ts` → `freshEdges`), so one
"you queued a message" is spoken once and never on every later beat.  Sharing one sequence
number between the two streams was a real bug: opening the popup re-fed the last FACT edge,
so `popupOpen` could never win and a stale `failed` inflated `failStreak` on every toggle.

**Rotating text is not allowed in a live region.**  The DOCK owns the one live region — a
visually hidden, always-mounted `role="status"` node (the popup used to own it, which meant
a state change was announced only while the popup happened to be open, and owning it in both
places would announce everything twice).  The line never enters it — it is not even in the
dock any more, it is the popup's caption — and that visible caption is not hidden (hiding
visible text is an anti-pattern).  The popup is `aria-modal`, takes focus on open, and Escape returns focus to
the dock button.  The action picker exposes `aria-activedescendant` / `aria-controls` (arrow
keys move a class, not a focusable row), and the clear-confirm dialog moves focus to its
Cancel button and handles Escape.

**What a user owns is now exactly two things**: which skin is active, and which of that
skin's own actions each state plays.  The dock's line and its box went with the status-bar
text; the toy's care meters are hers, not a setting.

**Editing copy.**  The generator and the documents are GONE.  `src/labels/lines/zh.ts` +
`src/labels/lines/en.ts` (the entries), `src/behavior/line-pools.ts` (the pool structure)
and `src/skin/tones.ts` (action → tone) are the source now, even though their headers still
say `GENERATED`:

- Edit the entries in BOTH locale files and keep the key sets identical — the same
  `<state>.<NN>` and `bridge.<from>.<to>.<NN>` keys must exist in each.
- A new entry also needs its id in the pool structure (`line-pools.ts`) and the label
  dictionary, or it will never be drawn.
- `pnpm test` is the check: `test/labels.test.ts` fails on a missing counterpart, an
  unreferenced entry, or a placeholder the renderer cannot fill.

---

## Rendering

### Geometry

```
FACE = { size:128, canvasH:160, baseY:16, padX:16, maxOffset:16, canvasW:160 }
LIVE_ZOOM     = 1/2   // the Workshop's live previews (160 → 80 CSS px)
LCD_ZOOM      = 1/4   // the popup's LCD (32 CSS px of art)
RESIDENT_ZOOM = 1/8   // the status bar's box (20 CSS px), canvas 1/4.8 after the crop
RESIDENT_CROP = 3/5   // …and the status bar only looks through its middle 3/5
```

**Integer ratios only.**  Every layer renders into its full backing store and sets the CSS
box to a whole fraction of it — the sprite is never re-rendered smaller, only the element
shrinks, so `pixelated` stays crisp.  The one exception is the Resident layer's 1:8
(the canvas ends up at 1:4.8, because of the crop below), which is a **resample** rather than
a pixel-perfect scale: at that ratio nearest neighbour keeps 1 of every 23 pixels and the pet
falls apart, so that canvas is drawn with `imageRendering: auto` (`canvasAttrs(..., smooth)`,
asked for by `pill.ts` only).  The box is still exactly `160 × 1/8 = 20` CSS px — the same box
the old 32 px avatar crop filled — and `test/skin.test.ts` pins that equality, because the
status bar must not change size when the artwork does.

**The status bar looks through a 3/5 window, on purpose** — a 160 px canvas is a 128 px face
plus 16 px of headroom, and **no frame in the catalog uses `dx`/`dy`** (0 of 428), so in a 20 px
thumbnail that ring is dead space; the canvas is scaled to 33.33 px and masked by
`overflow:hidden` (`.status-pet-resident`), taking the character **11.6 → 19.4 CSS px**.  The
gate (`test/artwork.test.ts`) measures all 106 actions: she and what she holds stay inside ±48 px
of centre, while **51 lose up to 16 px of a prop** (~3.3 CSS px on screen).  Tighter than ±46
would start cutting her — this is the one deliberate loss ("有损但看得清").

### The player

- **Pure reducer** (`player/timeline.ts`): `stepPlayback(state, input, out?)` → the frame to draw **plus `nextChangeMs`**: how long the picture is good for.  State-change dwell, hold/re-roll, and lead/follow mirroring are all pure, unit-testable logic.  `out` is a caller-owned result object, so a tick allocates nothing.
  `nextChangeMs` is the **next cycle wrap**: the next frame boundary for a multi-frame animation, the cycle end for a one-frame one (or under reduced motion, where frame 0 is drawn but the rotation still rolls — and a roll *reports the action id*, which the dock turns into the line's tone, so it is not free to freeze).  It deliberately does NOT skip ahead through a hold: `advanceAnimation` only decrements `playsRemaining` when a cycle wrap is actually observed, so sleeping past the intermediate wraps stretches the hold ~2× — a real bug this design caught and rejected.
- **`<PetCanvas>` reads the shared geometry** (`FACE` from `skin/geometry.ts`) instead of re-declaring it, so a canvas' backing store can never disagree with the surface's, and it re-binds when `interactive` flips (the element swaps between a bare `<canvas>` and a `<button><canvas>`).
- **A deadline-driven clock, not a per-frame loop** (`player/scheduler.ts` + the thin `platform/clock.ts` adapter): every ticker answers *"when do you next need me?"* (`Infinity` = not until someone calls `wake()`), and only the tickers whose deadline has PASSED are called.  Deadline within a frame → `requestAnimationFrame` (vsync-aligned); further away → one `setTimeout`; `maxSleepMs = 1000` is a miss-the-wake net, not the rhythm.  A hidden tab arms nothing; becoming visible resumes and catches up in ONE tick (the reducer is time-based, so nothing is lost).
  Measured over 24 states × 60 virtual seconds: **86376 → 3139 wakeups (−96.4%)**, and nothing at all while a canvas cannot draw.  A throwing ticker is reported once and parked.
- **Visibility gate** (`platform/visibility.ts`): ONE `IntersectionObserver` for every pet canvas.  The
  Workshop mounts 200+ canvases (106 library rows, the picker, the skin card) and almost
  none are on screen; a canvas outside the viewport **detaches from the clock entirely** — not
  "entered and returned early", never called.  A 320 px warm-up margin means the next row is already
  parsed before it is visible, so scrolling never pays a first-frame parse.  No
  `IntersectionObserver` (an old host) means "always visible" — the exact old behaviour.
- **Surface driver** (`platform/surface.ts`): the skin is resolved **once per change**, not per frame —
  the change event (a write, the chunk landing, another tab) is the only thing that can move it, so
  the 110 `localStorage` reads *per rAF frame* the Workshop used to pay are gone (`readStored()`
  still runs per React render — one `getItem` on a small string — which is what makes a cross-tab
  write visible without an event).  The state table is cached by name too.  Then: sizing, a dirty
  check on sprite identity **and** `dx`/`dy`, a **dirty-rectangle** `clearRect` (previous + new, not
  the whole 160×160), and one `drawImage`.
  `getContext('2d')` is guarded here and in `settings/frame-canvas.ts` — a host that refuses the
  context gets a blank canvas, not a throw.
  The surface returns a disposable that is also a `wake()` — **the contract that makes the deadline
  clock safe**: whoever changes an input (the state ref in `pet-canvas.ts`, the skin event, the roam
  hold ref in `popup.ts`, a `ResizeObserver`) calls it, or the surface sleeps until its own next
  frame was due.
- **One reduced-motion query** (`view/reduce-motion.ts`): every canvas used to build its own
  `MediaQueryList` and listener for the same question; they now share one ref, and the shared query
  only latches once it really installed (a host without `matchMedia` never marks itself handled).
- **The 1:1 pixel board is ONE canvas** + a CSS graticule (`.status-pet-grid::after`, pitch
  `100% / n`), not 16,384 `<div>`s — see the Workshop section.
- **Take channel** (`player/sync.ts`): the dock publishes; the popup mirrors.  A stale leader (> 250 ms) is treated as absent, and a follower caps its own next wake at 200 ms so it notices within a frame.  The take is a module-level reused object — the follower consumes it synchronously, so nothing is allocated per tick.
- **A preview canvas costs 1×1 until it paints.**  `canvasAttrs(..., deferBacking)` gives the Workshop's thumbnails a 1×1 backing store at mount (the CSS box is already final, so layout, visibility and `pixelated` are unchanged); `surface.prepare()` allocates the real 160×160 on the first tick that draws.  A settings page mounts 200+ canvases — at 100 KB each, ~20 MB reserved for rows nobody looked at.  The flag is fixed at MOUNT: `lead`/`follow` flip while feeding and walking, and a React `width` that followed it would re-allocate (clearing) the popup's canvas on every page flip.

---

## Storage

```json
{ "v": 1,
  "skin": "whale-chan",
  "assignments": { "whale-chan": { "tool": ["xie-daima"] } },
  "care": { "full": 89, "fullAt": 0, "joy": 77, "joyAt": 0 },
  "game": { "best": 42 } }
```

That is the whole document.  `dockText` / `dockLineWidth` used to live here (the line's
placement and box width); both settings were deleted, they are no longer part of `Stored`,
and nothing looks them up.  They are not actively stripped either — a write merges a patch
into the document rather than rebuilding it — so an old install's JSON may still carry them,
unread and harmless.  The schema version does not move.

`care` is the popup pet's own tummy/mood (level + the instant it was recorded);
`view/dock/care.ts` owns its meaning and its sanitizer, and it can never move the status —
the truth about the agent is the status line, the meters are about her.  `game.best` is the
runner's high score (`view/dock/record.ts`, sanitized by `sanitizeBest` in
`game/engine.ts`: an integer 0..99999 or nothing) — written **only when a run beats it**, so
playing does not write the store on every death.

The artwork is never stored — only ids.  Writes go through synchronously; the in-memory document is memoized by the raw storage text, and every cache downstream is keyed by object identity.  A foreign payload (an older install's document) is deliberately not interpreted — it reads as an empty store, and the next write replaces it.

---

## Interactions

| Trigger | Reaction |
|---|---|
| Click the dock pill | opens/closes the popup — no `petted` |
| Click anywhere in the popup | `petted` — in the popup AND in the dock, so the line and the caption stay identical |
| Key **A** 抚摸 | the same `petted`, plus the mood meter (`notePetted`) |
| Key **B** 状态 | flips the LCD between the pet page and the info page — pets nothing |
| Key **C** 游戏 | flips the LCD to the game page; the driver mounts there and is torn down when you leave |
| Space / ↑ / W / tap the screen (game page only) | start a run · jump · restart after a crash — one button, three meanings |
| Click the 饱食 meter | an eating action from her own library + the tummy meter (`noteFed`); pets nothing (it is a button, so it `stopPropagation`s) |
| mouseenter / focus while asleep | `woken` |

The dock is a read-out; the popup is the toy.  Only a host without `createPortal` sets `POPUP_OK` = false, and then the pill keeps `petted` and the machine is gone with it — a missing `primitives` export must never do that again (see §Dependencies).

---

## Tuning

```
// behavior/tuning.ts
TUNING = { reactToStatus: true, sleepAfterMs: 60_000, stateMinDwellMs: 150,
           minPlays: 3, playJitter: 2,
           lineDwellMs: 7000, lineJitterMs: 2500, slowToolMs: 45_000,
           lineIdleStretch: 0.5, lineIdleMax: 3,
           lineRecentWindow: 24, lineMaxBeat: 3,
           lineBurstChance: 0.25, lineBurstMs: [1200, 2600],
           lineContinuerChance: 0.22, lineContinuerMs: [2500, 5000],
           lineEventMs: [1500, 3000], topicManyAt: 4 }
```

`lineDwellMs` is deliberately its own knob: an animation cycle is 1.2–3.4 s, and text
that fast cannot be read.  A state change and a facts-signature change bypass it;
`prefers-reduced-motion` stops the rotation entirely.  `slowToolMs` is when "waiting"
becomes the honest story and the pet switches from the work (`shell`) to the wait (`slow`).
The V3 knobs above shape the *rhythm of the conversation*: how long before a line may
repeat, how long a burst may run, how often a murmur slips in, how fast a reaction lands.

`lineIdleStretch` / `lineIdleMax` are the **lean-back**: `still` counts the beats advanced
inside ONE state, and the normal dwell is multiplied by `1 + lineIdleStretch × still`,
capped at `lineIdleMax`.  A state or fact change resets it, so the 7–9.5 s cadence is what
you get whenever something is actually happening; a long tool that just sits there decays
to 21–28.5 s.  Measured on the real tables, 60 virtual minutes with one long tool running
(no state change): **6.9 → 2.9 lines/min**.  The lean-back is the ONLY thing that thins the
talk out — every beat that lands still says a line; there is no silent beat.

The popup pet's own care knobs are deliberately NOT here: they are `CARE` in
`view/dock/care.ts` (decay windows, what a feed or a pet is worth, the low-water mark),
because they are the toy's clock, not the agent's rhythm — tuning one must never change how
she talks about your work.  The same goes for `ROAM` in `behavior/roam.ts` (`speed` 15 px/s,
`edgePx`, `minTravelPx`, `minSpanPx`, the wake/rest windows, `walkSlack`, `maxStepMs`): how
much she wanders is the toy's own business.  The numbers are small on purpose — she walks
across ~70 px of LCD, so 15 px/s is one body-width every ~2 s, a stroll rather than a dash,
and `restMs` (3.5–9.5 s) is deliberately longer than a walk (~2–4 s): she is a pet standing
on a screen, not a screensaver.

`GAME` in `game/engine.ts` is the third such block (`gravity`, `jumpV`, `speed0`/`speedMax`/
`speedGain`, `gapBase`/`gapPerSpeed`/`gapExtra`, `scorePerPx`, the collision insets, the
`restartGuardMs` cooldown).  It is the game's own difficulty curve, so it does not belong in
`behavior/tuning.ts` either — and it is **not free to retune**: `test/game.test.ts` derives
BOTH invariants from these numbers, so shrinking `gapBase`, raising `speedMax` or raising
`jumpV` without touching the rest turns the suite red, which is the point.  Two of its values
are not knobs at all but **consequences of the stage**: `playerW/playerH` must equal what
`heroFor()` measures (the test reconciles them within 1 px), and `jumpHeight()` may not exceed
`floor − playerH`, because 44 px of stage is the ceiling and a taller jump would clip her head.

---

## Development

### Build

`pnpm build` → tsdown (IIFE, two artifacts; `client.js` is minified, the artwork chunk is
not).  `pnpm dev` adds `--watch`.

### Performance

`pnpm perf` runs `perf/` (node, injected clock and canvas, the REAL `src/` modules) — the only
honest way to argue about this plugin's cost, since wakeups, reducer calls, real redraws,
allocations and resident bytes are invisible in a profiler on a fast machine.  Two rules: it
never writes into `src/`, and any optimisation landing in `src/` shows up in the table.

### Edit cycle

`src/` → rebuild → refresh.  `cordis.patch.yml` / `package.json` → reinstall bundle.

### Adding a skin

1. Add its `Artwork` to `src/skin/catalog.ts`.
2. Add its name to `BUILTIN_SKINS` in `registry.ts`.
3. Add `settings.skin.<name>` to both locale files (`src/labels/en.ts`, `zh.ts`).
4. `pnpm build`, run `pnpm test` (the artwork gate picks up the new skin automatically), then
   refresh and check it by hand.

### Adding a state

1. **Find the signal first.**  A state without a real fact that reaches it is decoration.
   `test/facts.test.ts` asserts that every state is reachable from a constructed fact
   combination, so a state you add without a signal fails the suite.
2. Add `PetState` to `vocabulary.ts`, plus `STATES` and `STATE_NAMES`.
3. Add a `deriveState` branch in `facts.ts` (and, if it is a tool category, a row in
   `tool-catalog.ts`).
4. Add copy directly to `src/labels/lines/zh.ts` and `en.ts` (same keys), wire the ids into
   `src/behavior/line-pools.ts`, and tag any new action in `src/skin/tones.ts`.
5. Give it artwork: assign actions in `src/skin/catalog.ts`'s state table (every action
   must belong to at least one state, and every state to at least one action —
   `test/artwork.test.ts` enforces both); tag any new action in `src/skin/tones.ts`; add the
   `settings.hint.<state>` key and the status label to both locales.  (`library.assign`
   refuses an unknown state name, so a typo cannot mint a phantom state row.)
6. `pnpm test` (the copy contract, the truth table and the tone coverage all re-check), then
   `pnpm build` and exercise it by hand.

---

## Testing

`pnpm test` runs the whole gate — nineteen files, 232 tests, all green in ~0.8 s; plain `node --test` with type stripping, no browser, no test framework, no extra dependency:

```bash
pnpm typecheck   # tsc --noEmit (src AND test)
pnpm test        # node --experimental-strip-types --test test/*.test.ts
pnpm check       # both
pnpm perf        # the measurement harness (perf/), not a gate
pnpm build       # then refresh the DSH web GUI
```

What it covers, in the order the old suite used to cost the most:

- **the state truth table** (`facts.test.ts`): all 22 states reachable from a constructed
  fact combination, the priority order, and the shape guards around DSH's undocumented
  objects (`toPendingFact` / `toRunningTools` / `toStreamKind` / `detectEdges`);
- **the copy contract** (`labels.test.ts`, `lines.test.ts`): zh/en key symmetry, the pool ↔
  dictionary bijection, no unreachable entry, no unfillable placeholder, and the rule that
  **every line still reads with every variable missing**;
- **the pool structure** (`pools.test.ts`): sequences contiguous `1..of` with one tone,
  every fact-edge name has a pool, no duplicate ids, no unreachable self-bridge;
- **the discourse engine** (`discourse.test.ts`): no blank beat in any state, every drawn
  id belongs to a pool, the recency window and its least-recently-used fallback, sequence
  completion across a murmur, event priority, the mood counter, reduced motion;
- **the artwork** (`artwork.test.ts`): `skin/validate.ts` over the whole catalog, tone
  coverage, no orphan action, resolution totality and memoization, the registry's
  refuse-to-half-install rule, and the Resident window's trim (measured over every frame:
  how many actions lose how many pixels — the status bar may trim prop fringe, never more);
- **the wardrobe** (`skin.test.ts`): the pixel codec, the geometry pins, the assignment
  sanitizer, the library rules, storage identity and the refused-write path;
- **the player and the line box** (`player.test.ts`, `scroll.test.ts`): the pure tick
  reducer, the rotation policy, and `planScroll`'s endpoint pinned to exactly what the CSS
  expression computes;
- **the popup pet's care** (`care.test.ts`): the linear decay (never negative, never NaN, a
  future anchor rejected), the sanitizer over every shape of garbage, `bump`'s clamps, and
  the eating ids pinned against the frozen catalog;
- **the walk** (`roam.test.ts`): she never leaves the walkable range — under NaN, Infinity,
  out-of-range and 60 real pseudo-random seeds — the state machine really starts, turns to
  face, arrives and rests (both directions), `dt` is frame-rate independent and clamped, a
  clock jump stops her in place instead of teleporting, and the walk ids are pinned against
  the frozen catalog;
- **the game** (`game.test.ts`, `game-driver.test.ts`): the jump really leaves the ground and
  really lands, obstacles enter from off-screen and keep moving left, the speed caps, a crash
  freezes the world and refuses a restart for `restartGuardMs`, a graze does not count as a
  hit, 30 fps and 120 fps land within half a pixel of each other, a 10-second clock gap does
  not teleport an obstacle, one seed reproduces one run exactly, and the high score only ever
  climbs.  **Both invariants are derived, not felt**: the spacing one (a landing always leaves
  time for the next jump, at every speed) and `passMargin` — for every obstacle kind at
  `speed0` AND `speedMax`, "time above it" minus "time to pass it" must stay positive with
  ≥150 ms to spare.  That second assertion is **mutation-checked**: restoring the old
  `gravity 760 / jumpV 172 / playerW 20 / speed0 46` turns it red with `small@46 … -110ms`,
  which is exactly the bug the user hit ("跳不过去").  The player's own box is reconciled
  against `GAME.playerW/playerH` (within 1 px), each pose's feet are pinned to the floor line
  and the apex to inside the canvas.  The driver is measured in **pixels**: a ×4 backing
  store, her and the score really in the buffer, one key doing start/jump/restart, `onBest`
  firing exactly once, and the gap not moving anything;

- **the deadline clock** (`clock.test.ts`): parity against a 1 ms reference and against the old
  every-vsync loop (same frames, same order; never earlier than authored, never later than the
  old loop), one wake per real frame change (60 s / 3750 vsyncs → ~400 wakes), `Infinity` does
  not starve, only DUE tickers are called, `wake()` re-arms next frame, a hidden page arms
  nothing, resuming catches up in ONE tick, a throwing ticker is parked, `NaN` is not a spin;
- **the surface, in pixels** (`surface.test.ts`): the dirty rectangle is byte-identical to a
  full clear (the test was mutation-checked: it FAILS if the clear is removed), a preview canvas
  stays 1×1 until it paints, a blank skin never allocates, reduced motion paints frame 0;
- **the bitmap budget** (`bitmap.test.ts`): the LRU honours its byte budget, touches update the
  order, a hit does not rebuild, an evicted frame rebuilds identically;
- **the store selectors** (`selection.test.ts`): 300 streamed tokens move nothing the dock
  re-renders on, and `facts`/`tools` keep their identity while their inputs do not;
- **the popup's own mechanics** (`anchor.test.ts`): placement above / flipped below / clamped
  when neither side fits / non-finite measurements never reaching an inline style as `NaN`, and
  `isOutsideTarget` counting the PORTALED panel as inside (or a click on the popup would close it);
- **the host-dependency contract** (`deps.test.ts`): `POPUP_OK` is TRUE on a 0.3.0-rc.4
  primitives table (no `useAnchoredPosition`), TRUE on the older table and TRUE with no
  primitives at all — FALSE only without `createPortal`.  The regression that broke the click.

It is a gate on the *pure* layers — and, since this round, on `platform/surface.ts` and the
scheduler, because both were written as a pure core around an injected clock and canvas.  What
is still browser-only is the *lifecycle*: the real `IntersectionObserver`, the real compositor,
and whether the dock's row height or the Workshop's layout moved — argued in the code, exercised
by hand.

Verification is therefore **suite + build + manual**:

```bash
pnpm typecheck   # tsc --noEmit
pnpm test        # the gate
pnpm build       # then refresh the DSH web GUI
```

### Manual checklist

1. Whale-chan at the far left, bobbing and blinking.  Hover → instant tooltip; focus → ring.
2. Click → **the machine** above the pet, ~146 × 128 CSS px: a green LCD with the two care
   meters, the 32 CSS px body standing on its ground line, the SAME frame the dock is
   playing, the caption (the line's only home), and three keys.  A (or clicking the panel) →
   hearts + a `petted` caption, animated in the popup and in the dock at once; B → the info
   page (the real status + 在演：<动作名>), the
   pet hidden and the key lit; C → the game page; clicking the 饱食 bar → an eating action, a
   candy dropping and the meter jumping — reload and the meter is still where it was (the
   record is persisted), while 心情 slides down over hours, never within one sitting.
   Escape / outside click closes.
3. **C → 游戏**: the LCD turns into a runner **starring her** — she faces RIGHT (the artwork
   faces left; the driver mirrors it), feet on the ground line, legs alternating.  Press Space
   and she jumps **over** a cactus rather than into it; a crash plays the crash pose and the
   screen shows the score and the best.  Press again and it restarts; the best survives a
   reload.  The **panel does not change size** on the flip (the game canvas is the stage's own
   120 × 44), the LCD's green and scanlines still show through, and the pixels are crisp.
   Leave the page and come back: a fresh run, not a resumed one.  While the page is open,
   typing in the composer must NOT make her jump — the jump keys are only swallowed when focus
   is not in a text field.
4. Send message: `think` → `reasoning` → `preparing` → a tool state (`shell` on a command,
   `read` on a file, `search` on grep, `write` on an edit) → `stream` → `done` → `sleep`.
   A stuck step past 45 s flips to `slow` on its own.
5. Settings → skin cards, then 状态/动作 (the 形象 switch is **gone**).  The right column is the
   library alone — **no preview header** — every row a playing 80 px thumbnail.  The 24-row state
   column **scrolls inside its own box**: scroll to the bottom, pick a reaction, and the page must
   not have jumped; divider AND scroll box both reach the bottom (no blank band).
6. 动作 view: picker, 1:1 board, live preview, filmstrip — nothing writes.
7. Change assignment → dock and popup play it.  Reload → it persists.
8. The status bar is **animation only** — no text beside the pet, ever.  She is the WHOLE
   character (`RESIDENT_ZOOM`) in the same 20 CSS px box, so the row height must not change;
   the pill is narrower now.  She fills the frame: the window is the middle 3/5
   (`RESIDENT_CROP`), so she is ~1.67× bigger — her body is never clipped (a prop's edge may be,
   by up to 3.3 CSS px).
9. Open the popup: the caption names the file on a `read`, the command on a `shell`, the pattern
   on a `search`, the seconds on a `slow`, and changes every 7–9.5 s without repeating.  Long
   lines scroll inside the fixed box; the panel does not breathe.  Click the panel: hearts AND
   the caption switch to a `petted` line together.  **Nothing can hide the caption** — there is
   no 关闭台词 switch, and it must not care about any status-bar state.
10. Settings: the two display rows are **gone** (皮肤 cards then 状态/动作 directly); no
   台词位置 / 台词宽度 controls, and stored values for them change nothing.  With VoiceOver on:
    a state change is announced once, rotating lines never.
11. Through several states (read → edit → shell → done): each transition **picks up the
    previous line** (a bridge), and a **sequence** finishes before an unrelated line.  She must
    not repeat a line she used minutes ago.
12. Send a message while she is working: she reacts **immediately** ("收到，排上队了") rather
    than at her next beat — same for approving, answering, a failure, opening/closing the popup.
13. Point her at three or four different files in one turn: the first switch comments on the
    target changing, the fourth on the count — **not** on every subsequent line.
14. Rhythm: mostly 7–9.5 s apart while things change, sometimes two close together; leave one
    state running and the gaps stretch (×1.5, ×2, … ×3 = 21–28.5 s).  A short murmur ("嗯…")
    slips in during a long tool and the thought still finishes.  **No blank beat**: the caption
    never goes blank or shrinks, and the dock's neighbours never shift.
15. **She walks** (popup open, ~15 s): she stands, then travels across the ground line — not
    sliding from the middle — and turns to face the way she goes.  The panel must NOT move (it
    is anchored to the pill, not to her).  Pet her mid-walk: she stops **where she is**, plays
    `petted` there, then carries on from that spot.  Same for 喂食 and B 状态.  Asleep
    (`sleepAfterMs`), she stops patrolling where she stands.  Under `prefers-reduced-motion`
    she never walks — centred, playing the dock's frame.  Reopen the popup: back to the middle
    (per-open, deliberately not stored).
