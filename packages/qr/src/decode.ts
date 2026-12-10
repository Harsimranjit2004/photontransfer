/**
 * Image -> POTP packet bytes, using ZXing-C++ compiled to WebAssembly.
 * The same code runs in Node (CLI, simulator, tests) and in a browser Web Worker.
 */
import { prepareZXingModule, readBarcodes, type ReaderOptions } from "zxing-wasm/reader";
import { base45Decode } from "./base45.ts";
import { BASE45_MARKER } from "./encode.ts";
import type { RgbaImage } from "./raster.ts";

export interface DecoderOptions {
  /** Spend more time looking (slower, finds harder codes). */
  tryHarder: boolean;
  /** Also try 90/180/270 degree rotations. */
  tryRotate: boolean;
  /** Also try inverted (light-on-dark) symbols. */
  tryInvert: boolean;
  /** Also try downscaled copies of large images. */
  tryDownscale: boolean;
  binarizer: "LocalAverage" | "GlobalHistogram";
}

/** Tuned by benchmarks/micro.ts (decoder options); see docs/research/RESEARCH_REPORT.md. */
export const DEFAULT_DECODER: DecoderOptions = {
  tryHarder: true,
  tryRotate: true,
  tryInvert: false,
  tryDownscale: true,
  binarizer: "LocalAverage",
};

export const FAST_DECODER: DecoderOptions = {
  tryHarder: false,
  tryRotate: false,
  tryInvert: false,
  tryDownscale: false,
  binarizer: "LocalAverage",
};

export interface Point {
  x: number;
  y: number;
}

export interface DecodedFrame {
  /** POTP packet bytes (still unvalidated). */
  packet: Uint8Array;
  encoding: "binary" | "base45";
  version: number;
  ecc: string;
  corners: [Point, Point, Point, Point];
}

/** Browser builds must point the decoder at a locally served copy of the .wasm file. */
export function configureDecoder(wasmUrl: string): void {
  prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) } });
}

/** Load and instantiate the WebAssembly module ahead of the first frame. */
export async function warmUpDecoder(): Promise<void> {
  await prepareZXingModule({ fireImmediately: true });
}

/** Strip the optical framing from raw QR content. Returns null if it is not a POTP frame. */
export function unwrapFrame(bytes: Uint8Array, text: string): { packet: Uint8Array; encoding: "binary" | "base45" } | null {
  if (bytes.length > 0 && bytes[0] === BASE45_MARKER.charCodeAt(0)) {
    const t = text.length === bytes.length ? text : String.fromCharCode(...bytes.subarray(0, 8192));
    const packet = base45Decode(t.slice(1));
    return packet ? { packet, encoding: "base45" } : null;
  }
  if (bytes.length > 0) return { packet: bytes, encoding: "binary" };
  return null;
}

export async function decodeImage(image: RgbaImage, opts: DecoderOptions = DEFAULT_DECODER, maxSymbols = 1): Promise<DecodedFrame[]> {
  const ro: ReaderOptions = {
    formats: ["QRCode"],
    tryHarder: opts.tryHarder,
    tryRotate: opts.tryRotate,
    tryInvert: opts.tryInvert,
    tryDownscale: opts.tryDownscale,
    binarizer: opts.binarizer,
    maxNumberOfSymbols: maxSymbols,
    textMode: "Plain",
    characterSet: "ISO8859_1",
  };
  const results = await readBarcodes(image as unknown as ImageData, ro);
  const out: DecodedFrame[] = [];
  for (const r of results) {
    if (!r.isValid) continue;
    const u = unwrapFrame(r.bytes, r.text);
    if (!u) continue;
    const p = r.position;
    out.push({
      packet: u.packet,
      encoding: u.encoding,
      version: Number(r.version) || 0,
      ecc: String(r.ecLevel ?? ""),
      corners: [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft],
    });
  }
  return out;
}
