/** Transport-only trials: sender -> simulated packet channel -> receiver. No optics involved. */
import { bytesEqual, createSender, Receiver, type SenderOptions } from "@photon/core";
import { Channel, type ChannelSpec } from "./channel.ts";

export interface TransportTrialSpec {
  file: Uint8Array;
  sender: SenderOptions;
  channel: ChannelSpec;
  seed: number;
  /** Give up after sending this many frames (the "transmission budget"). */
  maxFrames: number;
  ltDecoder?: "gauss" | "peel";
  password?: string;
}

export interface TransportTrialResult {
  success: boolean;
  /** Reconstructed bytes equal the input and passed SHA-256 verification. */
  verified: boolean;
  framesSent: number;
  packetsDelivered: number;
  sourceSymbols: number;
  /** Data packets the receiver accepted before completing. */
  dataPacketsUsed: number;
  /** dataPacketsUsed / sourceSymbols - 1. */
  receptionOverhead: number;
  /** framesSent / sourceSymbols: channel uses per source symbol, includes losses and manifests. */
  framesPerSymbol: number;
  encodeMs: number;
  decodeMs: number;
  finalizeMs: number;
  packets: Receiver["status"]["packets"];
  error?: string;
}

export async function runTransportTrial(spec: TransportTrialSpec): Promise<TransportTrialResult> {
  const sender = await createSender(spec.file, spec.sender);
  const receiver = new Receiver({ ltDecoder: spec.ltDecoder });
  const channel = new Channel(spec.channel, spec.seed);
  let n = 0;
  let delivered = 0;
  let encodeMs = 0;
  let decodeMs = 0;
  while (!receiver.assembled && n < spec.maxFrames) {
    const t0 = performance.now();
    const frame = sender.frame(n++);
    const t1 = performance.now();
    const arrived = channel.send(frame.bytes);
    for (const p of arrived) receiver.push(p);
    delivered += arrived.length;
    encodeMs += t1 - t0;
    decodeMs += performance.now() - t1;
  }
  if (!receiver.assembled)
    for (const p of channel.flush()) {
      receiver.push(p);
      delivered++;
    }
  const st = receiver.status;
  const K = sender.plan.totalSymbols;
  const used = st.packets.useful + st.packets.redundant + st.packets.duplicate;
  const base = {
    framesSent: n,
    packetsDelivered: delivered,
    sourceSymbols: K,
    dataPacketsUsed: used,
    receptionOverhead: K > 0 ? used / K - 1 : 0,
    framesPerSymbol: K > 0 ? n / K : 0,
    encodeMs,
    decodeMs,
    packets: st.packets,
  };
  if (!receiver.assembled) return { ...base, success: false, verified: false, finalizeMs: 0, error: "budget exhausted" };
  const t2 = performance.now();
  try {
    if (st.encrypted) {
      if (!(await receiver.unlock(spec.password ?? spec.sender.password ?? ""))) {
        return { ...base, success: false, verified: false, finalizeMs: 0, error: "wrong password" };
      }
    }
    const out = await receiver.finalize();
    const ok = bytesEqual(out.bytes, spec.file);
    return { ...base, success: ok, verified: ok, finalizeMs: performance.now() - t2 };
  } catch (e) {
    return { ...base, success: false, verified: false, finalizeMs: performance.now() - t2, error: (e as Error).message };
  }
}
