/** Pixel-exact rasterisation of a QR matrix. Each module is an integer number of pixels. */
import type { QrMatrix } from "./encode.ts";

export interface GrayImage {
  width: number;
  height: number;
  /** One byte per pixel, 0 = black, 255 = white. */
  data: Uint8Array;
}

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Standard quiet zone is four modules on every side. */
export const QUIET_ZONE = 4;

export function rasterize(qr: QrMatrix, scale: number, quiet = QUIET_ZONE): GrayImage {
  const side = (qr.size + 2 * quiet) * scale;
  const data = new Uint8Array(side * side).fill(255);
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (!qr.modules[r * qr.size + c]) continue;
      const y0 = (r + quiet) * scale;
      const x0 = (c + quiet) * scale;
      for (let dy = 0; dy < scale; dy++) data.fill(0, (y0 + dy) * side + x0, (y0 + dy) * side + x0 + scale);
    }
  }
  return { width: side, height: side, data };
}

export function grayToRgba(img: GrayImage): RgbaImage {
  const out = new Uint8ClampedArray(img.width * img.height * 4);
  for (let i = 0, o = 0; i < img.data.length; i++, o += 4) {
    const v = img.data[i]!;
    out[o] = v;
    out[o + 1] = v;
    out[o + 2] = v;
    out[o + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}
