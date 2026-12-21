import { existsSync, renameSync } from 'node:fs';
import { defineConfig } from 'tsdown';

// Two artifacts, TWO builds — never one code-splitting build:
//
//   client.js          the plugin (code)
//   client.artwork.js  the built-in frames (packed data, re-extractable with
//                      tools/reextract-artwork.mjs from the source preview GIFs)
//                      fetched on demand via the module loader's
//                      require.async('./client.artwork.js')
//
// The client module loader fetches each with a plain <script> tag (a classic
// script, no ESM), so each output must be a self-contained IIFE that
// registers itself via window.__ModuleLoader__.load().  IIFE and code
// splitting cannot be combined, hence one config per artifact.

const shared = {
  format: 'iife' as const,
  outDir: '.',
  clean: false, // outDir is the package root — never clean it
  dts: false, // private bundle, no type consumers
  minify: true,
  sourcemap: false,
  target: 'es2019',
  hooks: {
    // tsdown hardcodes a `.iife` filename suffix; the loader contract expects
    // the artifacts at exactly ./client.js and ./client.artwork.js.
    'build:done': () => {
      for (const name of ['client', 'client.artwork']) {
        if (existsSync(name + '.iife.js')) renameSync(name + '.iife.js', name + '.js');
      }
    },
  },
};

export default defineConfig([
  // The plugin's CODE: minified.  660 kB of mostly labels → the parse/compile a
  // low-end machine pays before the dock can even mount.  Minifying shrinks the
  // shipped bytes (~250 kB expected) and, measured, costs the build ~6 ms.
  { ...shared, name: 'client', entry: { client: 'src/index.ts' } },
  // The artwork CHUNK: deliberately NOT minified.  It is ~37 MB of packed frame
  // data (`CATALOG`, base64 frame sequences + a tiny decoder) already fetched on
  // demand after the first paint — the minifier cannot shrink base64, and
  // running it over 37 MB only makes the build crawl.
  { ...shared, name: 'artwork', entry: { 'client.artwork': 'src/artwork.ts' }, minify: false },
]);
