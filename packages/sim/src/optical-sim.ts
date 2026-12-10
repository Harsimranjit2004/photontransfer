/**
 * Software optical simulation: the sender's real QR frames are rasterised, shown on a
 * simulated display timeline, imaged by a simulated camera (pose, shutter, blur, noise,
 * compression) and decoded by the real QR decoder. Nothing here bypasses QR encode/decode.
 *
 * These are SIMULATED results. They are not measurements of physical devices.
 */
import { bytesEqual, createSender, Receiver, Rng, type Sender, type SenderOptions } from "@photon/core";
import { decodeImage, encodeFrame, grayToRgba, rasterize, type DecoderOptions, type FrameOptions, type GrayImage } from "@photon/qr";
import { impair, mixFrames, poseQuad, project, type Impairments, type Pose, type Quad } from "./optics.ts";

export interface DisplaySpec {
  /** Frames shown per second. */
  fps: number;
  /** Display pixels per QR module. */
  scale: number;
  frame: FrameOptions;
}

export interface CameraSpec {
  width: number;
  height: number;
  fps: number;
  /** Exposure time per row, milliseconds. */
  exposureMs: number;
  /** Time between exposing the first and last row (rolling shutter); 0 models a global shutter. */
  readoutMs: number;
  /** Offset of the first capture, as a fraction of the camera frame period. */
  phase: number;
  pose: Pose;
  impairments: Impairments;
  /** Backdrop grey level around the screen. */
  background?: number;
}

export const IDEAL_POSE: Pose = { fill: 0.9, rotation: 0, yaw: 0, pitch: 0 };

export class VirtualCamera {
  private readonly cache = new Map<number, GrayImage>();
  private readonly rng: Rng;
  readonly quad: Quad;
  private readonly sender: Sender;
  private readonly display: DisplaySpec;
  private readonly camera: CameraSpec;

  constructor(sender: Sender, display: DisplaySpec, camera: CameraSpec, seed: number) {
    this.sender = sender;
    this.display = display;
    this.camera = camera;
    this.rng = new Rng(seed);
    this.quad = poseQuad(camera.pose, camera.width, camera.height);
  }

  /** Rasterised display frame `n` (cached for the two most recent indices). */
  displayFrame(n: number): GrayImage {
    let img = this.cache.get(n);
    if (!img) {
      img = rasterize(encodeFrame(this.sender.frame(n).bytes, this.display.frame), this.display.scale);
      if (this.cache.size >= 3) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(n, img);
    }
    return img;
  }

  /** Start time of camera frame k, seconds. */
  timeOf(k: number): number {
    return (k + this.camera.phase) / this.camera.fps;
  }

  /** What the camera records for its k-th frame, before sensor-side impairments are applied. */
  capture(k: number): GrayImage {
    const cam = this.camera;
    const t0 = this.timeOf(k);
    const period = 1 / this.display.fps;
    const exp = cam.exposureMs / 1000;
    const readout = cam.readoutMs / 1000;
    const first = Math.floor(t0 / period);
    const lastStart = t0 + readout;
    const needsMix = Math.floor((lastStart + exp) / period) > first;
    const bg = cam.background ?? 40;
    const a = project(this.displayFrame(first), this.quad, cam.width, cam.height, bg);
    let img = a;
    if (needsMix) {
      const b = project(this.displayFrame(first + 1), this.quad, cam.width, cam.height, bg);
      const boundary = (first + 1) * period;
      img = mixFrames(a, b, (row) => {
        const s = t0 + (row / cam.height) * readout;
        if (exp <= 0) return s >= boundary ? 1 : 0;
        return Math.min(1, Math.max(0, (s + exp - boundary) / exp));
      });
    }
    return impair(img, cam.impairments, this.rng, this.quad);
  }
}

export interface OpticalTrialSpec {
  file: Uint8Array;
  sender: SenderOptions;
  display: DisplaySpec;
  camera: CameraSpec;
  decoder: DecoderOptions;
  seed: number;
  /** Simulated seconds after which the trial is abandoned. */
  maxSeconds: number;
  /**
   * When > 0, models a receiver whose decoder is this many times slower than the machine
   * running the simulation: camera frames arriving while it is busy are dropped.
   */
  cpuSlowdown?: number;
}

export interface OpticalTrialResult {
  success: boolean;
  verified: boolean;
  /** Simulated time from first capture to the capture that completed the transfer. */
  seconds: number;
  /** Verified file bytes per simulated second (0 when the trial failed). */
  goodputBps: number;
  framesCaptured: number;
  framesDropped: number;
  framesDecoded: number;
  /** framesDecoded / frames handed to the decoder. */
  decodeRate: number;
  usefulPackets: number;
  duplicatePackets: number;
  sourceSymbols: number;
  avgDecodeMs: number;
  qrVersion: number;
  qrModules: number;
  /** Camera pixels per QR module along the symbol's top edge. */
  pixelsPerModule: number;
  error?: string;
}

export async function runOpticalTrial(spec: OpticalTrialSpec): Promise<OpticalTrialResult> {
  const sender = await createSender(spec.file, spec.sender);
  const receiver = new Receiver();
  const cam = new VirtualCamera(sender, spec.display, spec.camera, spec.seed);
  const probe = encodeFrame(sender.frame(1).bytes, spec.display.frame);
  const edge = Math.hypot(cam.quad[1].x - cam.quad[0].x, cam.quad[1].y - cam.quad[0].y);
  const ppm = (edge / (probe.size + 8)) * (spec.camera.impairments.crop ? 1 : 1);
  let k = 0;
  let decoded = 0;
  let handed = 0;
  let dropped = 0;
  let decodeMs = 0;
  let busyUntil = -1;
  const maxFrames = Math.ceil(spec.maxSeconds * spec.camera.fps);
  while (!receiver.assembled && k < maxFrames) {
    const t = cam.timeOf(k);
    if (spec.cpuSlowdown && t < busyUntil) {
      k++;
      dropped++;
      continue;
    }
    const img = cam.capture(k++);
    const t0 = performance.now();
    const res = await decodeImage(grayToRgba(img), spec.decoder);
    const dt = performance.now() - t0;
    decodeMs += dt;
    handed++;
    if (spec.cpuSlowdown) busyUntil = t + (dt * spec.cpuSlowdown) / 1000;
    if (res.length > 0) {
      decoded++;
      for (const r of res) receiver.push(r.packet);
    }
  }
  const seconds = cam.timeOf(Math.max(0, k - 1)) + spec.camera.exposureMs / 1000 + spec.camera.readoutMs / 1000;
  const st = receiver.status;
  const base = {
    seconds,
    framesCaptured: k,
    framesDropped: dropped,
    framesDecoded: decoded,
    decodeRate: handed > 0 ? decoded / handed : 0,
    usefulPackets: st.packets.useful,
    duplicatePackets: st.packets.duplicate + st.packets.redundant,
    sourceSymbols: sender.plan.totalSymbols,
    avgDecodeMs: handed > 0 ? decodeMs / handed : 0,
    qrVersion: probe.version,
    qrModules: probe.size,
    pixelsPerModule: ppm,
  };
  if (!receiver.assembled) return { ...base, success: false, verified: false, goodputBps: 0, error: "time budget exhausted" };
  try {
    if (st.encrypted && !(await receiver.unlock(spec.sender.password ?? ""))) throw new Error("wrong password");
    const out = await receiver.finalize();
    const ok = bytesEqual(out.bytes, spec.file);
    return { ...base, success: ok, verified: ok, goodputBps: ok ? spec.file.length / seconds : 0 };
  } catch (e) {
    return { ...base, success: false, verified: false, goodputBps: 0, error: (e as Error).message };
  }
}
