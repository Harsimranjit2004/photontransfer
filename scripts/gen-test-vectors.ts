/**
 * Generates the deterministic golden vectors in test-vectors/vectors.json.
 * An independent POTP implementation should reproduce every value exactly.
 * Run: node scripts/gen-test-vectors.ts   (tests/unit/vectors.test.ts checks the file is current)
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  crc32c,
  createSender,
  fmix32,
  ltDegreeCdf,
  ltNeighbors,
  parsePacket,
  PacketError,
  rlfCoefficients,
  streamWord,
  symbolSeed,
  toHex,
  utf8,
} from "@photon/core";
import { base45Encode, byteCapacity, alnumCapacity, packetCapacity } from "@photon/qr";

export async function buildVectors(): Promise<Record<string, unknown>> {
  const file = new Uint8Array(300);
  for (let i = 0; i < file.length; i++) file[i] = (i * 7 + 13) & 0xff;
  const SESSION = 0x0badc0de;
  const base = {
    name: "vector.bin",
    mime: "application/octet-stream",
    symbolSize: 64,
    maxPacketBytes: 512,
    maxBlockSymbols: 4,
    compression: "none" as const,
    sessionId: SESSION,
    manifestInterval: 4,
  };

  const transfers: Record<string, unknown> = {};
  for (const transport of ["seq", "rlf", "lt"] as const) {
    const s = await createSender(file, { ...base, transport });
    const K0 = s.plan.blockK[0]!;
    transfers[transport] = {
      manifest: toHex(s.manifestPacket),
      blockK: [...s.plan.blockK],
      source_b0_e0: toHex(s.dataPacket(0, 0)),
      source_b1_last: toHex(s.dataPacket(1, s.plan.blockK[1]! - 1)),
      ...(transport === "seq"
        ? {}
        : { repair_b0_K: toHex(s.dataPacket(0, K0)), repair_b0_K1: toHex(s.dataPacket(0, K0 + 1)), repair_b1_1000: toHex(s.dataPacket(1, 1000)) }),
      schedule_first_12: Array.from({ length: 12 }, (_, n) => {
        const f = s.frame(n);
        return f.kind === "manifest" ? "M" : `${f.block}:${f.esi}`;
      }),
    };
  }
  const enc = await createSender(file, {
    ...base,
    transport: "rlf",
    password: "correct horse battery staple",
    kdfIterations: 100_000,
    salt: new Uint8Array(16).map((_, i) => i + 1),
  });
  const deflated = await createSender(utf8("abcabcabc".repeat(100)), {
    ...base,
    transport: "rlf",
    compression: "deflate",
    name: "text.txt",
    mime: "text/plain",
  });

  const good = (transfers.rlf as { source_b0_e0: string }).source_b0_e0;
  const mutate = (hex: string, at: number, to: string): string => hex.slice(0, at * 2) + to + hex.slice(at * 2 + 2);
  const invalid = [
    { name: "bad magic", hex: mutate(good, 0, "51") },
    { name: "unsupported version 2", hex: mutate(good, 1, "21") },
    { name: "corrupted payload byte (CRC mismatch)", hex: mutate(good, 20, good.slice(40, 42) === "00" ? "01" : "00") },
    { name: "truncated", hex: good.slice(0, 16) },
    { name: "empty", hex: "" },
  ].map((v) => {
    let code = "accepted";
    try {
      parsePacket(Uint8Array.from(v.hex.match(/../g)?.map((h) => parseInt(h, 16)) ?? []));
    } catch (e) {
      code = e instanceof PacketError ? e.code : "error";
    }
    return { ...v, expect: code };
  });

  return {
    description: "POTP v1 golden test vectors. All integers big-endian; hex strings are whole packets including the CRC-32C trailer.",
    input: { fileHex: toHex(file), sessionId: "0badc0de", symbolSize: 64, maxBlockSymbols: 4, manifestInterval: 4 },
    primitives: {
      crc32c_123456789: crc32c(utf8("123456789")).toString(16),
      fmix32: [0, 1, 0xdeadbeef].map((x) => [x, fmix32(x)]),
      symbolSeed_session_block1_esi7: symbolSeed(SESSION, 1, 7),
      streamWords_seed42: [0, 1, 2].map((i) => streamWord(42, i)),
      rlfCoefficients_block0_esi4_K4: [...rlfCoefficients(SESSION, 0, 4, 4)],
      rlfCoefficients_block0_esi100_K70: [...rlfCoefficients(SESSION, 0, 100, 70)],
      ltDegreeCdf_K8: [...ltDegreeCdf(8)],
      ltNeighbors_block0_esi8to15_K8: Array.from({ length: 8 }, (_, i) => ltNeighbors(SESSION, 0, 8 + i, 8)),
      base45: [
        ["AB", base45Encode(utf8("AB"))],
        ["Hello!!", base45Encode(utf8("Hello!!"))],
        ["base-45", base45Encode(utf8("base-45"))],
      ],
      qrCapacity: [
        [1, "L"],
        [20, "L"],
        [22, "L"],
        [32, "L"],
        [40, "L"],
        [12, "M"],
        [40, "H"],
      ].map(([v, e]) => ({
        version: v,
        ecc: e,
        bytes: byteCapacity(v as number, e as "L"),
        alnum: alnumCapacity(v as number, e as "L"),
        potpBinary: packetCapacity(v as number, e as "L", "binary"),
        potpBase45: packetCapacity(v as number, e as "L", "base45"),
      })),
    },
    transfers,
    encrypted: {
      password: "correct horse battery staple",
      kdfIterations: 100000,
      saltHex: "0102030405060708090a0b0c0d0e0f10",
      manifest: toHex(enc.manifestPacket),
      source_b0_e0: toHex(enc.dataPacket(0, 0)),
      transferLength: enc.manifest.transferLength,
    },
    compressed: {
      inputText: "abcabcabc x100",
      manifest: toHex(deflated.manifestPacket),
      transferLength: deflated.manifest.transferLength,
      source_b0_e0: toHex(deflated.dataPacket(0, 0)),
    },
    invalid,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = join(import.meta.dirname, "../test-vectors/vectors.json");
  writeFileSync(out, JSON.stringify(await buildVectors(), null, 2) + "\n");
  console.log("wrote", out);
}
