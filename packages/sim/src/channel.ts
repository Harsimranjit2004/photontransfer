/** Packet-level channel models for transport-only simulation. Fully deterministic given a seed. */
import { Rng } from "@photon/core";

export type LossSpec =
  | { kind: "none" }
  | { kind: "random"; rate: number }
  /** Gilbert-Elliott: mean burst length `burst` frames, long-run loss `rate`. Frames inside a burst are all lost. */
  | { kind: "burst"; rate: number; burst: number }
  /** Deterministic outage: `gap` consecutive frames lost every `period` frames. */
  | { kind: "periodic"; period: number; gap: number };

export interface ChannelSpec {
  loss: LossSpec;
  /** Probability a delivered packet is delivered twice. */
  duplicate?: number;
  /** Packets are shuffled inside windows of this many (0/1 = in order). */
  reorderWindow?: number;
  /** Probability a delivered packet has random bit flips (it must then fail its CRC). */
  corrupt?: number;
  /** Receiver starts watching only after this many frames. */
  lateStart?: number;
  /** One outage of `length` frames beginning at frame `at`. */
  interruption?: { at: number; length: number };
}

export function describeLoss(l: LossSpec): string {
  switch (l.kind) {
    case "none":
      return "0%";
    case "random":
      return `${Math.round(l.rate * 100)}% random`;
    case "burst":
      return `${Math.round(l.rate * 100)}% burst(${l.burst})`;
    case "periodic":
      return `${l.gap}/${l.period} periodic`;
  }
}

export class LossProcess {
  private bad = false;
  private readonly rng: Rng;
  private readonly spec: LossSpec;
  private n = 0;
  constructor(spec: LossSpec, rng: Rng) {
    this.spec = spec;
    this.rng = rng;
  }
  /** True when the next frame is lost. */
  next(): boolean {
    const s = this.spec;
    const i = this.n++;
    switch (s.kind) {
      case "none":
        return false;
      case "random":
        return this.rng.float() < s.rate;
      case "periodic":
        return i % s.period < s.gap;
      case "burst": {
        // P(bad->good) = 1/burst; P(good->bad) chosen so the stationary bad share equals `rate`.
        const pBG = 1 / s.burst;
        const pGB = s.rate >= 1 ? 1 : (s.rate * pBG) / (1 - s.rate);
        this.bad = this.bad ? this.rng.float() >= pBG : this.rng.float() < pGB;
        return this.bad;
      }
    }
  }
}

/**
 * Applies a ChannelSpec to a stream of frames. `send` returns the packets (possibly
 * none, possibly several, possibly corrupted) that reach the receiver for this frame.
 */
export class Channel {
  private readonly loss: LossProcess;
  private readonly rng: Rng;
  private readonly spec: ChannelSpec;
  private window: Uint8Array[] = [];
  private n = 0;
  constructor(spec: ChannelSpec, seed: number) {
    this.spec = spec;
    this.rng = new Rng(seed);
    this.loss = new LossProcess(spec.loss, this.rng);
  }
  send(packet: Uint8Array): Uint8Array[] {
    const i = this.n++;
    const s = this.spec;
    const lost = this.loss.next();
    if (i < (s.lateStart ?? 0)) return [];
    if (s.interruption && i >= s.interruption.at && i < s.interruption.at + s.interruption.length) return [];
    if (lost) return [];
    let p = packet;
    if (s.corrupt && this.rng.float() < s.corrupt) {
      p = packet.slice();
      const flips = 1 + this.rng.int(3);
      for (let k = 0; k < flips; k++) p[this.rng.int(p.length)]! ^= 1 << this.rng.int(8);
    }
    const out = [p];
    if (s.duplicate && this.rng.float() < s.duplicate) out.push(p);
    const w = s.reorderWindow ?? 0;
    if (w <= 1) return out;
    this.window.push(...out);
    if (this.window.length < w) return [];
    return this.flush();
  }
  /** Deliver anything still held by the reorder window. */
  flush(): Uint8Array[] {
    const w = this.window;
    this.window = [];
    for (let i = w.length - 1; i > 0; i--) {
      const j = this.rng.int(i + 1);
      [w[i], w[j]] = [w[j]!, w[i]!];
    }
    return w;
  }
}
