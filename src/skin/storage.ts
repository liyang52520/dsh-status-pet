// Persistence: the one JSON document in localStorage.
//
//   { "v": 1,                       this schema
//     "skin": "whale-chan",         which built-in is active
//     "assignments": { … },         per-skin assignment diff (skin/overrides.ts)
//     "care": { … },                the popup pet's own tummy/mood (view/dock/care.ts)
//     "game": { "best": 42 } }      the little dino game's high score (game/engine.ts)
//
// What the user owns is therefore: WHICH skin, WHICH of that skin's own actions each
// state plays, and how well the pet itself is doing.  A document an older install
// wrote may still carry `dockText` / `dockLineWidth` — the line's placement and box
// width, two settings that no longer exist (the status bar is animation only and the
// popup's caption is not configurable).  They are simply not part of `Stored` any
// more: never read, never written — they just sit in the JSON untouched, because a
// write merges a patch into the document instead of rebuilding it.  Harmless by
// construction: nothing looks them up.
//
// That is ALL of it.  The artwork is authored data and is never stored: it ships
// as its own lazily-loaded chunk.  What a user owns is WHICH of a skin's own
// actions each state plays — a handful of ids — so the payload is a few hundred
// bytes and every write goes straight through to localStorage.  There is no
// in-memory document to protect, no coalescing window and nothing to flush on
// `pagehide`.
//
// A payload that is NOT this schema is deliberately not interpreted: an older
// install's document described a different model, and guessing at foreign data
// would be worse than starting from the defaults.  Reading such a payload yields
// an empty store, and the next write replaces it.
//
// The in-memory copy still matters: `readStored` memoizes the parse by the raw
// TEXT, so every downstream cache can be keyed by store object identity — a
// write of ours (or another tab's) is noticed exactly once.

/** Schema version of the persisted JSON. */
export const SCHEMA = 1;
export const KEY = 'status-pet:skin';
export const CHANGE_EVENT = 'status-pet:skin-changed';

export interface Stored {
  v?: number;
  skin?: string;
  /** Per-skin assignment diff: `{ 'whale-chan': { tool: ['xie-daima'] } }`. */
  assignments?: Record<string, Record<string, string[]>>;
  /** 弹窗里那只宠物的照顾数据（拓麻歌子机制）：等级 + 记下等级的那一刻。
   *  `{ full, fullAt, joy, joyAt }`，缺项 = 从没照顾过。 语义与清洗都在
   *  view/dock/care.ts —— 那边不 import 这边，靠结构对齐（skin 层不依赖 view 层）。 */
  care?: { full?: number; fullAt?: number; joy?: number; joyAt?: number };
  /** 弹窗里那局小恐龙的记录：最高分。 语义与清洗在 game/engine.ts
   *  (`sanitizeBest`) —— 那边不 import 这边，靠结构对齐（skin 层不依赖 game 层）。 */
  game?: { best?: number };
}

// ── reading ──

let memo: Stored | null = null;
/** The raw text `memo` was parsed from (or written as). */
let memoRaw: string | null | undefined = undefined;

function rawText(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function parse(text: string | null): Stored {
  if (!text) return {};
  try {
    const doc: unknown = JSON.parse(text);
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return {};
    // Anyone else's document: read as empty, never guessed at.
    if ((doc as Stored).v !== SCHEMA) return {};
    return doc as Stored;
  } catch {
    return {};
  }
}

/** The current store document.  Identical storage gives the identical OBJECT,
 *  so callers can memoize on it; a write — ours, or another tab's — is always
 *  noticed. */
export function readStored(): Stored {
  const text = rawText();
  if (memo !== null && text === memoRaw) return memo;
  memoRaw = text;
  memo = parse(text);
  return memo;
}

// ── writing ──

let afterWrite: (() => void) | null = null;

/** Wire the store's reaction to a write (re-resolve + broadcast).  A hook
 *  instead of an import, so persistence and the live wardrobe stay separate
 *  modules with no dependency between them. */
export function onWrite(fn: () => void): void {
  afterWrite = fn;
}

/** Merge a patch into the store and write it through.  Synchronous for every
 *  reader: the new document is live, the live wardrobe has re-resolved and
 *  subscribers are notified before this returns, and the localStorage snapshot
 *  is already out.  A REFUSED write (quota, private mode) drops the in-memory
 *  document so the next read re-parses what storage actually holds instead of
 *  serving a lie. */
export function writeStored(patch: Partial<Stored>): Stored {
  const next: Stored = { ...readStored(), ...patch, v: SCHEMA };
  memo = next;
  const text = writeRaw(next);
  if (text === null) {
    memo = null;
    memoRaw = undefined;
  } else {
    memoRaw = text;
  }
  if (afterWrite) afterWrite();
  return next;
}

function writeRaw(doc: Stored): string | null {
  let text: string;
  try {
    text = JSON.stringify(doc);
  } catch {
    return null;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(KEY, text);
    }
    return text;
  } catch {
    return null;
  }
}
