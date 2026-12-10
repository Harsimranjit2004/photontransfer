/**
 * QR Code (ISO/IEC 18004 Model 2) capacity arithmetic. Table values are the
 * standard's block structure; `tests/qr-capacity.test.ts` checks every
 * version/level against the actual encoder.
 */
export type Ecc = "L" | "M" | "Q" | "H";
export const ECC_LEVELS: readonly Ecc[] = ["L", "M", "Q", "H"];
export type FrameEncoding = "binary" | "base45";

const ECC_CODEWORDS_PER_BLOCK: Record<Ecc, number[]> = {
  L: [
    7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
    30,
  ],
  M: [
    10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
    28,
  ],
  Q: [
    13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
    30,
  ],
  H: [
    17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
    30,
  ],
};
const NUM_BLOCKS: Record<Ecc, number[]> = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};

export const modulesFor = (version: number): number => 17 + 4 * version;

function rawDataModules(v: number): number {
  let r = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    r -= (25 * a - 10) * a - 55;
    if (v >= 7) r -= 36;
  }
  return r;
}

export function dataCodewords(version: number, ecc: Ecc): number {
  return Math.floor(rawDataModules(version) / 8) - ECC_CODEWORDS_PER_BLOCK[ecc][version - 1]! * NUM_BLOCKS[ecc][version - 1]!;
}

/** Bytes of byte-mode data a symbol can hold. */
export function byteCapacity(version: number, ecc: Ecc): number {
  return Math.floor((dataCodewords(version, ecc) * 8 - 4 - (version <= 9 ? 8 : 16)) / 8);
}

/** Characters of alphanumeric-mode data a symbol can hold. */
export function alnumCapacity(version: number, ecc: Ecc): number {
  const bits = dataCodewords(version, ecc) * 8 - 4 - (version <= 9 ? 9 : version <= 26 ? 11 : 13);
  return Math.floor(bits / 11) * 2 + (bits % 11 >= 6 ? 1 : 0);
}

/** Largest POTP packet (bytes) that fits one frame with the given parameters. */
export function packetCapacity(version: number, ecc: Ecc, encoding: FrameEncoding): number {
  if (encoding === "binary") return byteCapacity(version, ecc);
  // One marker character, then Base45: 3 characters per 2 bytes (+2 for an odd trailing byte).
  const chars = alnumCapacity(version, ecc) - 1;
  return Math.floor(chars / 3) * 2 + (chars % 3 === 2 ? 1 : 0);
}

/** Smallest version able to carry `packetBytes`, or null if none can. */
export function versionFor(packetBytes: number, ecc: Ecc, encoding: FrameEncoding): number | null {
  for (let v = 1; v <= 40; v++) if (packetCapacity(v, ecc, encoding) >= packetBytes) return v;
  return null;
}
