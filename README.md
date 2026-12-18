# Status Pet 🐳

A tiny pixel-art whale maid who lives in the DSH composer dock and shows you
what your agent is doing — sleeping, thinking, running tools, waiting for your
approval, or just being done.  Click her and a little **Tamagotchi** pops up: a
green screen with two care meters, three keys (A 抚摸 / B 状态 / **C 游戏**) and the
same animation the dock is playing, scaled down to fit the screen.  C is a real
game: a Chrome-dino-style endless runner on the LCD **whose player is her** — the
run/jump/crash poses are cropped out of her own action library (`src/game/hero.ts`),
mirrored to face right, so changing the skin changes the runner.  One key
(Space / ↑ / W, or a tap) starts, jumps and restarts, the cacti come faster as the
score climbs, and your high score survives a reload.  Feeding did not disappear
with that key: the 饱食 bar itself is now the button.  She also **walks**: the body
travels along the LCD's ground line, turns to face the way it goes, and stops where
it stands when you pet her, feed her or flip the page.

---

## Layers

| Where | Size | What |
|---|---|---|
| Dock pill | 16 CSS px of art | the pet as a pure status read-out |
| Click popup | 32 CSS px of art | the pet's machine: LCD + care meters + 3 keys + info page + the game |
| Settings tab | 1:1 / LIVE_ZOOM | skin cards, state ↔ action assignment, the action viewer |

---

## Architecture

```
src/
  behavior/    pure domain: state machine (22 states), the discourse engine
               (sequences, bridges, murmurs, events, topics, mood), i18n context,
               the pool structure, the walk policy, tuning
  game/        the popup's runner, pure: the whole ruleset (jump physics,
               obstacle spacing, collision, score), the scenery art, and hero.ts —
               the PLAYER cropped out of the active skin's own actions — no DOM,
               no clock, no Math.random
  labels/      the two locales: ~3,200 speech lines each + the settings copy
  skin/        artwork model + wardrobe: geometry, pixel codec, library,
               assignment diff, persistence, resolution, built-in catalog (14 MB)
  player/      pure playback: rotation policy, tick reducer, lead/follow channel
  platform/    host adapters: clock (rAF), visibility, raster, bitmaps, roam,
               the game's canvas driver, theme
  view/        React: PetCanvas (the ONE playing element), dock (pill + the
               Tamagotchi popup + its pure care module), settings
test/          the gate: node --test over the pure layers (no browser)
```

One dependency direction: `behavior ← skin ← player ← platform ← view ← entry`.

---

## Quick start

```bash
pnpm build      # → client.js (490 kB, gzip ≈133 kB) + client.artwork.js (14.5 MB)
pnpm typecheck  # tsc --noEmit
pnpm test       # node --test over test/*.test.ts (no browser, no deps)
pnpm check      # typecheck + test
pnpm dev        # build --watch
```

`pnpm test` is the gate for everything that can be checked without a browser:
the zh/en copy contract, "every line still reads with every variable missing",
sequence and bridge integrity, the state truth table, the discourse rhythm, the
artwork's own invariants (via `skin/validate.ts`), the walk, the game's two
**derived** invariants — a landing always leaves time for the next jump, and a
jump that leaves the ground really clears every obstacle at every speed (that one
was negative in an earlier build, which is exactly why the jump felt impossible) —
and the pure playback/scroll maths.  What it cannot see — how she actually moves, how the
game feels under your fingers — is the manual checklist in `AGENTS.md`.

---

## Storage

```json
{ "v": 1, "skin": "whale-chan",
  "assignments": { "whale-chan": { "tool": ["xie-daima"] } },
  "care": { "full": 89, "fullAt": 1792144943818, "joy": 77, "joyAt": 1792144781551 },
  "game": { "best": 42 } }
```

That is the whole document: which skin, which of its own actions each state plays,
how the pet herself is doing, and your best run at the dino game.  (An older install's JSON may still carry `dockText`
/ `dockLineWidth` — the status-bar line's placement and width.  Those two settings were
deleted when the status bar became animation-only; nothing reads them.)

The artwork (14 MB of pixel data) is never stored — only a handful of action ids.
The diff is written against the authored assignment, so a state the user never
touched keeps following the artwork.

`care` is the popup pet's own tummy/mood: a level plus **the instant that level
was recorded**, so it never needs a timer — closing the popup, reloading or
coming back tomorrow all read the same honest number (see `view/dock/care.ts`).
It says nothing about the agent; the truth about the agent is the status line.

`game.best` is the dino runner's high score — written only when a run beats it, so
playing does not write the store on every crash.

---

## License

MIT
