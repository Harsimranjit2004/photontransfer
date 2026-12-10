/** YUV4MPEG2 (4:2:0) reader/writer: an uncompressed video format Chrome accepts as a fake camera source. */
import type { GrayImage } from "@photon/qr";

export function y4mHeader(width: number, height: number, fps: number): Uint8Array {
  return new TextEncoder().encode(`YUV4MPEG2 W${width} H${height} F${fps}:1 Ip A1:1 C420jpeg\n`);
}

/** One frame: "FRAME\n", full-range luma plane, then neutral (128) chroma planes. */
export function y4mFrame(img: GrayImage): Uint8Array {
  const { width: w, height: h } = img;
  if (w % 2 || h % 2) throw new Error("Y4M 4:2:0 frames need even dimensions");
  const head = new TextEncoder().encode("FRAME\n");
  const out = new Uint8Array(head.length + w * h + (w * h) / 2);
  out.set(head, 0);
  out.set(img.data, head.length);
  out.fill(128, head.length + w * h);
  return out;
}

export interface Y4mInfo {
  width: number;
  height: number;
  fps: number;
  frames: number;
  frame(i: number): GrayImage;
}

/** Parse a Y4M file held in memory; only the luma plane is used. */
export function parseY4m(buf: Uint8Array): Y4mInfo {
  let nl = buf.indexOf(10);
  if (nl < 0 || nl > 256) throw new Error("not a Y4M file");
  const header = new TextDecoder().decode(buf.subarray(0, nl));
  if (!header.startsWith("YUV4MPEG2")) throw new Error("not a Y4M file");
  const num = (k: string): string | undefined =>
    header
      .split(" ")
      .find((t) => t.startsWith(k))
      ?.slice(1);
  const width = Number(num("W"));
  const height = Number(num("H"));
  const [fn, fd] = (num("F") ?? "30:1").split(":").map(Number);
  const c = num("C") ?? "420jpeg";
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > 64_000_000) {
    throw new Error("bad Y4M dimensions");
  }
  if (!c.startsWith("420") && c !== "mono") throw new Error(`unsupported Y4M colour space ${c}`);
  const frameBytes = c === "mono" ? width * height : (width * height * 3) / 2;
  const offsets: number[] = [];
  let o = nl + 1;
  while (o < buf.length) {
    nl = buf.indexOf(10, o);
    if (nl < 0 || nl + 1 + frameBytes > buf.length) break;
    offsets.push(nl + 1);
    o = nl + 1 + frameBytes;
  }
  return {
    width,
    height,
    fps: fn! / (fd || 1),
    frames: offsets.length,
    frame: (i) => ({ width, height, data: buf.subarray(offsets[i]!, offsets[i]! + width * height) }),
  };
}
