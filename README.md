# Status Pet 🐳

A tiny pixel-art whale maid who lives in the DSH composer dock and shows you
what your agent is doing — sleeping, thinking, running tools, waiting for your
approval, or just being done.  Click her and a little **Tamagotchi** pops up: a
green screen with two care meters, three keys (A 抚摸 / B 状态 / C 喂食) and the
same full-body animation the dock is playing, scaled down to fit the screen.

---

## Layers

| Where | Size | What |
|---|---|---|
| Dock pill | 16 CSS px of art | the pet as a pure status read-out |
| Click popup | 32 CSS px of art | the pet's machine: LCD + care meters + 3 keys + info page |
| Settings tab | 1:1 / LIVE_ZOOM | skin cards, state ↔ action assignment, the action viewer |

---

## Architecture

```
src/
  behavior/    pure domain: state machine (22 states), the discourse engine
               (sequences, bridges, murmurs, events, topics, mood), i18n context,
               the pool structure, tuning
  labels/      the two locales: ~3,200 speech lines each + the settings copy
  skin/        artwork model + wardrobe: geometry, pixel codec, faces, library,
               assignment diff, persistence, resolution, built-in catalog (15 MB)
  player/      pure playback: rotation policy, tick reducer, lead/follow channel
  platform/    host adapters: clock (rAF), visibility, raster, bitmaps, theme
  view/        React: PetCanvas (the ONE playing element), dock (pill + the
               Tamagotchi popup + its pure care module), settings
test/          the gate: node --test over the pure layers (no browser)
```

One dependency direction: `behavior ← skin ← player ← platform ← view ← entry`.

---

## Quick start

```bash
pnpm build      # → client.js (≈648 kB, ≈150 kB gzip) + client.artwork.js (15.6 MB)
pnpm typecheck  # tsc --noEmit
pnpm test       # node --test over test/*.test.ts (no browser, no deps)
pnpm check      # typecheck + test
pnpm dev        # build --watch
```

`pnpm test` is the gate for everything that can be checked without a browser:
the zh/en copy contract, "every line still reads with every variable missing",
sequence and bridge integrity, the state truth table, the discourse rhythm, the
artwork's own invariants (via `skin/validate.ts`) and the pure playback/scroll
maths.  What it cannot see — how she actually moves — is the manual checklist in
`AGENTS.md`.

---

## Storage

```json
{ "v": 1, "skin": "whale-chan",
  "assignments": { "whale-chan": { "tool": ["xie-daima"] } },
  "care": { "full": 89, "fullAt": 1792144943818, "joy": 77, "joyAt": 1792144781551 } }
```

That is the whole document: which skin, which of its own actions each state plays,
and how the pet herself is doing.  (An older install's JSON may still carry `dockText`
/ `dockLineWidth` — the status-bar line's placement and width.  Those two settings were
deleted when the status bar became animation-only; nothing reads them.)

The artwork (15 MB of pixel data) is never stored — only a handful of action ids.
The diff is written against the authored assignment, so a state the user never
touched keeps following the artwork.

`care` is the popup pet's own tummy/mood: a level plus **the instant that level
was recorded**, so it never needs a timer — closing the popup, reloading or
coming back tomorrow all read the same honest number (see `view/dock/care.ts`).
It says nothing about the agent; the truth about the agent is the status line.

---

## License

MIT
