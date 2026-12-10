/** Optional DEFLATE (RFC 1951) compression with a hard output ceiling on the way back. */
import { deflateSync, Inflate } from "fflate";

export interface CompressionDecision {
  /** Bytes to transmit. */
  data: Uint8Array;
  compressed: boolean;
  /** Size DEFLATE produced (or would have produced on the probed sample). */
  deflatedSize: number;
  /** Why this decision was taken, for the UI. */
  reason: string;
  ms: number;
}

/** Compression must save at least this fraction to be worth the receiver's inflate step. */
export const MIN_SAVING = 0.03;
const PROBE_BYTES = 256 * 1024;

export function chooseCompression(data: Uint8Array, mode: "auto" | "none" | "deflate"): CompressionDecision {
  const t0 = performance.now();
  const done = (out: Uint8Array, compressed: boolean, deflatedSize: number, reason: string) => ({
    data: out,
    compressed,
    deflatedSize,
    reason,
    ms: performance.now() - t0,
  });
  if (mode === "none") return done(data, false, data.length, "compression disabled");
  if (data.length === 0) return done(data, false, 0, "empty file");
  if (mode === "auto" && data.length > 4 * PROBE_BYTES) {
    // Probe the middle of large inputs first so incompressible media is not deflated in full.
    const start = Math.floor((data.length - PROBE_BYTES) / 2);
    const probe = deflateSync(data.subarray(start, start + PROBE_BYTES), { level: 1 });
    if (probe.length > PROBE_BYTES * (1 - MIN_SAVING / 2)) {
      return done(data, false, Math.round((probe.length / PROBE_BYTES) * data.length), "sample is incompressible");
    }
  }
  const deflated = deflateSync(data, { level: 6 });
  if (mode === "deflate") return done(deflated, true, deflated.length, "compression forced");
  if (deflated.length <= data.length * (1 - MIN_SAVING)) {
    return done(deflated, true, deflated.length, "smaller after DEFLATE");
  }
  return done(data, false, deflated.length, "DEFLATE saves less than 3%");
}

export class DecompressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecompressionError";
  }
}

/**
 * Inflate `data`, refusing to produce anything other than exactly `expectedLength` bytes.
 * Output is checked as it streams, so a decompression bomb is stopped at the ceiling.
 */
export function inflateExact(data: Uint8Array, expectedLength: number): Uint8Array {
  const out = new Uint8Array(expectedLength);
  let written = 0;
  let overflow = false;
  const inf = new Inflate((chunk) => {
    if (overflow) return;
    if (written + chunk.length > expectedLength) {
      overflow = true;
      return;
    }
    out.set(chunk, written);
    written += chunk.length;
  });
  try {
    const STEP = 64 * 1024;
    for (let o = 0; o < data.length && !overflow; o += STEP) {
      const end = Math.min(data.length, o + STEP);
      inf.push(data.subarray(o, end), end === data.length);
    }
    if (data.length === 0) inf.push(new Uint8Array(0), true);
  } catch (e) {
    throw new DecompressionError(`corrupt compressed stream: ${(e as Error).message}`);
  }
  if (overflow) throw new DecompressionError("decompressed data exceeds the declared file size");
  if (written !== expectedLength) throw new DecompressionError("decompressed data is shorter than the declared file size");
  return out;
}
