import fc from "fast-check";
import { describe, it } from "vitest";
import { bytesEqual, createSender, encodeDataPacket, parsePacket, Receiver, Rng, sanitizeFilename } from "@photon/core";
import { base45Decode, base45Encode } from "@photon/qr";

const transportArb = fc.constantFrom("seq" as const, "rlf" as const, "lt" as const);

describe("properties", () => {
  it("any file, configuration, loss pattern and packet order reconstructs exactly", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 0, maxLength: 6000 }),
        transportArb,
        fc.integer({ min: 1, max: 300 }),
        fc.integer({ min: 1, max: 40 }),
        fc.integer({ min: 2, max: 30 }),
        fc.double({ min: 0, max: 0.6, noNaN: true }),
        fc.integer({ min: 0, max: 2 ** 31 }),
        fc.constantFrom("auto" as const, "none" as const, "deflate" as const),
        fc.boolean(),
        async (file, transport, symbolSize, maxBlockSymbols, manifestInterval, loss, seed, compression, peel) => {
          const s = await createSender(file, {
            name: "p.bin",
            transport,
            symbolSize,
            maxPacketBytes: 600,
            maxBlockSymbols,
            manifestInterval,
            compression,
            sessionId: seed,
          });
          const rx = new Receiver({ ltDecoder: peel ? "peel" : "gauss" });
          const rng = new Rng(seed);
          let window: Uint8Array[] = [];
          const limit = (s.plan.totalSymbols + 10) * 400;
          for (let n = 0; !rx.assembled && n < limit; n++) {
            const f = s.frame(n).bytes.slice();
            if (rng.float() < loss) continue;
            window.push(f);
            if (rng.float() < 0.2) window.push(f); // duplicate
            if (window.length >= 5) {
              // deliver the window in reverse (out of order)
              for (const p of window.reverse()) rx.push(p);
              window = [];
            }
          }
          for (const p of window) rx.push(p);
          if (!rx.assembled) return transport !== "rlf"; // only RLF is required to finish inside this budget
          const out = await rx.finalize();
          return bytesEqual(out.bytes, file);
        },
      ),
      { numRuns: 150, seed: 20261210 },
    );
  });

  it("encryption round-trips for any file and password", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 3000 }),
        fc.string({ minLength: 1, maxLength: 40 }),
        fc.string({ minLength: 1, maxLength: 40 }),
        async (file, pw, other) => {
          const s = await createSender(file, { name: "e.bin", symbolSize: 128, maxPacketBytes: 600, password: pw, kdfIterations: 100_000 });
          const rx = new Receiver();
          for (let n = 0; !rx.assembled; n++) rx.push(s.frame(n).bytes);
          if (other.normalize("NFKC") !== pw.normalize("NFKC") && (await rx.unlock(other))) return false;
          if (!(await rx.unlock(pw))) return false;
          return bytesEqual((await rx.finalize()).bytes, file);
        },
      ),
      { numRuns: 12, seed: 7 },
    );
  });

  it("data packets round-trip for all field values", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 0, max: 65535 }),
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.uint8Array({ minLength: 1, maxLength: 2000 }),
        (session, block, esi, payload) => {
          const p = parsePacket(encodeDataPacket(session, block, esi, payload));
          return p.type === "data" && p.data.sessionId === session && p.data.block === block && p.data.esi === esi && bytesEqual(p.data.payload, payload);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("Base45 round-trips and its decoder rejects non-canonical text without throwing", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 500 }), (b) => bytesEqual(base45Decode(base45Encode(b))!, b)),
      { numRuns: 500 },
    );
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (s) => {
        const d = base45Decode(s);
        return d === null || base45Encode(d) === s;
      }),
      { numRuns: 1000 },
    );
  });

  it("sanitised names are always safe", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400, unit: "binary" }), (name) => {
        const out = sanitizeFilename(name);
        return (
          out.length > 0 &&
          !/[\\/\u0000-\u001f<>:"|?*]/.test(out) &&
          !out.startsWith(".") &&
          !/[. ]$/.test(out) &&
          new TextEncoder().encode(out).length <= 120 &&
          sanitizeFilename(out) === out
        );
      }),
      { numRuns: 2000 },
    );
  });
});
