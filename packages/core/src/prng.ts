/**
 * Deterministic, language-independent pseudo-randomness for POTP.
 * Everything is defined on unsigned 32-bit integers so that any language can
 * reproduce the exact same coefficient vectors (see docs/protocol/SPECIFICATION.md §7).
 */

/** MurmurHash3 32-bit finalizer. */
export function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const GOLDEN = 0x9e3779b9;

/** Seed for the symbol identified by (session, block, esi). */
export function symbolSeed(session: number, block: number, esi: number): number {
  let s = fmix32((session ^ 0x50544f50) >>> 0);
  s = fmix32((s + block) >>> 0);
  s = fmix32((s ^ esi) >>> 0);
  return s;
}

/** i-th 32-bit word (i >= 0) of the stream for `seed`. */
export function streamWord(seed: number, i: number): number {
  return fmix32((seed + Math.imul(i + 1, GOLDEN)) >>> 0);
}

/** Small seeded generator for simulations and tests (not used on the wire). */
export class Rng {
  private s: number;
  private i = 0;
  constructor(seed: number) {
    this.s = fmix32(seed >>> 0);
  }
  u32(): number {
    return streamWord(this.s, this.i++);
  }
  /** Uniform in [0, 1). */
  float(): number {
    return this.u32() / 0x1_0000_0000;
  }
  /** Uniform integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.float() * n);
  }
  bytes(n: number): Uint8Array {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i += 4) {
      const w = this.u32();
      out[i] = w & 0xff;
      if (i + 1 < n) out[i + 1] = (w >>> 8) & 0xff;
      if (i + 2 < n) out[i + 2] = (w >>> 16) & 0xff;
      if (i + 3 < n) out[i + 3] = w >>> 24;
    }
    return out;
  }
}
