/**
 * Sender-side transmission profiles. A one-way optical link cannot observe the
 * receiver, so the sender picks a profile up front. Values are chosen from the
 * optical sweep in benchmarks/ (see docs/research/RESEARCH_REPORT.md §6); they are
 * simulation-derived defaults, not physical-device guarantees.
 */
import { packetCapacity, type Ecc, type FrameEncoding } from "./capacity.ts";

export interface Profile {
  id: "compat" | "balanced" | "fast";
  label: string;
  description: string;
  version: number;
  ecc: Ecc;
  encoding: FrameEncoding;
  fps: number;
}

export const PROFILES: Record<Profile["id"], Profile> = {
  compat: {
    id: "compat",
    label: "Compatibility",
    description: "Small, coarse codes at a slow frame rate. Works with older cameras, small screens and longer distances.",
    version: 12,
    ecc: "M",
    encoding: "binary",
    fps: 8,
  },
  balanced: {
    id: "balanced",
    label: "Balanced",
    description: "Medium density. A good default for a laptop screen and a recent phone.",
    version: 22,
    ecc: "L",
    encoding: "binary",
    fps: 12,
  },
  fast: {
    id: "fast",
    label: "High performance",
    description: "Dense codes at a high frame rate. Needs a large sharp screen, a good camera and a steady hand.",
    version: 32,
    ecc: "L",
    encoding: "binary",
    fps: 15,
  },
};

export const DATA_OVERHEAD_BYTES = 16;

/** Payload bytes per data frame for the given optical parameters. */
export function symbolSizeFor(version: number, ecc: Ecc, encoding: FrameEncoding): number {
  return packetCapacity(version, ecc, encoding) - DATA_OVERHEAD_BYTES;
}

/** Smallest symbol size that still leaves room for a useful manifest. */
export const MIN_SYMBOL_SIZE = 96;

/** Returns a human-readable problem with the combination, or null when it is usable. */
export function validateFrameConfig(version: number, ecc: Ecc, encoding: FrameEncoding, fps: number): string | null {
  if (!Number.isInteger(version) || version < 1 || version > 40) return "QR version must be between 1 and 40.";
  if (!(fps >= 1 && fps <= 60)) return "Frame rate must be between 1 and 60 frames per second.";
  if (symbolSizeFor(version, ecc, encoding) < MIN_SYMBOL_SIZE) {
    return `QR version ${version} at level ${ecc} holds too little data per frame; use a higher version or lower error correction.`;
  }
  return null;
}
