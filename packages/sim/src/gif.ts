/**
 * Minimal animated GIF89a writer and reader for two-level (black/white) frames.
 * Used to ship QR animations as a single small file that any image viewer plays.
 * GIF frame delays have 10 ms resolution, so the played rate is rounded.
 */
import type { GrayImage } from "@photon/qr";

class BitWriter {
  private readonly out: number[] = [];
  private acc = 0;
  private n = 0;
  write(code: number, bits: number): void {
    this.acc |= code << this.n;
    this.n += bits;
    while (this.n >= 8) {
      this.out.push(this.acc & 0xff);
      this.acc >>>= 8;
      this.n -= 8;
    }
  }
  finish(): number[] {
    if (this.n > 0) this.out.push(this.acc & 0xff);
    return this.out;
  }
}

function lzw(indices: Uint8Array, minCode: number): number[] {
  const clear = 1 << minCode;
  const end = clear + 1;
  const bw = new BitWriter();
  let size = minCode + 1;
  let next = end + 1;
  let dict = new Map<number, number>();
  bw.write(clear, size);
  let prefix = indices[0]!;
  for (let i = 1; i < indices.length; i++) {
    const c = indices[i]!;
    const key = (prefix << 8) | c;
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
      continue;
    }
    bw.write(prefix, size);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > 1 << size && size < 12) size++;
    } else {
      bw.write(clear, size);
      dict = new Map();
      size = minCode + 1;
      next = end + 1;
    }
    prefix = c;
  }
  bw.write(prefix, size);
  bw.write(end, size);
  return bw.finish();
}

/** Encode frames (all the same size) as a looping animation. Pixels >= 128 become white. */
export function encodeGif(frames: GrayImage[], fps: number): Uint8Array {
  const { width: w, height: h } = frames[0]!;
  const delay = Math.max(2, Math.round(100 / fps));
  const out: number[] = [];
  const u16 = (v: number): void => void out.push(v & 0xff, (v >> 8) & 0xff);
  out.push(...[..."GIF89a"].map((c) => c.charCodeAt(0)));
  u16(w);
  u16(h);
  out.push(0x80, 0, 0); // global colour table with 2 entries
  out.push(0, 0, 0, 255, 255, 255);
  out.push(0x21, 0xff, 0x0b, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0); // loop forever
  for (const f of frames) {
    if (f.width !== w || f.height !== h) throw new RangeError("all GIF frames must have the same size");
    out.push(0x21, 0xf9, 4, 0, delay & 0xff, delay >> 8, 0, 0);
    out.push(0x2c);
    u16(0);
    u16(0);
    u16(w);
    u16(h);
    out.push(0, 2);
    const idx = new Uint8Array(w * h);
    for (let i = 0; i < idx.length; i++) idx[i] = f.data[i]! >= 128 ? 1 : 0;
    const data = lzw(idx, 2);
    for (let i = 0; i < data.length; i += 255) {
      const n = Math.min(255, data.length - i);
      out.push(n);
      for (let j = 0; j < n; j++) out.push(data[i + j]!);
    }
    out.push(0);
  }
  out.push(0x3b);
  return Uint8Array.from(out);
}

/** Decode a GIF written by `encodeGif` (global two-colour table, full-size frames, no interlacing). */
export function decodeGif(buf: Uint8Array): { width: number; height: number; fps: number; frames: GrayImage[] } {
  const sig = String.fromCharCode(...buf.subarray(0, 6));
  if (sig !== "GIF89a" && sig !== "GIF87a") throw new Error("not a GIF file");
  const width = buf[6]! | (buf[7]! << 8);
  const height = buf[8]! | (buf[9]! << 8);
  if (width === 0 || height === 0 || width * height > 64_000_000) throw new Error("unsupported GIF size");
  let p = 13;
  let palette: Uint8Array | null = null;
  if (buf[10]! & 0x80) {
    const n = 3 << ((buf[10]! & 7) + 1);
    palette = buf.subarray(p, p + n);
    p += n;
  }
  const frames: GrayImage[] = [];
  let delay = 10;
  while (p < buf.length) {
    const b = buf[p++]!;
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = buf[p++]!;
      if (label === 0xf9) delay = buf[p + 2]! | (buf[p + 3]! << 8) || 10;
      while (buf[p]! > 0) p += buf[p]! + 1;
      p++;
      continue;
    }
    if (b !== 0x2c) throw new Error("corrupt GIF block");
    const fw = buf[p + 4]! | (buf[p + 5]! << 8);
    const fh = buf[p + 6]! | (buf[p + 7]! << 8);
    const flags = buf[p + 8]!;
    p += 9;
    if (fw !== width || fh !== height || flags & 0x40) throw new Error("unsupported GIF frame layout");
    let pal = palette;
    if (flags & 0x80) {
      const n = 3 << ((flags & 7) + 1);
      pal = buf.subarray(p, p + n);
      p += n;
    }
    if (!pal) throw new Error("GIF has no colour table");
    const minCode = buf[p++]!;
    const chunks: number[] = [];
    while (buf[p]! > 0) {
      for (let i = 1; i <= buf[p]!; i++) chunks.push(buf[p + i]!);
      p += buf[p]! + 1;
    }
    p++;
    const data = new Uint8Array(width * height);
    const clear = 1 << minCode;
    const end = clear + 1;
    const prefix = new Int16Array(4096);
    const suffix = new Uint8Array(4096);
    const stack = new Uint8Array(4097);
    let size = minCode + 1;
    let next = end + 1;
    let acc = 0;
    let bits = 0;
    let ci = 0;
    let prev = -1;
    let o = 0;
    let firstByte = 0;
    while (o < data.length) {
      while (bits < size && ci < chunks.length) {
        acc |= chunks[ci++]! << bits;
        bits += 8;
      }
      if (bits < size) break;
      const code = acc & ((1 << size) - 1);
      acc >>>= size;
      bits -= size;
      if (code === clear) {
        size = minCode + 1;
        next = end + 1;
        prev = -1;
        continue;
      }
      if (code === end) break;
      let cur = code;
      let sp = 0;
      if (prev !== -1 && code >= next) {
        stack[sp++] = firstByte;
        cur = prev;
      }
      while (cur > end) {
        stack[sp++] = suffix[cur]!;
        cur = prefix[cur]!;
      }
      firstByte = cur;
      stack[sp++] = cur;
      while (sp > 0 && o < data.length) data[o++] = pal[stack[--sp]! * 3]!;
      if (prev !== -1 && next < 4096) {
        prefix[next] = prev;
        suffix[next] = firstByte;
        next++;
        if (next >= 1 << size && size < 12) size++;
      }
      prev = code;
    }
    frames.push({ width, height, data });
  }
  return { width, height, fps: 100 / delay, frames };
}
