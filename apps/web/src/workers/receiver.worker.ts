/// <reference lib="webworker" />
/** Receiver engine: QR decoding and file reconstruction, off the UI thread. */
import { Receiver, toHex } from "@photon/core";
import { configureDecoder, DEFAULT_DECODER, decodeImage, FAST_DECODER, warmUpDecoder, type DecoderOptions } from "@photon/qr";
import type { ReceiverRequest, ReceiverResponse } from "./protocol.ts";

let receiver = new Receiver();
let limits = { maxTransferBytes: 64 << 20, maxFileBytes: 256 << 20 };
let decoder: DecoderOptions = DEFAULT_DECODER;
let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
/** Region of interest from the last successful locate, in source-frame pixels. */
let roi: { x: number; y: number; w: number; h: number } | null = null;
let roiMisses = 0;
let lastQr: string | null = null;

const post = (m: ReceiverResponse, transfer: Transferable[] = []): void => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

async function scan(
  full: { width: number; height: number },
  grab: (r: { x: number; y: number; w: number; h: number }) => { data: Uint8ClampedArray; width: number; height: number },
  t: number,
): Promise<void> {
  const t0 = performance.now();
  const region = roi ?? { x: 0, y: 0, w: full.width, h: full.height };
  const usedRoi = roi !== null;
  const img = grab(region);
  let found = await decodeImage(img, decoder, 2);
  if (found.length === 0 && usedRoi) {
    // The symbol moved out of the tracked region; look at the whole frame again next time.
    if (++roiMisses >= 2) roi = null;
  }
  let corners: Array<{ x: number; y: number }> | null = null;
  if (found.length > 0) {
    roiMisses = 0;
    const f = found[0]!;
    corners = f.corners.map((p) => ({ x: p.x + region.x, y: p.y + region.y }));
    lastQr = `${f.version}-${f.ecc}`;
    const xs = corners.map((p) => p.x);
    const ys = corners.map((p) => p.y);
    const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const pad = side * 0.18 + 12;
    const x = Math.max(0, Math.floor(Math.min(...xs) - pad));
    const y = Math.max(0, Math.floor(Math.min(...ys) - pad));
    roi = { x, y, w: Math.min(full.width - x, Math.ceil(side + 2 * pad)), h: Math.min(full.height - y, Math.ceil(side + 2 * pad)) };
    for (const r of found) receiver.push(r.packet, t);
  }
  found = [];
  post({
    type: "scan",
    found: corners ? 1 : 0,
    corners,
    decodeMs: performance.now() - t0,
    usedRoi,
    status: receiver.status,
    frameWidth: full.width,
    frameHeight: full.height,
    qr: lastQr,
  });
}

self.onmessage = async (ev: MessageEvent<ReceiverRequest>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case "init":
        configureDecoder(msg.wasmUrl);
        limits = { maxTransferBytes: msg.maxTransferBytes, maxFileBytes: msg.maxFileBytes };
        decoder = msg.effort === "fast" ? FAST_DECODER : DEFAULT_DECODER;
        receiver = new Receiver({ limits });
        roi = null;
        await warmUpDecoder();
        post({ type: "ready" });
        break;
      case "bitmap": {
        const bmp = msg.bitmap;
        if (!canvas || canvas.width !== bmp.width || canvas.height !== bmp.height) {
          canvas = new OffscreenCanvas(bmp.width, bmp.height);
          ctx = canvas.getContext("2d", { willReadFrequently: true });
        }
        ctx!.drawImage(bmp, 0, 0);
        const full = { width: bmp.width, height: bmp.height };
        bmp.close();
        await scan(full, (r) => ctx!.getImageData(r.x, r.y, r.w, r.h), msg.t);
        break;
      }
      case "pixels": {
        const data = new Uint8ClampedArray(msg.data);
        const W = msg.width;
        await scan(
          { width: W, height: msg.height },
          (r) => {
            if (r.x === 0 && r.y === 0 && r.w === W && r.h === msg.height) return { data, width: W, height: msg.height };
            const out = new Uint8ClampedArray(r.w * r.h * 4);
            for (let y = 0; y < r.h; y++) out.set(data.subarray(((r.y + y) * W + r.x) * 4, ((r.y + y) * W + r.x + r.w) * 4), y * r.w * 4);
            return { data: out, width: r.w, height: r.h };
          },
          msg.t,
        );
        break;
      }
      case "unlock": {
        const ok = await receiver.unlock(msg.password);
        post({ type: "unlock", ok, status: receiver.status });
        break;
      }
      case "finalize": {
        const f = await receiver.finalize();
        const buf = f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) as ArrayBuffer;
        post({ type: "file", name: f.name, mime: f.mime, bytes: buf, sha256: toHex(f.sha256), timings: f.timings, status: receiver.status }, [buf]);
        break;
      }
      case "reset":
        receiver = new Receiver({ limits });
        roi = null;
        lastQr = null;
        break;
    }
  } catch (e) {
    post({ type: "error", message: (e as Error).message, status: receiver.status });
  }
};
