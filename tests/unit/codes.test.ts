import { describe, expect, it } from "vitest";
import {
  fmix32,
  GaussBlockDecoder,
  ltCoefficients,
  ltDegreeCdf,
  ltNeighbors,
  makePlan,
  PeelBlockDecoder,
  rlfCoefficients,
  Rng,
  SeqBlockDecoder,
  wordsFor,
} from "@photon/core";
import { bytes } from "./helpers.ts";

describe("PRNG", () => {
  it("fmix32 is the MurmurHash3 finalizer", () => {
    expect(fmix32(0)).toBe(0);
    expect(fmix32(1)).toBe(0x514e28b7);
    expect(fmix32(0xdeadbeef)).toBe(0x0de5c6a9);
  });
  it("Rng is deterministic and roughly uniform", () => {
    expect(new Rng(5).bytes(64)).toEqual(new Rng(5).bytes(64));
    const r = new Rng(1);
    let s = 0;
    for (let i = 0; i < 20000; i++) s += r.float();
    expect(s / 20000).toBeGreaterThan(0.48);
    expect(s / 20000).toBeLessThan(0.52);
  });
});

describe("block plan", () => {
  it("covers every symbol exactly once with near-equal blocks", () => {
    for (const [len, T, Kmax] of [
      [0, 10, 4],
      [1, 10, 4],
      [40, 10, 4],
      [41, 10, 4],
      [1000, 7, 16],
      [123456, 987, 1024],
      [5_000_000, 700, 256],
    ] as const) {
      const p = makePlan(len, T, Kmax);
      expect(p.totalSymbols).toBe(Math.ceil(len / T));
      let sum = 0;
      for (let i = 0; i < p.blockCount; i++) {
        expect(p.blockStart[i]).toBe(sum);
        expect(p.blockK[i]!).toBeGreaterThan(0);
        expect(p.blockK[i]!).toBeLessThanOrEqual(Kmax);
        sum += p.blockK[i]!;
      }
      expect(sum).toBe(p.totalSymbols);
      if (p.blockCount > 0) expect(Math.max(...p.blockK) - Math.min(...p.blockK)).toBeLessThanOrEqual(1);
    }
  });
});

describe("RLF coefficients", () => {
  it("are deterministic, masked to K bits, never all-zero and about half dense", () => {
    for (const K of [1, 2, 5, 31, 32, 33, 64, 100, 1024]) {
      let ones = 0;
      for (let esi = K; esi < K + 200; esi++) {
        const a = rlfCoefficients(77, 3, esi, K);
        expect(a).toEqual(rlfCoefficients(77, 3, esi, K));
        expect(a.length).toBe(wordsFor(K));
        if (K & 31) expect(a[a.length - 1]! >>> (K & 31)).toBe(0);
        const pop = a.reduce((s, w) => s + [...w.toString(2)].filter((c) => c === "1").length, 0);
        expect(pop).toBeGreaterThan(0);
        ones += pop;
      }
      if (K >= 64) expect(Math.abs(ones / (200 * K) - 0.5)).toBeLessThan(0.03);
    }
  });
  it("differ across session, block and symbol", () => {
    const a = rlfCoefficients(1, 0, 100, 64);
    expect(rlfCoefficients(2, 0, 100, 64)).not.toEqual(a);
    expect(rlfCoefficients(1, 1, 100, 64)).not.toEqual(a);
    expect(rlfCoefficients(1, 0, 101, 64)).not.toEqual(a);
  });
});

describe("LT code", () => {
  it("degree CDF is a proper distribution", () => {
    for (const K of [1, 2, 10, 100, 1000]) {
      const cdf = ltDegreeCdf(K);
      expect(cdf.length).toBe(K);
      for (let i = 1; i < K; i++) expect(cdf[i]!).toBeGreaterThanOrEqual(cdf[i - 1]!);
      expect(cdf[K - 1]!).toBeCloseTo(1, 9);
    }
  });
  it("neighbours are distinct, in range and deterministic", () => {
    for (const K of [1, 2, 7, 100, 500]) {
      for (let esi = K; esi < K + 300; esi++) {
        const n = ltNeighbors(9, 2, esi, K);
        expect(n.length).toBeGreaterThan(0);
        expect(new Set(n).size).toBe(n.length);
        expect(Math.max(...n)).toBeLessThan(K);
        expect(ltNeighbors(9, 2, esi, K)).toEqual(n);
        const c = ltCoefficients(9, 2, esi, K);
        expect(c.reduce((s, w) => s + [...w.toString(2)].filter((x) => x === "1").length, 0)).toBe(n.length);
      }
    }
  });
});

function encode(src: Uint8Array[], idx: number[]): Uint8Array {
  const out = new Uint8Array(src[0]!.length);
  for (const j of idx) for (let i = 0; i < out.length; i++) out[i]! ^= src[j]![i]!;
  return out;
}
const bitsOf = (v: Uint32Array, K: number): number[] => Array.from({ length: K }, (_, i) => i).filter((i) => (v[i >>> 5]! >>> (i & 31)) & 1);

describe("block decoders", () => {
  const T = 37; // deliberately not a multiple of four
  for (const K of [1, 2, 3, 33, 100]) {
    const src = Array.from({ length: K }, (_, i) => bytes(T, 100 + i));
    const check = (d: { copySymbol: (i: number, out: Uint8Array, o: number, l: number) => void }): void => {
      for (let i = 0; i < K; i++) {
        const out = new Uint8Array(T);
        d.copySymbol(i, out, 0, T);
        expect(out).toEqual(src[i]);
      }
    };
    it(`Gauss decodes K=${K} from repair symbols only`, () => {
      const d = new GaussBlockDecoder(K, T, (esi, k, out) => rlfCoefficients(1, 0, esi, k, out));
      let esi = K;
      let sent = 0;
      while (!d.done) {
        d.add(esi, encode(src, bitsOf(rlfCoefficients(1, 0, esi, K), K)));
        esi++;
        sent++;
        expect(sent).toBeLessThan(K + 60);
      }
      expect(d.progress()).toBe(K);
      check(d);
    });
    it(`Gauss handles duplicates, mixed source/repair and reverse order, K=${K}`, () => {
      const d = new GaussBlockDecoder(K, T, (esi, k, out) => rlfCoefficients(1, 0, esi, k, out));
      const rng = new Rng(K);
      const esis = [...Array.from({ length: K }, (_, i) => i).filter(() => rng.float() < 0.5), ...Array.from({ length: K + 40 }, (_, i) => K + i)].reverse();
      for (const e of esis) {
        const sym = e < K ? src[e]! : encode(src, bitsOf(rlfCoefficients(1, 0, e, K), K));
        const first = d.add(e, sym);
        if (!d.done) expect(d.add(e, sym)).toBe("duplicate");
        expect(["useful", "redundant"]).toContain(first);
        if (d.done) break;
      }
      expect(d.done).toBe(true);
      check(d);
    });
    it(`Peeling decodes K=${K} from LT symbols`, () => {
      const d = new PeelBlockDecoder(K, T, (esi, k) => ltNeighbors(1, 0, esi, k));
      let esi = K;
      while (!d.done) {
        d.add(esi, encode(src, ltNeighbors(1, 0, esi, K)));
        esi++;
        expect(esi).toBeLessThan(K * 12 + 400);
      }
      check(d);
    });
    it(`Sequential needs every symbol, K=${K}`, () => {
      const d = new SeqBlockDecoder(K, T);
      for (let i = K - 1; i >= 0; i--) {
        expect(d.done).toBe(false);
        expect(d.add(i, src[i]!)).toBe("useful");
        expect(d.add(i, src[i]!)).toBe("duplicate");
      }
      expect(d.add(K + 5, src[0]!)).toBe("redundant");
      expect(d.done).toBe(true);
      check(d);
    });
  }
  it("Gauss needs about K+2 dense random symbols (measured over 300 blocks)", () => {
    const K = 64;
    const src = Array.from({ length: K }, (_, i) => bytes(8, i));
    let extra = 0;
    for (let b = 0; b < 300; b++) {
      const d = new GaussBlockDecoder(K, 8, (esi, k, out) => rlfCoefficients(5, b, esi, k, out));
      let n = 0;
      for (let esi = K; !d.done; esi++, n++) d.add(esi, encode(src, bitsOf(rlfCoefficients(5, b, esi, K), K)));
      extra += n - K;
    }
    expect(extra / 300).toBeLessThan(2.2);
  });
  it("peeling decoder caps the symbols it holds", () => {
    const K = 16;
    const d = new PeelBlockDecoder(K, 4, () => [0, 1]); // never resolvable
    for (let e = K; e < K + 10_000; e++) d.add(e, new Uint8Array(4));
    expect(d.pendingCount).toBeLessThanOrEqual(3 * K + 64);
  });
});
