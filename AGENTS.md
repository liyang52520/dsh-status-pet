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
is saying, plus three keys — **A 抚摸 / B 状态 / C 喂食** — that actually do something.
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
| Peek | the click popup — her little machine | the LCD: two care meters, the whole character on a ground line, **the speech line** (the only place it is displayed), the info page, and three keys | the same ONE 128 px drawing on a 160×160 backing, at `LCD_ZOOM` → **32 CSS px of art** |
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
| Dependencies | `react` + seeded `@deepseek-ai/dsh-client-ui-primitives` (guarded; native `title` fallback), both from the web shell |
| Build | **tsdown**, two IIFE builds: `src/index.ts` → `client.js` (**473 kB** minified, gzip ≈127 kB — it was 660 kB / 155 kB before the minifier was switched on for the code artifact), `src/artwork.ts` → `client.artwork.js` (**14.5 MB**, fetched on demand, deliberately NOT minified: it is pure data and minifying it buys nothing) |

---

## File Structure

```
src/
  index.ts / artwork.ts / plugin.ts   entry (thin)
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
    deps.ts            bare-specifier injection (react / primitives)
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
                       as "eating")
    settings/          page.ts, skin-cards.ts,
                       action-panel.ts, action-picker.ts,
                       action-thumb.ts, assignment-list.ts, board.ts, filmstrip.ts,
                       frame-canvas.ts, field.ts, confirm.ts
test/                                    the gate (node --test, no browser, no deps)
  labels.test.ts     zh/en symmetry, pool ↔ dictionary bijection, settings keys
  lines.test.ts      every line reads with every variable missing; the var renderer
  pools.test.ts      sequence integrity, bridge keys, event/topic coverage
  discourse.test.ts  the engine: blank beats, window, LRU fallback, sequences, edges
  facts.test.ts      the 22-state truth table, priority, host shape guards
  artwork.test.ts    validateArtwork over the catalog, tones, resolution, registry
  skin.test.ts       pixel codec, geometry pins, diff sanitizer, library, storage
  player.test.ts     the pure tick reducer and the rotation policy
  scroll.test.ts     planScroll + the spec-equals-CSS pin
  care.test.ts       the popup pet's meters: decay, the sanitizer, the eating ids
                     pinned against the frozen catalog
  roam.test.ts       the walk: bounds under every random source, a real walk that
                     starts/turns/arrives, dt clamping, and the walk ids pinned
                     against the frozen catalog
  clock.test.ts      the deadline clock + three-way parity (a 1 ms reference, the
                     clock, the old every-vsync loop): same frames, same order
  surface.test.ts    the per-canvas driver against a fake canvas that records
                     PIXELS — the dirty rectangle is bit-identical to a full clear
  bitmap.test.ts     the bitmap LRU: budget, LRU order, hits rebuild nothing
  selection.test.ts  the store selectors stay primitive under streamed tokens
```

`perf/` is the **measurement harness** (node only, never built, never writes into `src/`):
`pnpm perf` runs `perf/schedule-bench.ts` against the real `player/` modules with an injected
clock and canvas — wakeups / reducer calls / paints / allocations, old policy vs deadline
policy side by side; `perf/memory-bench.ts` does the same for the catalog, the sprite parse and
the bitmap budget; `perf/README.md` holds the baseline/after table and `perf/run-baseline.sh`
re-runs the baseline from any git ref.

`bench/` and `docs/` were **deleted deliberately** — they had no runtime effect (only
`src/` is built) and they were the copy pipeline.  Three consequences, so nobody is
surprised later:

- **The generator is gone.**  `src/behavior/line-pools.ts`, `src/labels/lines/{zh,en}.ts`
  and `src/skin/tones.ts` still carry a `GENERATED … Do not hand-edit` header, but that
  generator does not exist — those files ARE the source, so edit them directly.  The
  zh/en key sets must stay identical, and `test/labels.test.ts` fails if they drift.
- **The contract is enforced by the suite, not by the pipeline.**  `pnpm test` checks the
  zh/en symmetry, the pool ↔ dictionary bijection, sequence integrity, action-tone
  coverage and "every line still reads with every variable missing".
- **The SPEC baseline and the browser perf lab are gone** with `docs/`/`bench/`; the
  tracked sources are recoverable from git history, the untracked ones are simply gone
  (there is no `.deleted-sources-backup.tar.gz` — it was never committed).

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
  half and its 4× fallback were deleted, from the code (`skin/face.ts`) and from all 424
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

**状态.**  Left column: 24 one-line rows — 22 states then the 2 reactions (name + read-out).  Right column: `StateAssignments` — the library as a checkbox per action, each row a PLAYING thumbnail at `LIVE_ZOOM`, with search + 全选 + 清空.  There is **no header** above it any more: the old one (an 80 px live picture plus the state's name and hint, `headerSource`, with row hover pinning an action) only repeated what the left column already highlighted and pushed the list down; it was deleted, together with its three CSS rules and `settings.previewing`.  A row is one action, so the picture lives where the choice is made.  Display order is two groups (ticked first, then the rest), each in library order; stored order is pure library order so the rotation never shifts.  **One knob, `--status-pet-scroll-h`, on `.status-pet-columns`** (44 vh / 360 px; 38 vh / 300 px once the two columns stack): the right column's library reads it as its `max-height`, the left column's frame reads it as its **floor** (`min-height`) — 24 rows are far taller than the page wants to be, and two separately-written caps drift apart.  The left column's FRAME is a separate element, `align-self:stretch`, so the vertical divider runs the whole column: it is a frame, not the scroller.  The frame's scroller (`.status-pet-state-scroll`) is **absolutely positioned to the frame's edges** (`inset:0 14px 0 0`): that keeps the 24 rows out of the frame's intrinsic height (the row height comes from the right column, so the page never grows) and makes the scroller **fill the column** — its bottom edge IS the library's bottom edge, so no blank band is left under it.  It is deliberately taller than the library: the library has its search row above it, the state list has nothing.  Once the two columns stack, the frame is content-sized again and the scroller returns to normal flow with the knob as its `max-height`.

**动作.**  A picker that searches and selects, a 1:1 pixel board beside the action's live preview (at `LIVE_ZOOM`), and a filmstrip.  Nothing writes — the artwork is authored.

---

## The pet's little machine (the popup)

Click the dock pill and you get her device — in **function**, not in silhouette: a green
LCD, three keys, and pages you can flip.

```
LCD:  [饱食 ▓▓▓░░] [心情 ▓▓▓▓░]        ← the two meters, always on top
      ┌ 宠物页 ───────────────┐
      │   鲸鱼娘 站在地面上      │        ← the whole character at LCD_ZOOM = 32 CSS px of art
      ├ 信息页（B）───────────┤
      │ 正在改文件…            │        ← props.status — the TRUTH
      │ 在演：写代码           │        ← the action the dock says is playing
      └──────────────────────┘
      那句台词（固定宽度，长句在框里滚）
[ A 抚摸 ]   [ B 状态 ]   [ C 喂食 ]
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

**C 喂食** plays a real eating action out of her own library (`chi-*`, chosen by
`pickEatAction`; `null` when a skin has none, in which case only the meter moves), drops a
pixel candy on the screen and raises the tummy.  It is the one moment the LCD stops mirroring
the dock — 2.2 s (`FEED_MS`, paired with the candy's keyframe) and the take goes straight
back — and the other moment is **walking**, below.

**Walking (真正意义上的动).**  Until now the popup played in-place animation: the body moved in
its canvas, the body never moved on the screen, and the dotted ground line was scenery.  Now she
crosses it.  The split is the same one the rest of the codebase uses:

- `behavior/roam.ts` is the **pure policy**: a `rest → walk → rest` state machine over a
  position measured as *px from the left end of the walkable range*, where that range is
  `stage width − pet width` and so `0 / span/2 / span` are exactly flush-left / centred /
  flush-right (the stage is a centred flex — the two coordinate systems must agree or she
  starts half a screen off).  A walk picks a target ≥ `minTravelPx` away, faces the way it
  goes, and ends by *arriving* (the step length clamps onto the target — she never overshoots)
  or by its deadline, which is `travel time × [1.12, 1.47]` so arriving is the normal case.
  `dt` comes from the previous tick rather than a fixed 16.7 ms, capped at `maxStepMs`, so a
  dropped frame or a tab returning from the background cannot teleport her.
- `platform/roam.ts` is the **driver**: one `addTicker` on the shared clock, `translateX` of a
  rounded px on the layer it owns, and a write only when that px or the facing actually
  changes.  The range is measured once at mount and re-measured through a guarded
  `ResizeObserver` — a layout read per frame is exactly what `surface.ts` avoids.  Its two
  pauses are `hold` (frozen **where she stands** — not re-centred, which would look worse than
  not moving) and the shared reduced-motion ref (never walks at all).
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

**The two meters are the pet's own condition** (`view/dock/care.ts` — pure except for the two
writes).  Each is stored as **a level plus the instant it was recorded**
(`care.full/fullAt/joy/joyAt`), so the current value is a linear decay to 0 over its window
(6 h / 4 h) and **no timer has to run for it to be right**.  A future timestamp is dropped by
the sanitizer rather than trusted (it would decay to a negative), feeding is `+34`, petting
`+22`, and the never-touched default is `CARE.start` with no anchor — no decay, and she is
not reported hungry before you have ever fed her.  `test/care.test.ts` covers the decay and
the sanitizer, and pins the eating ids against the frozen catalog.

**Geometry.**  The panel keeps the width it always had: the SCREEN *is* the fixed-width line
box plus a 5 px bevel, and the keys stretch to the screen (`align-self:stretch`) — so
`POPUP_LINE_W` is still the single number that decides how wide the anchored panel is.  What
shrank is the pet: `LCD_ZOOM = 1/4` → **32 CSS px of art** — the one drawing, on the one face.
Every overlay (info page, candy,
hearts) is absolutely positioned inside a **fixed-height stage**: the panel is anchored, so a
page flip must not resize it.  Measured 146 × 133 CSS px, against the old 138 × 126 — now
146 × 128, because the caption row went from the dock's old 16 px line-height to the meter
labels' 11 px (the panel is a fixed column, so 5 px off one row is 5 px off the panel).

**The LCD's colours are hard-coded on purpose** — it is a screen, not host chrome, and in a
dark theme that green is the recognisable thing.  Its scanline layer (and the ground line)
are the only decoration; the meters never take a state tint, or "she is hungry" would blur
into "you are blocked".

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

**The dock owns the line, the popup displays it.**  `useLine` runs in `pill.ts` and the
popup is handed the very same string as a prop, so there is one rotation and one source of
truth — but the dock itself draws no text any more (状态栏只留动画), so the caption on the
device is the only reader.  That is why the engine runs **unconditionally**: it used to have
an `active: false` switch (关闭台词) that stopped drawing AND armed no timer, and a caption
that disappears when a status-bar setting changes is not a caption.  Petting in the popup
calls back into the dock (`onPet`), so the animation and the caption still change together.

**The caption box is FIXED width, and long lines scroll inside it.**  A box whose width
followed its text would re-center the whole status bar on every beat (the dock row is a
centered flex), and the popup inherited it because the panel is ANCHORED — it would breathe
the whole device.  `view/line-scroll.ts` owns it: `planScroll` (pure: whether to scroll, how
long one pass takes) plus `useLineScroll` (measure `run.scrollWidth` vs the box, hand the run a
duration).  **Where it lands is NOT a JS number**: the keyframe ends at
`translateX(min(0px, calc(var(--status-pet-line-w) - 100%)))` — "the text's right edge against
the box's right edge" — computed by the browser from the real layout, because a JS-computed
shift cannot be re-aimed mid-animation (changing it swaps the target value and stalls or jerks
the pass).  The run's `key` is `text + geometry + measured duration`, so a new line remounts it
and the pass starts at the left edge at its final speed; **one pass only** (filled at the tail),
because a line that is not changing must never replay itself, and no `ResizeObserver` /
`fonts.ready` re-measure — that is the "swap the target mid-animation" hazard.  Reduced motion
falls back to an ellipsis inside the same fixed box.  The caption's size is **9 px / 11 px**,
paired with the screen's own meter labels (`.status-pet-tama-meter-label`): it is one small line
ON THE DEVICE.  Change one of those two numbers and look at the other.

**How wide that box is is NOT a user setting.**  It used to be — 窄 / 中 / 宽
(`dockLineWidth`) next to a 关闭 / 左侧 / 右侧 placement (`dockText`, `skin/display.ts`).  Both
existed only to place and size text in the STATUS BAR, so when the dock went animation-only
they were deleted outright (the component, the module, the two stored fields, eight label
keys).  The box is now the constant `POPUP_LINE_W` (`theme.ts`, written onto
`.status-pet-popup-title` as `--status-pet-line-w`), never derived from the viewport, the text
or anything a user can move.  An old document that still carries `dockText` / `dockLineWidth`
is simply not read; see §Storage.

**Where the context comes from.**  `seat.ts` folds DSH's real signals into `PetFacts`
(§Status sources above); `deriveState` names the WORK; `context.ts` turns a running
call's `argsRaw` into variables; `renderLine` substitutes them and, when one is missing,
**fills a generic noun in its place** (`VARS_FALLBACK`, zh or en chosen by whether the
TEMPLATE contains Han characters — the component never learns the host's locale).  Every
sentence must still stand when every variable is empty, and `test/lines.test.ts` asserts it
for all ~3,200 × 2 lines.  Shell commands and URLs are also run through `redactSecrets`,
which blanks the value of `--token=x` / `Authorization: Bearer x` / `API_KEY=x` — clipping
length is NOT a privacy measure and the code no longer pretends it is.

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
  transitions, 527 bridges — and a bridge may itself be a 2-line sequence.  (A `from>to`
  key with `from === to` is unreachable: the engine only consults a bridge when the state
  CHANGED.  Two such self-bridges were deleted, and `test/pools.test.ts` now fails if one
  comes back.)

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

**The status bar looks through a 3/5 window, on purpose.**  A 160 px canvas is a 128 px face
plus 16 px of offset headroom on each side, and **no frame in the frozen catalog uses `dx`/`dy`
at all** (0 of 424) — so in a 20 px thumbnail that ring is pure dead space.  `RESIDENT_CROP = 3/5`
therefore clips past it: the canvas element is scaled to 33.33 CSS px and centred inside the
20 px box, which `overflow:hidden` masks (`.status-pet-resident`; a mask, not a second
resample).  Character height goes **11.6 → 19.4 CSS px** (1.67×).

Measured over all 106 actions (`test/artwork.test.ts` gates it): the character herself (plus
anything she holds) stays inside ±48 px of the centre — exactly the window — while **51 of 106
actions lose up to 16 px of a held or orbiting prop** (about 3.3 CSS px on screen).  Going
tighter than ±46 would start cutting her, so 3/5 is the line.  THAT is the trade the user asked
for ("有损但看得清"): it is the one place in this plugin where a big downscale is deliberately
lossy, and the gate fails if a re-bake ever makes it lossier than this.

### The player

- **Pure reducer** (`player/timeline.ts`): `stepPlayback(state, input, out?)` → the frame to draw **plus `nextChangeMs`**: how long the picture is good for.  State-change dwell, hold/re-roll, and lead/follow mirroring are all pure, unit-testable logic.  `out` is a caller-owned result object, so a tick allocates nothing.
  `nextChangeMs` is the **next cycle wrap**: the next frame boundary for a multi-frame animation, the cycle end for a one-frame one (or under reduced motion, where frame 0 is drawn but the rotation still rolls — and a roll *reports the action id*, which the dock turns into the line's tone, so it is not free to freeze).  It deliberately does NOT skip ahead through a hold: `advanceAnimation` only decrements `playsRemaining` when a cycle wrap is actually observed, so sleeping past the intermediate wraps stretches the hold ~2× — a real bug this design caught and rejected.
- **`<PetCanvas>` reads the shared geometry** (`FACE` from `skin/geometry.ts`) instead of re-declaring it, so a canvas' backing store can never disagree with the surface's, and it re-binds when `interactive` flips (the element swaps between a bare `<canvas>` and a `<button><canvas>`).
- **A deadline-driven clock, not a per-frame loop** (`player/scheduler.ts` + the thin `platform/clock.ts` adapter): every ticker answers *"when do you next need me?"* (`Infinity` = not until someone calls `wake()`), and only the tickers whose deadline has PASSED are called.  Deadline within a frame → `requestAnimationFrame` (vsync-aligned); further away → one `setTimeout`; `maxSleepMs = 1000` is a miss-the-wake net, not the rhythm.  A hidden tab arms nothing; becoming visible resumes and catches up in ONE tick (the reducer is time-based, so nothing is lost).
  This is where the plugin goes from "60 wakeups a second, forever" to **one wakeup per real frame change** (measured over 24 states × 60 virtual seconds: 86376 → 3139, −96.4%), and to nothing at all while a canvas cannot draw.  A ticker that registers during a frame does not arm a second one; one that throws is reported once and parked.
- **Visibility gate** (`platform/visibility.ts`): ONE `IntersectionObserver` for every pet canvas.  The
  Workshop mounts 200+ canvases (106 library rows, the picker, the skin card) and almost
  none are on screen; a canvas outside the viewport **detaches from the clock entirely** — not
  "entered and returned early", never called.  A 320 px warm-up margin means the next row is already
  parsed before it is visible, so scrolling never pays a first-frame parse.  No
  `IntersectionObserver` (an old host) means "always visible" — the exact old behaviour.
- **Surface driver** (`platform/surface.ts`): the skin is resolved **once per change**, not per frame —
  the change event (a write, the chunk landing, another tab) is the only thing that can move it, so
  the 110 `localStorage` reads *per rAF frame* the Workshop used to pay are gone.  (`readStored()`
  still runs on each React render of the dock/settings — it is an ordinary `getItem` on a small
  string, and it is what makes a cross-tab write visible without an event.)  The resolved state table
  is cached by state name too (the `states` record is built from getters — one Map lookup per tick per
  canvas is not free).  Then: canvas sizing, a dirty check on sprite identity **and** the frame's
  `dx`/`dy` (two frames can share one `Drawing` and still move), a **dirty-rectangle** `clearRect`
  (the previous frame's rectangle and the new one's, not the whole 160×160 — the frozen catalog uses
  no `dx`/`dy` and no `prop`, so the rectangle is exactly the bitmap), and one `drawImage`.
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
  "care": { "full": 89, "fullAt": 0, "joy": 77, "joyAt": 0 } }
```

That is the whole document.  `dockText` / `dockLineWidth` used to live here (the line's
placement and box width); both settings were deleted, they are no longer part of `Stored`,
and nothing looks them up.  They are not actively stripped either — a write merges a patch
into the document rather than rebuilding it — so an old install's JSON may still carry them,
unread and harmless.  The schema version does not move.

`care` is the popup pet's own tummy/mood (level + the instant it was recorded);
`view/dock/care.ts` owns its meaning and its sanitizer, and it can never move the status —
the truth about the agent is the status line, the meters are about her.

The artwork is never stored — only ids.  Writes go through synchronously; the in-memory document is memoized by the raw storage text, and every cache downstream is keyed by object identity.  A foreign payload (an older install's document) is deliberately not interpreted — it reads as an empty store, and the next write replaces it.

---

## Interactions

| Trigger | Reaction |
|---|---|
| Click the dock pill | opens/closes the popup — no `petted` |
| Click anywhere in the popup | `petted` — in the popup AND in the dock, so the line and the caption stay identical |
| Key **A** 抚摸 | the same `petted`, plus the mood meter (`notePetted`) |
| Key **B** 状态 | flips the LCD between the pet page and the info page — pets nothing |
| Key **C** 喂食 | an eating action from her own library + the tummy meter (`noteFed`); pets nothing |
| mouseenter / focus while asleep | `woken` |

The dock is a read-out; the popup is the toy.  Without the popup primitives (`POPUP_OK` = false), the pill keeps `petted` and the whole machine is gone with it.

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

---

## Development

### Build

`pnpm build` → tsdown (IIFE, two artifacts; `client.js` is minified, the artwork chunk is
not).  `pnpm dev` adds `--watch`.

### Performance

`pnpm perf` runs the harness in `perf/` (node, injected clock and canvas, the REAL `src/`
modules).  It is the only honest way to argue about this plugin's cost, because the numbers
that matter are invisible in a profiler on a fast machine: wakeups, reducer calls, real
redraws, allocations, resident bitmap bytes.  Two rules for it: it never writes into `src/`,
and any optimisation landing in `src/` is expected to show up in the table
(`perf/README.md`, "baseline" vs "after").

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

`pnpm test` runs the whole gate — fifteen files, 178 tests, all green in ~0.5 s; plain `node --test` with type stripping, no browser, no test framework, no extra dependency:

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
  the frozen catalog.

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
  re-renders on, and `facts`/`tools` keep their identity while their inputs do not.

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
   pet hidden and the key lit; C → an eating action, a candy dropping and 饱食 jumping —
   reload and the meter is still where it was (the record is persisted), while 心情 slides
   down over hours, never within one sitting.  Escape / outside click closes.
3. Send message: `think` → `reasoning` → `preparing` → a tool state (`shell` on a command,
   `read` on a file, `search` on grep, `write` on an edit) → `stream` → `done` → `sleep`.
   A stuck step past 45 s flips to `slow` on its own.
4. Settings → skin cards, 状态/动作 axis, 状态 opens as two columns.  The 形象 face switch is
   **gone** (a skin has one face), so the cards are followed by 状态/动作 directly.  The right
   column is the library alone — **no preview header above it** — and every row plays its own
   action in an 80 CSS px thumbnail.  The 24-row state column **scrolls inside its own box** (it must not grow with its content): scroll it to the bottom, pick one of the 2 reactions, and the page itself must not have jumped; the vertical divider still reaches the bottom of the right column, **and the scroll box itself reaches it too** — no blank band under the state list while the library beside it runs to the bottom.
5. 动作 view: picker, 1:1 board, live preview, filmstrip — nothing writes.
6. Change assignment → dock and popup play it.  Reload → assignment persists.
7. The status bar is **animation only**: no text beside the pet, ever — not while a tool
   runs, not while a line would have been drawn.  The pet is the WHOLE character now
   (`RESIDENT_ZOOM`), still a 20 CSS px box, so the dock row's height must not change; the
   pill is narrower than it used to be (the line box is gone), and the dock's neighbours
   simply sit closer to her.  Inside that box she fills the frame: the visible window is the
   middle 3/5 of the canvas (`RESIDENT_CROP`), so she is ~1.67× the size she was at the same
   box — her body is never clipped (a prop's outer edge may be, by up to 3.3 CSS px).
8. Open the popup: the caption is a real line — it names the file on a `read`, the command
   on a `shell`, the pattern on a `search`, the seconds on a `slow` — and it changes every
   7–9.5 s, never repeating the previous one.  Long lines scroll inside the fixed box and the
   panel does not breathe.  Then click the panel: hearts AND the caption switch to a `petted`
   line together.  **Nothing can hide the caption**: there is no 关闭台词 switch any more, and
   it must not care about any status-bar state — open the popup, leave it open, and the
   caption stays for the whole session.
9. Settings → the two display rows are **gone** (皮肤 cards then 状态/动作 directly); the
   page has no 台词位置 / 台词宽度 controls and stored values for them change nothing.  With
   VoiceOver on: a state change is announced once (the dock's hidden live region), and
   rotating lines are never spoken.
10. Watch one thing through several states (e.g. read → edit → shell → done): at each
    transition she should say something that **picks up the previous line** (a bridge),
    not something unrelated.
11. Let one state sit: she should finish a **sequence** (2–4 lines reading as one
    thought) before drawing an unrelated line.  Nothing should ever sound like it was
    cut off mid-sentence, and she must not repeat a line she used minutes ago.
12. Send a message while she is working: she should react **immediately** ("收到，排上队了")
    rather than waiting for her next beat.  Same for approving, answering, a failure, and
    opening/closing the popup.
13. Point her at three or four different files in one turn: at the first switch she should
    say something about the target changing, and at the fourth something about the count —
    and she must **not** repeat that comment on every subsequent line.
14. Watch the rhythm: most lines land 7–9.5 s apart **while things are changing**, but
    sometimes two arrive close together; leave one state running and the gaps should
    stretch out (×1.5, ×2, … up to ×3 = 21–28.5 s) instead of tapping along at the same
    cadence for an hour.  While a long tool runs, a short murmur ("嗯…") should slip in
    between real sentences — and the thought should still finish afterwards.
15. **No blank beat**: leave one state running for a few minutes with the popup open — the
    caption never goes blank and never shrinks; every beat that lands is a real line, and the
    dock's neighbours never shift.
16. **She walks** (open the popup and watch for ~15 s): she stands for a few seconds, then
    walks to somewhere else on the LCD — the body actually travels across the ground line,
    it does not slide from the middle, and she turns to face the way she is going (a mirror,
    not a second set of frames).  The panel must NOT move while she does (it is anchored to
    the dock pill, not to her).  Pet her mid-walk: she stops **where she is** and plays the
    `petted` reaction there, then carries on from that spot when it ends — she must not snap
    back to the middle.  Same for C 喂食 and for B 状态.  Send a message and let the agent go
    quiet past `sleepAfterMs`: asleep, she stops patrolling where she stands.  With
    `prefers-reduced-motion` on, she never walks at all — centred, playing the dock's frame.
    Close and reopen the popup: she starts from the middle again (the position is per-open,
    deliberately not stored).
