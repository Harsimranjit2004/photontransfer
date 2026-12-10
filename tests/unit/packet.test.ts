import { describe, expect, it } from "vitest";
import {
  bytesEqual,
  crc32c,
  createSender,
  decodeMeta,
  describePacket,
  encodeDataPacket,
  encodeManifest,
  encodeMeta,
  fromHex,
  PacketError,
  parsePacket,
  toHex,
  utf8,
  writeU32,
  type Manifest,
} from "@photon/core";
import { BASE, bytes } from "./helpers.ts";

const code = (raw: Uint8Array): string => {
  try {
    parsePacket(raw);
    return "ok";
  } catch (e) {
    return e instanceof PacketError ? e.code : "other";
  }
};
const reseal = (p: Uint8Array): Uint8Array => {
  writeU32(p, p.length - 4, crc32c(p, 0, p.length - 4));
  return p;
};

describe("CRC-32C", () => {
  it("matches the standard check value", () => expect(crc32c(utf8("123456789"))).toBe(0xe3069283));
  it("is zero-length safe", () => expect(crc32c(new Uint8Array(0))).toBe(0));
});

describe("data packets", () => {
  it("round-trips every header field", () => {
    const payload = bytes(321);
    const raw = encodeDataPacket(0xfedcba98, 65535, 0xffffffff, payload);
    expect(raw.length).toBe(321 + 16);
    const p = parsePacket(raw);
    expect(p.type).toBe("data");
    if (p.type !== "data") return;
    expect(p.data.sessionId).toBe(0xfedcba98);
    expect(p.data.block).toBe(65535);
    expect(p.data.esi).toBe(0xffffffff);
    expect(bytesEqual(p.data.payload, payload)).toBe(true);
  });
  it("rejects every single-bit corruption", () => {
    const raw = encodeDataPacket(7, 1, 2, bytes(40));
    for (let bit = 0; bit < raw.length * 8; bit++) {
      const bad = raw.slice();
      bad[bit >> 3]! ^= 1 << (bit & 7);
      expect(code(bad)).not.toBe("ok");
    }
  });
  it("classifies malformed input", () => {
    const raw = encodeDataPacket(7, 1, 2, bytes(40));
    expect(code(new Uint8Array(0))).toBe("too-short");
    expect(code(raw.subarray(0, 9))).toBe("too-short");
    expect(code(reseal(Uint8Array.from([0x51, ...raw.subarray(1)])))).toBe("bad-magic");
    const v2 = raw.slice();
    v2[1] = 0x21;
    expect(code(reseal(v2))).toBe("unsupported-version");
    const t9 = raw.slice();
    t9[1] = 0x19;
    expect(code(reseal(t9))).toBe("unknown-type");
    expect(code(reseal(raw.slice(0, 16)))).toBe("too-short"); // header + CRC but no payload
    expect(code(encodeDataPacket(1, 0, 0, new Uint8Array(4097)))).toBe("limit");
  });
});

describe("manifest", () => {
  const meta = { originalLength: 1000, sha256: bytes(32), name: "résumé final.pdf", mime: "application/pdf" };
  const good: Omit<Manifest, "version"> = {
    sessionId: 99,
    flags: 0,
    transport: "rlf",
    compression: 0,
    symbolSize: 500,
    maxBlockSymbols: 1024,
    transferLength: 1000,
    metaBytes: encodeMeta(meta),
    extensions: [],
  };

  it("round-trips, including UTF-8 names and extensions", () => {
    const raw = encodeManifest({ ...good, extensions: [{ type: 5, value: utf8("hi") }] });
    const p = parsePacket(raw);
    expect(p.type).toBe("manifest");
    if (p.type !== "manifest") return;
    expect(p.manifest).toMatchObject({ sessionId: 99, transport: "rlf", symbolSize: 500, maxBlockSymbols: 1024, transferLength: 1000 });
    expect(decodeMeta(p.manifest.metaBytes)).toEqual(meta);
    expect(p.manifest.extensions).toEqual([{ type: 5, value: utf8("hi") }]);
  });
  it("supports 48-bit lengths", () => {
    const big = 2 ** 40;
    const raw = encodeManifest({
      ...good,
      symbolSize: 4096,
      maxBlockSymbols: 8192,
      transferLength: big,
      metaBytes: encodeMeta({ ...meta, originalLength: big }),
    });
    const p = parsePacket(raw);
    expect(p.type === "manifest" && p.manifest.transferLength).toBe(big);
  });
  it("refuses invalid field values when encoding", () => {
    const bad = (patch: Partial<Manifest>): void => expect(() => encodeManifest({ ...good, ...patch })).toThrow(PacketError);
    bad({ symbolSize: 0 });
    bad({ symbolSize: 5000 });
    bad({ maxBlockSymbols: 0 });
    bad({ maxBlockSymbols: 9000 });
    bad({ transferLength: -1 });
    bad({ transferLength: 2 ** 41 });
    bad({ flags: 0x80 });
    bad({ flags: 1 }); // compressed flag without a compression algorithm
    bad({ compression: 7 });
    bad({ flags: 2 }); // encrypted flag without KDF parameters
    bad({ metaBytes: new Uint8Array(10) });
    bad({ symbolSize: 1, maxBlockSymbols: 1, transferLength: 70000 }); // more than 65535 blocks
  });
  it("rejects hostile manifests when parsing", () => {
    const raw = encodeManifest(good);
    const mut = (at: number, v: number): string => {
      const b = raw.slice();
      b[at] = v;
      return code(reseal(b));
    };
    expect(mut(7, 9)).toBe("malformed"); // unknown transport
    expect(mut(6, 0x40)).toBe("malformed"); // unknown flag
    expect(mut(9, 0xff)).toBe("malformed"); // symbol size 0xff.. > max
    expect(mut(19, 0xff)).toBe("malformed"); // metadata length overruns packet
    expect(code(reseal(raw.slice(0, 20)))).toBe("too-short");
    // An unknown critical extension must invalidate the manifest; a non-critical one must not.
    expect(code(encodeManifest({ ...good, extensions: [{ type: 0x81, value: new Uint8Array(1) }] }))).toBe("malformed");
    expect(code(encodeManifest({ ...good, extensions: [{ type: 0x7f, value: new Uint8Array(1) }] }))).toBe("ok");
  });
  it("rejects malformed metadata", () => {
    expect(() => decodeMeta(new Uint8Array(5))).toThrow(PacketError);
    const m = encodeMeta(meta);
    m[38] = 200; // name length beyond limit
    expect(() => decodeMeta(m)).toThrow(PacketError);
    const m2 = encodeMeta({ ...meta, name: "abc" });
    m2[39] = 0xff; // invalid UTF-8
    expect(() => decodeMeta(m2)).toThrow(PacketError);
    expect(() => encodeMeta({ ...meta, name: "x".repeat(121) })).toThrow(PacketError);
  });
  it("shortens long names so the manifest fits the frame", async () => {
    const s = await createSender(bytes(10), { ...BASE, name: "a".repeat(300) + ".tar.gz", symbolSize: 96, maxPacketBytes: 112 });
    expect(s.manifestPacket.length).toBeLessThanOrEqual(112);
    const p = parsePacket(s.manifestPacket);
    expect(p.type === "manifest" && decodeMeta(p.manifest.metaBytes).name.endsWith(".gz")).toBe(true);
  });
});

describe("describePacket", () => {
  it("never throws and reports the failure class", () => {
    expect(describePacket(new Uint8Array(3))).toMatchObject({ valid: false, error: "too-short" });
    expect(describePacket(encodeDataPacket(1, 2, 3, bytes(8)))).toMatchObject({ valid: true, type: "DATA", block: 2, esi: 3, payloadLength: 8 });
  });
  it("hex helpers round-trip and validate", () => {
    expect(toHex(fromHex("00 ff:1A"))).toBe("00ff1a");
    expect(() => fromHex("abc")).toThrow();
    expect(() => fromHex("zz")).toThrow();
  });
});
