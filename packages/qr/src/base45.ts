/** Base45 (RFC 9285). Every character is in the QR alphanumeric set. */
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const REV = (() => {
  const t = new Int8Array(128).fill(-1);
  for (let i = 0; i < 45; i++) t[ALPHABET.charCodeAt(i)] = i;
  return t;
})();

export function base45Encode(data: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 1 < data.length; i += 2) {
    let v = (data[i]! << 8) | data[i + 1]!;
    const c = v % 45;
    v = (v - c) / 45;
    const d = v % 45;
    out += ALPHABET[c]! + ALPHABET[d]! + ALPHABET[(v - d) / 45]!;
  }
  if (i < data.length) {
    const v = data[i]!;
    out += ALPHABET[v % 45]! + ALPHABET[Math.floor(v / 45)]!;
  }
  return out;
}

/** Returns null for anything that is not canonical Base45. */
export function base45Decode(text: string): Uint8Array | null {
  const n = text.length;
  if (n % 3 === 1) return null;
  const out = new Uint8Array(Math.floor(n / 3) * 2 + (n % 3 === 2 ? 1 : 0));
  let o = 0;
  const val = (i: number): number => {
    const c = text.charCodeAt(i);
    return c < 128 ? REV[c]! : -1;
  };
  let i = 0;
  for (; i + 2 < n; i += 3) {
    const a = val(i);
    const b = val(i + 1);
    const c = val(i + 2);
    if (a < 0 || b < 0 || c < 0) return null;
    const v = a + b * 45 + c * 2025;
    if (v > 0xffff) return null;
    out[o++] = v >>> 8;
    out[o++] = v & 0xff;
  }
  if (i < n) {
    const a = val(i);
    const b = val(i + 1);
    if (a < 0 || b < 0) return null;
    const v = a + b * 45;
    if (v > 0xff) return null;
    out[o++] = v;
  }
  return out;
}
