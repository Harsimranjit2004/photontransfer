import type { GrayImage } from "@photon/qr";
import { PNG } from "pngjs";

export function encodeGrayPng(img: GrayImage): Uint8Array {
  const png = new PNG({ width: img.width, height: img.height, colorType: 0, inputColorType: 0, bitDepth: 8 });
  png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length);
  return PNG.sync.write(png, { colorType: 0, inputColorType: 0 });
}

export function decodePng(bytes: Uint8Array): { width: number; height: number; data: Uint8ClampedArray } {
  const png = PNG.sync.read(Buffer.from(bytes));
  return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length) };
}
