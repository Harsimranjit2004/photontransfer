import { describe, expect, it } from "vitest";
import { bytesEqual, Rng } from "@photon/core";
import {
  alnumCapacity,
  base45Decode,
  base45Encode,
  byteCapacity,
  DEFAULT_DECODER,
  decodeImage,
  ECC_LEVELS,
  encodeFrame,
  FAST_DECODER,
  FrameCapacityError,
  grayToRgba,
  modulesFor,
  packetCapacity,
  PROFILES,
  rasterize,
  symbolSizeFor,
  unwrapFrame,
  validateFrameConfig,
  versionFor,
} from "@photon/qr";

const packet = (n: number, seed = 1): Uint8Array => {
  const p = new Rng(seed).bytes(n);
  p[0] = 0x50;
  return p;
};

describe("Base45", () => {
  it("matches RFC 9285 examples", () => {
    const enc = (s: string): string => base45Encode(new TextEncoder().encode(s));
    expect(enc("AB")).toBe("BB8");
    expect(enc("Hello!!")).toBe("%69 VD92EX0");
    expect(enc("base-45")).toBe("UJCLQE7W581");
    expect(new TextDecoder().decode(base45Decode("QED8WEX0")!)).toBe("ietf!");
  });
  it("rejects invalid input", () => {
    expect(base45Decode("A")).toBeNull(); // impossible length
    expect(base45Decode("ab")).toBeNull(); // lowercase is outside the alphabet
    expect(base45Decode(":::")).toBeNull(); // value 91124 > 65535
    expect(base45Decode("GGW")).toBeNull(); // RFC 9285: 65536 is invalid
    expect(base45Decode("")).toEqual(new Uint8Array(0));
  });
});

describe("capacity tables", () => {
  it("match published QR capacities", () => {
    expect(byteCapacity(1, "L")).toBe(17);
    expect(byteCapacity(20, "L")).toBe(858);
    expect(byteCapacity(20, "M")).toBe(666);
    expect(byteCapacity(40, "L")).toBe(2953);
    expect(byteCapacity(40, "H")).toBe(1273);
    expect(alnumCapacity(1, "L")).toBe(25);
    expect(alnumCapacity(40, "L")).toBe(4296);
    expect(modulesFor(40)).toBe(177);
  });
  it("agree with the real encoder for every version, level and encoding", () => {
    for (const encoding of ["binary", "base45"] as const) {
      for (const ecc of ECC_LEVELS) {
        for (let v = 1; v <= 40; v++) {
          const cap = packetCapacity(v, ecc, encoding);
          if (cap < 1) continue;
          expect(encodeFrame(packet(cap), { ecc, version: v, encoding }).size).toBe(modulesFor(v));
          expect(() => encodeFrame(packet(cap + 1), { ecc, version: v, encoding })).toThrow(FrameCapacityError);
          expect(versionFor(cap, ecc, encoding)).toBeLessThanOrEqual(v);
        }
      }
    }
  });
  it("Base45 framing costs about 3% versus byte mode", () => {
    for (const v of [10, 20, 30, 40]) {
      const ratio = packetCapacity(v, "L", "base45") / packetCapacity(v, "L", "binary");
      expect(ratio).toBeGreaterThan(0.955);
      expect(ratio).toBeLessThan(0.975);
    }
  });
});

describe("QR encode -> image -> decode", () => {
  for (const encoding of ["binary", "base45"] as const) {
    for (const [v, ecc] of [
      [3, "H"],
      [12, "M"],
      [22, "L"],
      [32, "L"],
      [40, "L"],
    ] as const) {
      it(`${encoding} ${v}-${ecc} round-trips arbitrary bytes at 2-4 px per module`, async () => {
        const cap = packetCapacity(v, ecc, encoding);
        for (const scale of [2, 4]) {
          const p = packet(cap, v * scale);
          const found = await decodeImage(grayToRgba(rasterize(encodeFrame(p, { version: v, ecc, encoding }), scale)), FAST_DECODER);
          expect(found.length).toBe(1);
          expect(found[0]!.encoding).toBe(encoding);
          expect(found[0]!.version).toBe(v);
          expect(bytesEqual(found[0]!.packet, p)).toBe(true);
        }
      });
    }
  }
  it("round-trips every byte value, including NUL and bytes above 0x7f", async () => {
    const p = Uint8Array.from({ length: 512 }, (_, i) => (i === 0 ? 0x50 : i & 255));
    const found = await decodeImage(grayToRgba(rasterize(encodeFrame(p, { version: 0, ecc: "L", encoding: "binary" }), 3)), DEFAULT_DECODER);
    expect(bytesEqual(found[0]!.packet, p)).toBe(true);
  });
  it("auto version picks the smallest that fits", () => {
    expect(encodeFrame(packet(10), { version: 0, ecc: "L", encoding: "binary" }).version).toBe(1);
    expect(encodeFrame(packet(859), { version: 0, ecc: "L", encoding: "binary" }).version).toBe(21);
    expect(() => encodeFrame(packet(3000), { version: 0, ecc: "L", encoding: "binary" })).toThrow(FrameCapacityError);
  });
  it("returns nothing for an image without a code", async () => {
    const blank = { width: 200, height: 200, data: new Uint8ClampedArray(200 * 200 * 4).fill(255) };
    expect(await decodeImage(blank, DEFAULT_DECODER)).toEqual([]);
  });
  it("unwrapFrame distinguishes framings and rejects junk", () => {
    expect(unwrapFrame(new Uint8Array(0), "")).toBeNull();
    const txt = ":" + base45Encode(packet(20));
    expect(unwrapFrame(new TextEncoder().encode(txt), txt)!.encoding).toBe("base45");
    expect(unwrapFrame(new TextEncoder().encode(":not base45!"), ":not base45!")).toBeNull();
    expect(unwrapFrame(packet(20), "")!.encoding).toBe("binary");
  });
});

describe("profiles", () => {
  it("are all valid configurations", () => {
    for (const p of Object.values(PROFILES)) {
      expect(validateFrameConfig(p.version, p.ecc, p.encoding, p.fps)).toBeNull();
      expect(symbolSizeFor(p.version, p.ecc, p.encoding)).toBeGreaterThanOrEqual(96);
    }
  });
  it("incompatible settings are rejected with a reason", () => {
    expect(validateFrameConfig(1, "H", "binary", 10)).toMatch(/too little data/);
    expect(validateFrameConfig(41, "L", "binary", 10)).toMatch(/between 1 and 40/);
    expect(validateFrameConfig(20, "L", "binary", 0)).toMatch(/Frame rate/);
    expect(validateFrameConfig(20, "L", "binary", 120)).toMatch(/Frame rate/);
  });
});
