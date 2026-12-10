/**
 * Per-block erasure decoders. Each owns a fixed amount of memory decided at
 * construction (K symbols of T bytes plus bookkeeping) and never grows beyond it.
 */
import { wordsFor, xorWords } from "./codes.ts";

export type AddResult = "useful" | "redundant" | "duplicate";

export interface BlockDecoder {
  readonly K: number;
  /** Source symbols currently determined, or (Gauss) rank of the received system. */
  progress(): number;
  readonly done: boolean;
  add(esi: number, payload: Uint8Array): AddResult;
  /** Copy recovered source symbol `i` (valid once `done`) into `out` at `offset`, at most `len` bytes. */
  copySymbol(i: number, out: Uint8Array, offset: number, len: number): void;
}

/** Tracks which ESIs were already seen, with a hard cap on memory. */
class SeenSet {
  private readonly low: Uint32Array;
  private readonly high = new Set<number>();
  private readonly cap: number;
  private readonly K: number;
  constructor(K: number) {
    this.K = K;
    this.low = new Uint32Array(wordsFor(K));
    this.cap = 4 * K + 1024;
  }
  /** Returns true when `esi` was seen before; records it otherwise. */
  check(esi: number): boolean {
    if (esi < this.K) {
      const bit = (1 << (esi & 31)) >>> 0;
      if (this.low[esi >>> 5]! & bit) return true;
      this.low[esi >>> 5]! |= bit;
      return false;
    }
    if (this.high.has(esi)) return true;
    if (this.high.size < this.cap) this.high.add(esi);
    return false;
  }
}

function loadWords(dst: Uint32Array, dOff: number, n: number, payload: Uint8Array): void {
  const bytes = new Uint8Array(dst.buffer, dst.byteOffset + dOff * 4, n * 4);
  bytes.fill(0);
  bytes.set(payload);
}

function storeBytes(src: Uint32Array, sOff: number, out: Uint8Array, offset: number, len: number): void {
  out.set(new Uint8Array(src.buffer, src.byteOffset + sOff * 4, len), offset);
}

/** Baseline: no coding. A block is complete only when every source symbol has arrived. */
export class SeqBlockDecoder implements BlockDecoder {
  readonly K: number;
  private readonly Wt: number;
  private readonly data: Uint32Array;
  private readonly seen: SeenSet;
  private count = 0;
  constructor(K: number, T: number) {
    this.K = K;
    this.Wt = wordsFor(T * 8);
    this.data = new Uint32Array(K * this.Wt);
    this.seen = new SeenSet(K);
  }
  get done(): boolean {
    return this.count === this.K;
  }
  progress(): number {
    return this.count;
  }
  add(esi: number, payload: Uint8Array): AddResult {
    if (esi >= this.K) return "redundant";
    if (this.seen.check(esi)) return "duplicate";
    loadWords(this.data, esi * this.Wt, this.Wt, payload);
    this.count++;
    return "useful";
  }
  copySymbol(i: number, out: Uint8Array, offset: number, len: number): void {
    storeBytes(this.data, i * this.Wt, out, offset, len);
  }
}

export type CoefficientFn = (esi: number, K: number, out: Uint32Array) => Uint32Array;

/**
 * Online Gaussian elimination over GF(2). Works for any linear code: the caller
 * supplies the coefficient vector of each repair ESI. Decoding succeeds exactly
 * when the received vectors reach rank K (maximum-likelihood decoding).
 */
export class GaussBlockDecoder implements BlockDecoder {
  readonly K: number;
  private readonly Wk: number;
  private readonly Wt: number;
  private readonly coef: Uint32Array;
  private readonly data: Uint32Array;
  private readonly has: Uint8Array;
  private readonly seen: SeenSet;
  private readonly tmpCoef: Uint32Array;
  private readonly tmpData: Uint32Array;
  private rank = 0;
  private solved = false;
  private readonly coefFn: CoefficientFn;

  constructor(K: number, T: number, coefFn: CoefficientFn) {
    this.K = K;
    this.Wk = wordsFor(K);
    this.Wt = wordsFor(T * 8);
    this.coef = new Uint32Array(K * this.Wk);
    this.data = new Uint32Array(K * this.Wt);
    this.has = new Uint8Array(K);
    this.seen = new SeenSet(K);
    this.tmpCoef = new Uint32Array(this.Wk);
    this.tmpData = new Uint32Array(this.Wt);
    this.coefFn = coefFn;
  }
  get done(): boolean {
    return this.solved;
  }
  progress(): number {
    return this.rank;
  }

  add(esi: number, payload: Uint8Array): AddResult {
    if (this.solved) return "redundant";
    if (this.seen.check(esi)) return "duplicate";
    const { K, Wk, Wt, coef, data, has } = this;
    if (esi < K && !has[esi]) {
      // Fast path: a source symbol whose pivot slot is free.
      coef[esi * Wk + (esi >>> 5)] = (1 << (esi & 31)) >>> 0;
      loadWords(data, esi * Wt, Wt, payload);
      has[esi] = 1;
      this.rank++;
      if (this.rank === K) this.backSubstitute();
      return "useful";
    }
    const tc = this.tmpCoef;
    const td = this.tmpData;
    if (esi < K) {
      tc.fill(0);
      tc[esi >>> 5] = (1 << (esi & 31)) >>> 0;
    } else {
      this.coefFn(esi, K, tc);
    }
    loadWords(td, 0, Wt, payload);
    for (let w = 0; w < Wk; w++) {
      while (tc[w] !== 0) {
        const c = w * 32 + (31 - Math.clz32(tc[w]! & -tc[w]!));
        if (has[c]) {
          // Pivot rows are zero below their pivot column, so words before `w` are unaffected.
          xorWords(tc, w, coef, c * Wk + w, Wk - w);
          xorWords(td, 0, data, c * Wt, Wt);
        } else {
          coef.set(tc, c * Wk);
          data.set(td, c * Wt);
          has[c] = 1;
          this.rank++;
          if (this.rank === K) this.backSubstitute();
          return "useful";
        }
      }
    }
    return "redundant";
  }

  private backSubstitute(): void {
    const { K, Wk, Wt, coef, data } = this;
    for (let c = K - 1; c >= 0; c--) {
      const row = c * Wk;
      for (let w = c >>> 5; w < Wk; w++) {
        let bits = coef[row + w]!;
        if (w === c >>> 5) bits &= ~((1 << (c & 31)) >>> 0) >>> 0; // skip the pivot itself
        while (bits !== 0) {
          const low = bits & -bits;
          const j = w * 32 + (31 - Math.clz32(low));
          xorWords(data, c * Wt, data, j * Wt, Wt);
          bits = (bits ^ low) >>> 0;
        }
      }
    }
    this.solved = true;
  }

  copySymbol(i: number, out: Uint8Array, offset: number, len: number): void {
    storeBytes(this.data, i * this.Wt, out, offset, len);
  }
}

export type NeighborFn = (esi: number, K: number) => number[];

/**
 * Belief-propagation ("peeling") decoder for sparse codes such as LT. Cheap, but
 * it can stall while a Gauss decoder holding the same symbols would already succeed.
 * When it stalls it simply waits for more symbols; pending symbols are capped.
 */
export class PeelBlockDecoder implements BlockDecoder {
  readonly K: number;
  private readonly Wt: number;
  private readonly data: Uint32Array;
  private readonly decoded: Uint8Array;
  private readonly seen: SeenSet;
  private readonly pending = new Map<number, { rem: number[]; data: Uint32Array }>();
  private readonly adj: number[][];
  private nextId = 0;
  private count = 0;
  private readonly maxPending: number;
  private readonly neighborFn: NeighborFn;

  constructor(K: number, T: number, neighborFn: NeighborFn) {
    this.K = K;
    this.Wt = wordsFor(T * 8);
    this.data = new Uint32Array(K * this.Wt);
    this.decoded = new Uint8Array(K);
    this.seen = new SeenSet(K);
    this.adj = Array.from({ length: K }, () => []);
    this.maxPending = 3 * K + 64;
    this.neighborFn = neighborFn;
  }
  get done(): boolean {
    return this.count === this.K;
  }
  progress(): number {
    return this.count;
  }
  /** Symbols held but not yet resolvable; exposed for the lab visualisation. */
  get pendingCount(): number {
    return this.pending.size;
  }

  add(esi: number, payload: Uint8Array): AddResult {
    if (this.done) return "redundant";
    if (this.seen.check(esi)) return "duplicate";
    const neighbors = esi < this.K ? [esi] : this.neighborFn(esi, this.K);
    const d = new Uint32Array(this.Wt);
    loadWords(d, 0, this.Wt, payload);
    const rem: number[] = [];
    for (const n of neighbors) {
      if (this.decoded[n]) xorWords(d, 0, this.data, n * this.Wt, this.Wt);
      else rem.push(n);
    }
    if (rem.length === 0) return "redundant";
    if (rem.length > 1) {
      if (this.pending.size >= this.maxPending) return "redundant";
      const id = this.nextId++;
      this.pending.set(id, { rem, data: d });
      for (const n of rem) this.adj[n]!.push(id);
      return "useful";
    }
    const queue: Array<{ n: number; data: Uint32Array }> = [{ n: rem[0]!, data: d }];
    while (queue.length > 0) {
      const item = queue.pop()!;
      if (this.decoded[item.n]) continue;
      this.data.set(item.data, item.n * this.Wt);
      this.decoded[item.n] = 1;
      this.count++;
      const list = this.adj[item.n]!;
      this.adj[item.n] = [];
      for (const id of list) {
        const p = this.pending.get(id);
        if (!p) continue;
        xorWords(p.data, 0, this.data, item.n * this.Wt, this.Wt);
        p.rem.splice(p.rem.indexOf(item.n), 1);
        if (p.rem.length <= 1) {
          this.pending.delete(id);
          if (p.rem.length === 1) queue.push({ n: p.rem[0]!, data: p.data });
        }
      }
    }
    return "useful";
  }

  copySymbol(i: number, out: Uint8Array, offset: number, len: number): void {
    storeBytes(this.data, i * this.Wt, out, offset, len);
  }
}
