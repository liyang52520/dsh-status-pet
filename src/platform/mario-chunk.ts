// FullScreenMario chunk（client.mario.js）的按需加载器。
//
// 完整的 Super Mario Bros 复刻（源码/32 关地图/像素素材）单独打了一个 1.8 MB 的
// chunk，只在打开 C 游戏页时才加载 —— 不拖慢 dock 首帧，也不进主包。

export interface MarioVendorNamespace {
  FullScreenMario: unknown;
}

export interface MarioVendorModule {
  FullScreenMario: MarioVendorNamespace;
  AudioPlayr?: unknown;
  SOUNDS?: Record<string, string>;
}

type ChunkRequire = {
  async?: (spec: string) => Promise<unknown>;
};

let chunkRequire: ChunkRequire | null = null;
let cached: Promise<MarioVendorModule> | null = null;

export function setMarioChunkRequire(require: (spec: string) => unknown): void {
  chunkRequire = require as ChunkRequire;
}

export function loadMarioChunk(): Promise<MarioVendorModule> {
  if (cached) return cached;
  const async = chunkRequire && chunkRequire.async;
  if (typeof async !== 'function') {
    return Promise.reject(new Error('the module loader has no require.async'));
  }
  cached = async('./client.mario.js')
    .then((mod) => {
      const namespace = (mod as Partial<MarioVendorModule> | null)?.FullScreenMario;
      if (!namespace || typeof namespace !== 'object') {
        throw new Error('the mario chunk carried no FullScreenMario');
      }
      return {
        FullScreenMario: namespace,
        AudioPlayr: (mod as { AudioPlayr?: unknown }).AudioPlayr,
        SOUNDS: (mod as { SOUNDS?: Record<string, string> }).SOUNDS,
      };
    })
    .catch((err: unknown) => {
      cached = null;
      try {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[status-pet] the full Mario chunk did not load', err);
        }
      } catch {
        // no console
      }
      throw err;
    });
  return cached;
}
