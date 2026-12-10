/**
 * Fuzz targets: each takes arbitrary bytes and must return normally. Any thrown
 * exception that is not a documented error type, any hang, and any unbounded
 * allocation is a bug.
 */
import { createSender, DecompressionError, describePacket, inflateExact, PacketError, parsePacket, Receiver, Rng, decodeMeta, type Sender } from "@photon/core";
import { base45Decode, unwrapFrame } from "@photon/qr";
import { parseY4m } from "@photon/sim";

export type Target = (input: Uint8Array, rng: Rng) => void | Promise<void>;

let seeds: Sender[] | null = null;
export async function seedSenders(): Promise<Sender[]> {
  if (seeds) return seeds;
  const file = new Rng(1).bytes(3000);
  seeds = [
    await createSender(file, { name: "f.bin", symbolSize: 100, maxPacketBytes: 400, maxBlockSymbols: 8, transport: "rlf", sessionId: 1 }),
    await createSender(file, { name: "f.bin", symbolSize: 100, maxPacketBytes: 400, maxBlockSymbols: 8, transport: "lt", sessionId: 1 }),
    await createSender(file, { name: "f.bin", symbolSize: 100, maxPacketBytes: 400, maxBlockSymbols: 8, transport: "seq", sessionId: 1 }),
    await createSender(new Uint8Array(4000), { name: "z.bin", symbolSize: 100, maxPacketBytes: 400, compression: "deflate", sessionId: 1 }),
    await createSender(file, { name: "e.bin", symbolSize: 100, maxPacketBytes: 400, password: "pw", kdfIterations: 100_000, sessionId: 1 }),
  ];
  return seeds;
}

const expectOnly = (fn: () => void, ...allowed: Array<new (...a: never[]) => Error>): void => {
  try {
    fn();
  } catch (e) {
    if (!allowed.some((A) => e instanceof A)) throw e;
  }
};

export const targets: Record<string, Target> = {
  parsePacket: (input) => {
    expectOnly(() => parsePacket(input), PacketError);
    describePacket(input);
  },
  decodeMeta: (input) => expectOnly(() => decodeMeta(input), PacketError),
  inflate: (input, rng) => expectOnly(() => inflateExact(input, rng.int(5000)), DecompressionError),
  base45: (input) => {
    const text = String.fromCharCode(...input.subarray(0, 4000));
    base45Decode(text);
    unwrapFrame(input, text);
  },
  y4m: (input) => {
    try {
      const v = parseY4m(input);
      for (let i = 0; i < Math.min(v.frames, 3); i++) v.frame(i);
    } catch (e) {
      if (!(e instanceof Error)) throw e;
    }
  },
  /** A receiver fed a hostile mix of raw junk and mutated valid packets must never throw or exceed its limits. */
  receiverSession: async (input, rng) => {
    const senders = await seedSenders();
    const s = senders[rng.int(senders.length)]!;
    const rx = new Receiver({
      ltDecoder: rng.float() < 0.5 ? "peel" : "gauss",
      limits: { maxTransferBytes: 1 << 20, maxFileBytes: 1 << 20, maxPendingPackets: 64 },
    });
    const steps = 40 + rng.int(200);
    for (let i = 0; i < steps; i++) {
      const roll = rng.float();
      let p: Uint8Array;
      if (roll < 0.15) p = input;
      else {
        p = s.frame(rng.int(120)).bytes.slice();
        if (roll < 0.55) {
          // Mutate, then usually repair the CRC so the mutation reaches the logic behind it.
          const flips = 1 + rng.int(4);
          for (let k = 0; k < flips; k++) p[rng.int(p.length)] = rng.int(256);
          if (rng.float() < 0.3) p = p.subarray(0, rng.int(p.length + 1));
          if (rng.float() < 0.8 && p.length >= 4) {
            const { crc32c, writeU32 } = await import("@photon/core");
            p = p.slice();
            writeU32(p, p.length - 4, crc32c(p, 0, p.length - 4));
          }
        }
      }
      const r = rx.push(p);
      if (typeof r.status !== "string") throw new Error("push returned no status");
    }
    const st = rx.status;
    if (st.symbolsRecovered > st.totalSymbols && st.totalSymbols > 0) throw new Error("recovered more symbols than exist");
    if (rx.assembled) {
      try {
        if (st.encrypted) await rx.unlock("pw");
        const out = await rx.finalize();
        if (!out.verified) throw new Error("unverified file returned");
      } catch (e) {
        // Integrity failures are the correct outcome for corrupted sessions; anything else is not.
        if (!["IntegrityError", "Error"].includes((e as Error).name)) throw e;
        if ((e as Error).name === "Error" && !/password required|cannot finalize/.test((e as Error).message)) throw e;
      }
    }
  },
};

/** Structure-aware input generator: random bytes, or a valid packet with random damage. */
export async function makeInput(rng: Rng): Promise<Uint8Array> {
  const senders = await seedSenders();
  const roll = rng.float();
  if (roll < 0.3) return rng.bytes(rng.int(600));
  const base = senders[rng.int(senders.length)]!.frame(rng.int(60)).bytes.slice();
  const n = rng.int(6);
  for (let i = 0; i < n; i++) base[rng.int(base.length)] = rng.int(256);
  if (roll < 0.5) return base.subarray(0, rng.int(base.length + 1));
  return base;
}

export async function runFuzz(name: string, iterations: number, seed: number): Promise<void> {
  const target = targets[name]!;
  const rng = new Rng(seed);
  for (let i = 0; i < iterations; i++) {
    const input = await makeInput(rng);
    try {
      await target(input, rng);
    } catch (e) {
      throw new Error(`fuzz target ${name} failed at iteration ${i} (seed ${seed}): ${(e as Error).stack}\ninput hex: ${Buffer.from(input).toString("hex")}`);
    }
  }
}
