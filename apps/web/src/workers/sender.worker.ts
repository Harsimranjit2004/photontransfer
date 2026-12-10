/// <reference lib="webworker" />
/** Sender engine: file preparation and QR frame generation, off the UI thread. */
import { createSender, type Sender } from "@photon/core";
import { encodeFrame, symbolSizeFor, type FrameOptions } from "@photon/qr";
import { zipSync } from "fflate";
import type { SenderRequest, SenderResponse } from "./protocol.ts";

let sender: Sender | null = null;
let frameOpts: FrameOptions | null = null;
const post = (m: SenderResponse, transfer: Transferable[] = []): void => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = async (ev: MessageEvent<SenderRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === "prepare") {
      const o = msg.options;
      let name: string;
      let mime: string;
      let bytes: Uint8Array;
      const bundle = msg.files.length > 1;
      if (bundle) {
        // Several files travel as one stored (uncompressed) ZIP; the pipeline compresses the whole bundle once.
        const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
        for (const f of msg.files) {
          const base = f.name.replace(/[\\/]/g, "_") || "file";
          let n = base;
          for (let i = 1; n in entries; i++) n = `${i}-${base}`;
          entries[n] = [new Uint8Array(f.bytes), { level: 0 }];
        }
        bytes = zipSync(entries);
        name = `photon-${msg.files.length}-files.zip`;
        mime = "application/zip";
      } else {
        const f = msg.files[0]!;
        bytes = new Uint8Array(f.bytes);
        name = f.name;
        mime = f.mime;
      }
      const symbolSize = symbolSizeFor(o.version, o.ecc, o.encoding);
      frameOpts = { version: o.version, ecc: o.ecc, encoding: o.encoding };
      sender = await createSender(bytes, {
        name,
        mime,
        transport: o.transport,
        symbolSize,
        maxPacketBytes: symbolSize + 16,
        maxBlockSymbols: o.maxBlockSymbols,
        compression: o.compression,
        manifestInterval: o.manifestInterval,
        password: o.password,
        bundle,
      });
      const s = sender.stats;
      post({
        type: "ready",
        info: {
          sessionId: sender.sessionId.toString(16).padStart(8, "0"),
          name,
          bundle,
          transport: sender.transport,
          originalBytes: s.originalLength,
          transferBytes: s.transferLength,
          compressed: s.compressed,
          compressionReason: s.compressionReason,
          deflatedBytes: s.deflatedSize,
          encrypted: s.encrypted,
          symbolSize,
          sourceSymbols: sender.plan.totalSymbols,
          blocks: sender.plan.blockCount,
          framesForOnePass: sender.framesForOnePass,
          modules: 17 + 4 * o.version,
          prepareMs: s.prepareMs,
          compressMs: s.compressMs,
          encryptMs: s.encryptMs,
        },
      });
    } else if (msg.type === "frames") {
      if (!sender || !frameOpts) throw new Error("no prepared transfer");
      const t0 = performance.now();
      const frames = [];
      for (let n = msg.from; n < msg.from + msg.count; n++) {
        const f = sender.frame(n);
        const qr = encodeFrame(f.bytes, frameOpts);
        frames.push({ index: n, kind: f.kind, size: qr.size, modules: qr.modules });
      }
      post(
        { type: "frames", frames, encodeMs: performance.now() - t0 },
        frames.map((f) => f.modules.buffer),
      );
    } else if (msg.type === "dispose") {
      sender = null;
    }
  } catch (e) {
    post({ type: "error", message: (e as Error).message });
  }
};
