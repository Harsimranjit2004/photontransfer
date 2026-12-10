import { describe, expect, it } from "vitest";
import { zipSync, deflateSync } from "fflate";
import {
  bytesEqual,
  chooseCompression,
  createSender,
  DecompressionError,
  inflateExact,
  IntegrityError,
  Receiver,
  Rng,
  SenderConfigError,
  sha256,
  toHex,
  utf8,
} from "@photon/core";
import { BASE, bytes, transfer } from "./helpers.ts";

const TRANSPORTS = ["seq", "rlf", "lt"] as const;

describe("end-to-end transfer (no loss)", () => {
  const sizes = [0, 1, 199, 200, 201, 400, 1000, 4096, 50_000];
  for (const transport of TRANSPORTS) {
    for (const size of sizes) {
      it(`${transport}: ${size} bytes`, async () => {
        const file = bytes(size, size + 1);
        const r = await transfer(file, { transport, maxBlockSymbols: 32 });
        expect(r.file).not.toBeNull();
        expect(bytesEqual(r.file!.bytes, file)).toBe(true);
        expect(toHex(r.file!.sha256)).toBe(toHex(await sha256(file)));
        // Systematic codes need exactly one pass when nothing is lost.
        expect(r.frames).toBeLessThanOrEqual(r.sender.framesForOnePass);
        expect(r.receiver.status.state).toBe("verified");
      });
    }
  }
  it("a transfer of an empty file completes on the manifest alone", async () => {
    const r = await transfer(new Uint8Array(0));
    expect(r.frames).toBe(1);
    expect(r.file!.bytes.length).toBe(0);
  });
});

describe("loss, reordering, duplication, late join", () => {
  const file = bytes(30_000, 7);
  for (const transport of ["rlf", "lt"] as const) {
    for (const loss of [0.05, 0.2, 0.5, 0.8]) {
      it(`${transport} recovers from ${loss * 100}% random loss`, async () => {
        const rng = new Rng(11);
        const r = await transfer(file, { transport, maxBlockSymbols: 64 }, () => rng.float() >= loss);
        expect(bytesEqual(r.file!.bytes, file)).toBe(true);
      });
    }
    it(`${transport} recovers when the receiver joins late and never sees a source symbol`, async () => {
      const probe = await createSender(file, { ...BASE, transport });
      const skip = probe.framesForOnePass + 5;
      const r = await transfer(file, { transport }, (n) => n >= skip);
      expect(bytesEqual(r.file!.bytes, file)).toBe(true);
      expect(r.frames - skip).toBeLessThan(probe.plan.totalSymbols * (transport === "rlf" ? 1.12 : 1.6) + 30);
    });
    it(`${transport} survives long bursts`, async () => {
      const r = await transfer(file, { transport, maxBlockSymbols: 50 }, (n) => n % 100 >= 60);
      expect(bytesEqual(r.file!.bytes, file)).toBe(true);
    });
  }
  it("sequential baseline eventually completes under loss, but far more slowly than RLF", async () => {
    const a = new Rng(3);
    const b = new Rng(3);
    const seq = await transfer(file, { transport: "seq" }, () => a.float() >= 0.3);
    const rlf = await transfer(file, { transport: "rlf" }, () => b.float() >= 0.3);
    expect(bytesEqual(seq.file!.bytes, file)).toBe(true);
    expect(seq.frames).toBeGreaterThan(rlf.frames * 1.5);
  });
  it("accepts packets in any order with duplicates", async () => {
    const s = await createSender(file, { ...BASE, maxBlockSymbols: 40 });
    const rng = new Rng(2);
    const frames = Array.from({ length: Math.ceil(s.framesForOnePass * 1.2) }, (_, n) => s.frame(n).bytes.slice());
    const stream = [...frames, ...frames.slice(0, 50), ...frames.slice(0, 50)];
    for (let i = stream.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      [stream[i], stream[j]] = [stream[j]!, stream[i]!];
    }
    const rx = new Receiver();
    for (const p of stream) rx.push(p);
    expect(rx.assembled).toBe(true);
    expect(bytesEqual((await rx.finalize()).bytes, file)).toBe(true);
    expect(rx.status.packets.duplicate + rx.status.packets.redundant).toBeGreaterThan(0);
  });
  it("buffers data that arrives before the manifest", async () => {
    const s = await createSender(file, { ...BASE, manifestInterval: 24 });
    const rx = new Receiver();
    for (let n = 1; n < 24; n++) expect(rx.push(s.frame(n).bytes).status).toBe("buffered");
    expect(rx.status.state).toBe("buffering");
    expect(rx.push(s.frame(24).bytes).status).toBe("manifest");
    expect(rx.status.symbolsRecovered).toBe(23);
    expect(rx.status.packets.buffered).toBe(0);
  });
  it("survives periodic capture patterns that would hide a manifest sent on a fixed beat", async () => {
    // A camera slightly slower than the display sees only some residues of the frame index.
    // Model: of every `period` frames, only `keep` specific ones ever arrive.
    const f = bytes(30_000, 5);
    for (const [period, visible] of [
      [2, [1]],
      [3, [1, 2]],
      [4, [1, 2, 3]],
      [4, [1, 3]],
      [5, [2, 3]],
      [6, [1, 5]],
      [8, [3, 4, 5]],
    ] as Array<[number, number[]]>) {
      for (const maxBlockSymbols of [1024, 16]) {
        const s = await createSender(f, { ...BASE, symbolSize: 500, maxBlockSymbols });
        const rx = new Receiver();
        const limit = Math.ceil((s.plan.totalSymbols * period * 1.6) / visible.length) + 8 * period * s.plan.blockCount;
        let n = 0;
        for (; n < limit && !rx.assembled; n++) if (visible.includes(n % period)) rx.push(s.frame(n).bytes);
        expect(rx.assembled, `period ${period}, visible ${visible}, K_max ${maxBlockSymbols}: not done after ${n} frames`).toBe(true);
        expect(bytesEqual((await rx.finalize()).bytes, f)).toBe(true);
      }
    }
  });
  it("still stalls with a composite manifest interval on the matching beat (why the default is prime)", async () => {
    const s = await createSender(bytes(5000, 6), { ...BASE, symbolSize: 500, manifestInterval: 24 });
    const rx = new Receiver();
    for (let n = 0; n < 2000; n++) if (n % 4 !== 0) rx.push(s.frame(n).bytes);
    expect(rx.status.state).toBe("buffering"); // every manifest fell on a hidden frame
    expect(rx.assembled).toBe(false);
  });
  it("meets the acceptance goal: 20% random loss, 40 seeds, within a 1.4x budget", async () => {
    const f = bytes(100 * 1024, 99);
    for (let seed = 0; seed < 40; seed++) {
      const rng = new Rng(seed);
      const s = await createSender(f, { name: "a", symbolSize: 987, sessionId: seed + 1, compression: "none" });
      const rx = new Receiver();
      const budget = Math.ceil(s.framesForOnePass * 1.4);
      let n = 0;
      for (; n < budget && !rx.assembled; n++) {
        const fr = s.frame(n);
        if (rng.float() >= 0.2) rx.push(fr.bytes);
      }
      expect(rx.assembled, `seed ${seed} after ${n} frames`).toBe(true);
      expect(bytesEqual((await rx.finalize()).bytes, f)).toBe(true);
    }
  });
});

describe("compression", () => {
  it("is used when it helps and skipped when it does not", () => {
    const text = utf8("the quick brown fox ".repeat(500));
    expect(chooseCompression(text, "auto").compressed).toBe(true);
    expect(chooseCompression(bytes(10_000), "auto").compressed).toBe(false);
    expect(chooseCompression(text, "none").compressed).toBe(false);
    expect(chooseCompression(bytes(100), "deflate").compressed).toBe(true);
    expect(chooseCompression(new Uint8Array(0), "auto").compressed).toBe(false);
    const zip = zipSync({ "a.bin": bytes(40_000, 3), "b.txt": text });
    expect(chooseCompression(zip, "auto").compressed).toBe(false); // already compressed
    const big = bytes(2 * 1024 * 1024);
    const d = chooseCompression(big, "auto");
    expect(d.compressed).toBe(false);
    expect(d.reason).toMatch(/incompressible/);
  });
  it("round-trips compressible data through the whole pipeline and sends fewer frames", async () => {
    const text = utf8(JSON.stringify(Array.from({ length: 800 }, (_, i) => ({ id: i, name: `row-${i}`, ok: true }))));
    const plain = await transfer(text, { compression: "none" });
    const comp = await transfer(text, { compression: "auto" });
    expect(bytesEqual(comp.file!.bytes, text)).toBe(true);
    expect(comp.sender.stats.compressed).toBe(true);
    expect(comp.frames).toBeLessThan(plain.frames / 2);
  });
  it("inflateExact enforces the declared size (decompression-bomb guard)", () => {
    const bomb = deflateSync(new Uint8Array(5_000_000));
    expect(bomb.length).toBeLessThan(10_000);
    expect(() => inflateExact(bomb, 1000)).toThrow(DecompressionError);
    expect(() => inflateExact(bomb, 5_000_001)).toThrow(DecompressionError);
    expect(inflateExact(bomb, 5_000_000).length).toBe(5_000_000);
    expect(() => inflateExact(bytes(200), 100)).toThrow(DecompressionError);
    expect(inflateExact(deflateSync(new Uint8Array(0)), 0).length).toBe(0);
  });
});

describe("sender configuration", () => {
  it("rejects impossible configurations", async () => {
    await expect(createSender(bytes(10), { ...BASE, manifestInterval: 1 })).rejects.toThrow(SenderConfigError);
    await expect(createSender(bytes(10), { ...BASE, symbolSize: 700, maxPacketBytes: 600 })).rejects.toThrow(SenderConfigError);
    await expect(createSender(bytes(10), { ...BASE, symbolSize: 20, maxPacketBytes: 36 })).rejects.toThrow(SenderConfigError);
    await expect(createSender(bytes(10), { ...BASE, symbolSize: 0 })).rejects.toThrow();
    await expect(createSender(bytes(10), { ...BASE, maxBlockSymbols: 100_000 })).rejects.toThrow(SenderConfigError);
  });
  it("frame(n) is a pure function of n", async () => {
    const s = await createSender(bytes(5000), { ...BASE, sessionId: 5 });
    const a = [3, 40, 7, 41, 3].map((n) => toHex(s.frame(n).bytes));
    expect(a[0]).toBe(a[4]);
    const t = await createSender(bytes(5000), { ...BASE, sessionId: 5 });
    expect([3, 40, 7, 41, 3].map((n) => toHex(t.frame(n).bytes))).toEqual(a);
  });
  it("sanitises names it advertises", async () => {
    const r = await transfer(bytes(10), { name: "../../etc/passwd" });
    expect(r.file!.name).toBe("passwd");
  });
  it("fails closed if recovered data is wrong (integrity is end-to-end)", async () => {
    // A sender whose digest does not match its data models any undetected corruption upstream.
    const file = bytes(3000);
    const s = await createSender(file, BASE);
    const other = await createSender(bytes(3000, 2), { ...BASE, sessionId: s.sessionId });
    const rx = new Receiver();
    rx.push(s.manifestPacket);
    for (let n = 1; !rx.assembled; n++) {
      const f = other.frame(n);
      if (f.kind !== "manifest") rx.push(f.bytes);
    }
    await expect(rx.finalize()).rejects.toThrow(IntegrityError);
    expect(rx.status.state).toBe("failed");
    await expect(rx.finalize()).rejects.toThrow();
  });
});
