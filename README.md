# Status Pet 🐳

A tiny pixel-art whale maid who lives in the DSH composer dock and shows you
what your agent is doing — sleeping, thinking, running tools, waiting for your
approval, or just being done.  Click her and a little **Tamagotchi** pops up: a
green screen with her body, the line she is saying, three keys (A 抚摸 / B 状态 /
**C 游戏**) is the **complete Super Mario Bros remake** (FullScreenMario, MIT — vendored in
  `vendor/fullscreenmario`): all 32 levels (1-1 … 8-4), Goombas/Koopas/Piranha Plants/Bullet
  Bills/Bowser, Mushrooms/Fire Flowers/Stars/Coins, small/big/fire forms, fireballs, score/
  coins/lives/timer, and all 42 original sound effects/themes.  Opening C expands the panel
  into a centered **560×464** game window (NES 256×232 ×2; wide enough to show LIVES) so the
  character and scenery keep their original proportions.  The engine/maps/sprites are used
  as-is; **the only swap is the player** — Mario is replaced by whale-girl using the active
  skin's own idle/run/jump poses in Mario's original 32×32 / 32×64 box (`src/platform/
  fullscreen-mario.ts`), so changing the skin changes the hero.  Controls: arrows/WASD to
  move, Space/↑/W to jump, Shift/Ctrl to sprint or shoot fire, P to pause, ◀ ▶ ▲ on touch.
  There are **no care meters and no feeding** — petting is the toy's one
  interaction, and it changes nothing but the animation.  She also **walks**: the body travels along the LCD's ground line,
  turns to face the way it goes, and stops where it stands when you pet her or flip the page.
  The popup's sky follows your computer's clock: from 06:00 to 18:00 a pixel sun
  arcs across it, and the other twelve hours hand the same arc to a crescent moon.
  Clouds really pass in front of it: while a cloud crosses the sun or moon, the part
  behind its silhouette is cut out to the same LCD green.

---

## Layers

| Where | Size | What |
|---|---|---|
| Dock pill | 16 CSS px of art | the pet as a pure status read-out |
| Click popup | 32 CSS px of art | the pet's machine: LCD + caption + 3 keys + info page + the game |
| Settings tab | 1:1 / LIVE_ZOOM | skin cards, state ↔ action assignment, the action viewer |

---

## Architecture

```
src/
  behavior/    pure domain: state machine (22 states), the discourse engine
               (sequences, bridges, murmurs, events, topics, mood), i18n context,
               the pool structure, the walk policy, tuning
  game/        hero.ts (whale-girl poses replacing Mario) plus the old partial
               24 fps port (engine.ts/assets.ts/map.ts, kept for tests) and
               the pet-page sky/digits (art.ts, sky.ts) — pure, no DOM
  platform/    fullscreen-mario.ts host adapter for the vendored FullScreenMario
               (32 levels / enemies / items / 42 sounds) and mario-chunk.ts
  vendor/fullscreenmario/  FullScreenMario source, maps, sprites and mp3s (MIT)
  labels/      the two locales: ~3,200 speech lines each + the settings copy
  skin/        artwork model + wardrobe: geometry, pixel codec, library,
               assignment diff, persistence, resolution, built-in catalog (37 MB, packed)
  player/      pure playback: rotation policy, tick reducer, lead/follow channel
  platform/    host adapters: clock (rAF), visibility, raster, bitmaps, roam,
               the game's canvas driver, theme
  view/        React: PetCanvas (the ONE playing element), dock (pill + the
               Tamagotchi popup), settings
test/          the gate: node --test over the pure layers (no browser)
```

One dependency direction: `behavior ← skin ← player ← platform ← view ← entry`.

---

## Quick start

```bash
pnpm build      # → client.js (~500 kB, gzip ≈135 kB) + client.artwork.js (~38 MB)
pnpm typecheck  # tsc --noEmit
pnpm test       # node --test over test/*.test.ts (no browser, no deps)
pnpm check      # typecheck + test
pnpm dev        # build --watch
```

`pnpm test` is the gate for everything that can be checked without a browser:
the zh/en copy contract, "every line still reads with every variable missing",
sequence and bridge integrity, the state truth table, the discourse rhythm, the
artwork's own invariants (via `skin/validate.ts`), the walk, the original-game invariants (schema/original asset dimensions,
24 fps physics values, collision, brick bump sequence, camera, fall reset,
frame-rate independence, and that the driver really paints the original sprites
with whale-girl in Mario's place), the pet-page sky, and the pure playback/scroll maths.  What it cannot see — how she actually moves, how the
game feels under your fingers — is the manual checklist in `AGENTS.md`.

---

## Storage

```json
{ "v": 1, "skin": "whale-chan",
  "assignments": { "whale-chan": { "tool": ["xie-daima"] } },
  "sky": { "since": 1730000000000 } }
```

That is the whole document: which skin, which of its own actions each state plays,
and one timestamp for the popup sky's phase.  The sky
does not keep a timer while the popup is closed — the layer is unmounted — but on the
next open `now - sky.since` is folded into the CSS animations' negative delay, so the
clouds, hills and sun or moon pick up where they *would* have drifted to instead of starting
from the first frame.  (An older install's JSON may still carry `dockText`
/ `dockLineWidth` — the status-bar line's placement and width.  Those two settings were
deleted when the status bar became animation-only; nothing reads them.  A still older
one may carry `care`, the popup pet's tummy/mood: the meters and feeding were removed,
so it is not read either — and not stripped, because a write merges a patch rather
than rebuilding the document.)

The artwork (37 MB of packed pixel data) is never stored — only a handful of action ids.
The diff is written against the authored assignment, so a state the user never
touched keeps following the artwork.

The original game has no score, hearts or run record, so nothing is written under
`game` any more; an older document's unused `game` field is simply left untouched
(and ignored).

---

## License

MIT
