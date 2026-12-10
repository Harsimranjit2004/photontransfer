/**
 * Erasure-code definitions for POTP: which source symbols are combined (XORed)
 * to form the encoding symbol with a given ESI. Purely integer / IEEE-754
 * arithmetic so every implementation derives identical symbols.
 *
 *  - ESI <  K : the source symbol itself (all coded transports are systematic)
 *  - ESI >= K : a repair symbol, defined per transport below
 */
import { streamWord, symbolSeed } from "./prng.ts";

export const wordsFor = (bits: number): number => (bits + 31) >>> 5;

/**
 * RLF (random linear fountain over GF(2)): each source symbol is included with
 * probability 1/2. Bit j of the returned bitset selects source symbol j.
 */
export function rlfCoefficients(session: number, block: number, esi: number, K: number, out?: Uint32Array): Uint32Array {
  const W = wordsFor(K);
  const v = out ?? new Uint32Array(W);
  const seed = symbolSeed(session, block, esi);
  let any = 0;
  for (let i = 0; i < W; i++) {
    let w = streamWord(seed, i);
    if (i === W - 1 && (K & 31) !== 0) w &= (1 << (K & 31)) - 1;
    v[i] = w;
    any |= w;
  }
  if (any === 0) {
    const j = esi % K;
    v[j >>> 5] = (1 << (j & 31)) >>> 0;
  }
  return v;
}

/** Cumulative robust-soliton-shaped degree distribution for block size K (index d-1 holds P(deg <= d)). */
const ltCdfCache = new Map<number, Float64Array>();
export function ltDegreeCdf(K: number): Float64Array {
  let cdf = ltCdfCache.get(K);
  if (cdf) return cdf;
  const bitlen = (x: number): number => 32 - Math.clz32(x);
  const S = Math.min(K, Math.max(2, Math.floor((Math.floor(Math.sqrt(K)) * (bitlen(K) + 1)) / 14)));
  const M = Math.max(1, Math.floor(K / S));
  const p = new Float64Array(K);
  let Z = 0;
  for (let d = 1; d <= K; d++) {
    const rho = d === 1 ? 1 / K : 1 / (d * (d - 1));
    let tau = 0;
    if (d < M) tau = S / (K * d);
    else if (d === M) tau = (S * 0.7 * bitlen(2 * S)) / K;
    p[d - 1] = rho + tau;
    Z += rho + tau;
  }
  cdf = new Float64Array(K);
  let acc = 0;
  for (let d = 1; d <= K; d++) {
    acc += p[d - 1]! / Z;
    cdf[d - 1] = acc;
  }
  if (ltCdfCache.size > 64) ltCdfCache.clear();
  ltCdfCache.set(K, cdf);
  return cdf;
}

/** LT repair symbol: degree from the soliton CDF, then that many distinct uniform neighbours. */
export function ltNeighbors(session: number, block: number, esi: number, K: number): number[] {
  const seed = symbolSeed(session, block, esi);
  const cdf = ltDegreeCdf(K);
  const u = streamWord(seed, 0) / 0x1_0000_0000;
  // Binary search for the smallest d with u < cdf[d-1].
  let lo = 0;
  let hi = K - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (u < cdf[mid]!) hi = mid;
    else lo = mid + 1;
  }
  const d = lo + 1;
  const out: number[] = [];
  if (d >= K) {
    for (let i = 0; i < K; i++) out.push(i);
    return out;
  }
  const seen = new Uint32Array(wordsFor(K));
  for (let i = 1; out.length < d; i++) {
    const j = streamWord(seed, i) % K;
    const bit = (1 << (j & 31)) >>> 0;
    if (seen[j >>> 5]! & bit) continue;
    seen[j >>> 5]! |= bit;
    out.push(j);
  }
  return out;
}

export function ltCoefficients(session: number, block: number, esi: number, K: number, out?: Uint32Array): Uint32Array {
  const v = out ?? new Uint32Array(wordsFor(K));
  v.fill(0);
  for (const j of ltNeighbors(session, block, esi, K)) v[j >>> 5]! |= (1 << (j & 31)) >>> 0;
  return v;
}

/** In-place dst ^= src over 32-bit words. */
export function xorWords(dst: Uint32Array, dOff: number, src: Uint32Array, sOff: number, n: number): void {
  let i = 0;
  const n4 = n & ~3;
  for (; i < n4; i += 4) {
    dst[dOff + i]! ^= src[sOff + i]!;
    dst[dOff + i + 1]! ^= src[sOff + i + 1]!;
    dst[dOff + i + 2]! ^= src[sOff + i + 2]!;
    dst[dOff + i + 3]! ^= src[sOff + i + 3]!;
  }
  for (; i < n; i++) dst[dOff + i]! ^= src[sOff + i]!;
}
