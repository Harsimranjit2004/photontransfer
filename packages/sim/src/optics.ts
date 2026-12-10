/**
 * Software model of the screen-to-camera path, operating on 8-bit grayscale
 * images. Every transform is deterministic given its parameters and seed.
 */
import { Rng } from "@photon/core";
import type { GrayImage } from "@photon/qr";
import jpeg from "jpeg-js";

const clamp8 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

export interface Point {
  x: number;
  y: number;
}
export type Quad = [Point, Point, Point, Point];

/** Solve the 3x3 homography mapping the four `from` points onto the four `to` points. */
export function homography(from: Quad, to: Quad): number[] {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]!;
    const { x: u, y: v } = to[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[p]![c]!)) p = r;
    [A[c], A[p]] = [A[p]!, A[c]!];
    const d = A[c]![c]!;
    if (Math.abs(d) < 1e-12) throw new Error("degenerate quadrilateral");
    for (let k = c; k < 9; k++) A[c]![k]! /= d;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r]![c]!;
      if (f !== 0) for (let k = c; k < 9; k++) A[r]![k]! -= f * A[c]![k]!;
    }
  }
  return [...A.map((row) => row[8]!), 1];
}

export interface Pose {
  /** Fraction of the shorter camera dimension the symbol's side spans (before perspective). */
  fill: number;
  /** In-plane rotation in degrees. */
  rotation: number;
  /** Rotation of the screen about its vertical axis, degrees (perspective foreshortening). */
  yaw: number;
  /** Rotation of the screen about its horizontal axis, degrees. */
  pitch: number;
  /** Offset of the symbol centre, as a fraction of the frame (0 = centred). */
  offsetX?: number;
  offsetY?: number;
}

/** Where the corners of a square symbol land in a camera frame for a given pose (pinhole model). */
export function poseQuad(pose: Pose, camW: number, camH: number): Quad {
  const side = pose.fill * Math.min(camW, camH);
  const h = side / 2;
  const f = side * 3; // viewing distance of three symbol widths
  const rz = (pose.rotation * Math.PI) / 180;
  const ry = (pose.yaw * Math.PI) / 180;
  const rx = (pose.pitch * Math.PI) / 180;
  const cx = camW / 2 + (pose.offsetX ?? 0) * camW;
  const cy = camH / 2 + (pose.offsetY ?? 0) * camH;
  const corners: Array<[number, number]> = [
    [-h, -h],
    [h, -h],
    [h, h],
    [-h, h],
  ];
  return corners.map(([x0, y0]) => {
    let x = x0 * Math.cos(rz) - y0 * Math.sin(rz);
    let y = x0 * Math.sin(rz) + y0 * Math.cos(rz);
    let z = 0;
    const x1 = x * Math.cos(ry) + z * Math.sin(ry);
    z = -x * Math.sin(ry) + z * Math.cos(ry);
    x = x1;
    const y1 = y * Math.cos(rx) - z * Math.sin(rx);
    z = y * Math.sin(rx) + z * Math.cos(rx);
    y = y1;
    const s = f / (f + z);
    return { x: cx + x * s, y: cy + y * s };
  }) as Quad;
}

/**
 * Project `src` (the displayed symbol, any size) onto `quad` inside a camW x camH frame.
 * Each output pixel averages ss x ss bilinear samples, approximating sensor pixel integration.
 */
export function project(src: GrayImage, quad: Quad, camW: number, camH: number, background = 40, ss = 2): GrayImage {
  const S = src.width;
  const Hm = homography(quad, [
    { x: 0, y: 0 },
    { x: S, y: 0 },
    { x: S, y: src.height },
    { x: 0, y: src.height },
  ]);
  const out = new Uint8Array(camW * camH).fill(background);
  const minX = Math.max(0, Math.floor(Math.min(...quad.map((p) => p.x))));
  const maxX = Math.min(camW - 1, Math.ceil(Math.max(...quad.map((p) => p.x))));
  const minY = Math.max(0, Math.floor(Math.min(...quad.map((p) => p.y))));
  const maxY = Math.min(camH - 1, Math.ceil(Math.max(...quad.map((p) => p.y))));
  const d = src.data;
  const W = src.width;
  const Hh = src.height;
  const inv = 1 / (ss * ss);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      let acc = 0;
      for (let sy = 0; sy < ss; sy++) {
        const py = y + (sy + 0.5) / ss;
        for (let sx = 0; sx < ss; sx++) {
          const px = x + (sx + 0.5) / ss;
          const w = Hm[6]! * px + Hm[7]! * py + Hm[8]!;
          const u = (Hm[0]! * px + Hm[1]! * py + Hm[2]!) / w - 0.5;
          const v = (Hm[3]! * px + Hm[4]! * py + Hm[5]!) / w - 0.5;
          if (u < -0.5 || v < -0.5 || u > W - 0.5 || v > Hh - 0.5) {
            acc += background;
            continue;
          }
          const u0 = u < 0 ? 0 : u > W - 1 ? W - 1 : u;
          const v0 = v < 0 ? 0 : v > Hh - 1 ? Hh - 1 : v;
          const xi = Math.min(W - 2, Math.floor(u0));
          const yi = Math.min(Hh - 2, Math.floor(v0));
          const fx = u0 - xi;
          const fy = v0 - yi;
          const i = yi * W + xi;
          acc += (d[i]! * (1 - fx) + d[i + 1]! * fx) * (1 - fy) + (d[i + W]! * (1 - fx) + d[i + W + 1]! * fx) * fy;
        }
      }
      out[y * camW + x] = acc * inv + 0.5;
    }
  }
  return { width: camW, height: camH, data: out };
}

function convolveSeparable(img: GrayImage, kernel: Float64Array): GrayImage {
  const { width: W, height: H, data } = img;
  const r = (kernel.length - 1) / 2;
  const tmp = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let a = 0;
      for (let k = -r; k <= r; k++) {
        const xx = x + k < 0 ? 0 : x + k >= W ? W - 1 : x + k;
        a += data[y * W + xx]! * kernel[k + r]!;
      }
      tmp[y * W + x] = a;
    }
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let a = 0;
      for (let k = -r; k <= r; k++) {
        const yy = y + k < 0 ? 0 : y + k >= H ? H - 1 : y + k;
        a += tmp[yy * W + x]! * kernel[k + r]!;
      }
      out[y * W + x] = a + 0.5;
    }
  }
  return { width: W, height: H, data: out };
}

/** Gaussian blur (defocus). `sigma` in camera pixels. */
export function gaussianBlur(img: GrayImage, sigma: number): GrayImage {
  if (sigma <= 0) return img;
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float64Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i]! /= sum;
  return convolveSeparable(img, k);
}

/** Linear motion blur of `length` pixels along `angleDeg`. */
export function motionBlur(img: GrayImage, length: number, angleDeg = 0): GrayImage {
  if (length <= 1) return img;
  const { width: W, height: H, data } = img;
  const n = Math.round(length);
  const dx = Math.cos((angleDeg * Math.PI) / 180);
  const dy = Math.sin((angleDeg * Math.PI) / 180);
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let a = 0;
      for (let k = 0; k < n; k++) {
        const t = k - (n - 1) / 2;
        const xx = Math.min(W - 1, Math.max(0, Math.round(x + t * dx)));
        const yy = Math.min(H - 1, Math.max(0, Math.round(y + t * dy)));
        a += data[yy * W + xx]!;
      }
      out[y * W + x] = a / n + 0.5;
    }
  }
  return { width: W, height: H, data: out };
}

/** out = (in - 128) * contrast + 128 + brightness. */
export function tone(img: GrayImage, brightness: number, contrast: number): GrayImage {
  if (brightness === 0 && contrast === 1) return img;
  const out = new Uint8Array(img.data.length);
  for (let i = 0; i < out.length; i++) out[i] = clamp8((img.data[i]! - 128) * contrast + 128 + brightness);
  return { width: img.width, height: img.height, data: out };
}

/** Additive Gaussian sensor noise with standard deviation `sigma` (grey levels). */
export function addNoise(img: GrayImage, sigma: number, rng: Rng): GrayImage {
  if (sigma <= 0) return img;
  const out = new Uint8Array(img.data.length);
  for (let i = 0; i < out.length; i += 2) {
    const u1 = Math.max(rng.float(), 1e-12);
    const u2 = rng.float();
    const m = Math.sqrt(-2 * Math.log(u1)) * sigma;
    out[i] = clamp8(img.data[i]! + m * Math.cos(2 * Math.PI * u2));
    if (i + 1 < out.length) out[i + 1] = clamp8(img.data[i + 1]! + m * Math.sin(2 * Math.PI * u2));
  }
  return { width: img.width, height: img.height, data: out };
}

/** Cover a rectangle given in fractions of the frame with a flat grey patch (a finger, a reflection). */
export function occlude(img: GrayImage, x: number, y: number, w: number, h: number, value = 90): GrayImage {
  const out = img.data.slice();
  const x0 = Math.round(x * img.width);
  const y0 = Math.round(y * img.height);
  const x1 = Math.min(img.width, x0 + Math.round(w * img.width));
  const y1 = Math.min(img.height, y0 + Math.round(h * img.height));
  for (let yy = Math.max(0, y0); yy < y1; yy++) out.fill(value, yy * img.width + Math.max(0, x0), yy * img.width + x1);
  return { width: img.width, height: img.height, data: out };
}

/** Keep only the given fraction of the frame, centred (camera not framing the whole symbol when < 1). */
export function cropCenter(img: GrayImage, fraction: number): GrayImage {
  if (fraction >= 1) return img;
  const w = Math.max(8, Math.round(img.width * fraction));
  const h = Math.max(8, Math.round(img.height * fraction));
  const x0 = Math.floor((img.width - w) / 2);
  const y0 = Math.floor((img.height - h) / 2);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) out.set(img.data.subarray((y0 + y) * img.width + x0, (y0 + y) * img.width + x0 + w), y * w);
  return { width: w, height: h, data: out };
}

/** Round-trip through baseline JPEG at the given quality (1-100), as a camera pipeline or video codec would. */
export function jpegArtifacts(img: GrayImage, quality: number): GrayImage {
  if (quality >= 100) return img;
  const rgba = Buffer.alloc(img.width * img.height * 4);
  for (let i = 0, o = 0; i < img.data.length; i++, o += 4) {
    rgba[o] = rgba[o + 1] = rgba[o + 2] = img.data[i]!;
    rgba[o + 3] = 255;
  }
  const enc = jpeg.encode({ data: rgba, width: img.width, height: img.height }, quality);
  const dec = jpeg.decode(enc.data, { useTArray: true, formatAsRGBA: true });
  const out = new Uint8Array(img.width * img.height);
  for (let i = 0, o = 0; i < out.length; i++, o += 4) out[i] = dec.data[o]!;
  return { width: img.width, height: img.height, data: out };
}

/**
 * Mix two consecutive display frames the way a camera sees a screen update mid-exposure.
 * `alphaAtRow(r)` is the share of frame `b` in row r: constant for a global shutter,
 * a ramp or step for a rolling shutter.
 */
export function mixFrames(a: GrayImage, b: GrayImage, alphaAtRow: (row: number) => number): GrayImage {
  const out = new Uint8Array(a.data.length);
  const W = a.width;
  for (let y = 0; y < a.height; y++) {
    const al = alphaAtRow(y);
    if (al <= 0) out.set(a.data.subarray(y * W, (y + 1) * W), y * W);
    else if (al >= 1) out.set(b.data.subarray(y * W, (y + 1) * W), y * W);
    else for (let x = 0; x < W; x++) out[y * W + x] = a.data[y * W + x]! * (1 - al) + b.data[y * W + x]! * al + 0.5;
  }
  return { width: W, height: a.height, data: out };
}

export interface Impairments {
  blurSigma?: number;
  motionBlur?: number;
  motionAngle?: number;
  brightness?: number;
  contrast?: number;
  noiseSigma?: number;
  jpegQuality?: number;
  /** Fraction of the symbol's area covered by an opaque patch at its lower-right corner. */
  occlusion?: number;
  /** Keep this centred fraction of the camera frame. */
  crop?: number;
}

/** Apply sensor-side impairments in a physically sensible order. */
export function impair(img: GrayImage, im: Impairments, rng: Rng, quad?: Quad): GrayImage {
  let out = img;
  if (im.occlusion && quad) {
    const xs = quad.map((p) => p.x);
    const ys = quad.map((p) => p.y);
    const x1 = Math.max(...xs);
    const y1 = Math.max(...ys);
    const w = (x1 - Math.min(...xs)) * Math.sqrt(im.occlusion);
    const h = (y1 - Math.min(...ys)) * Math.sqrt(im.occlusion);
    out = occlude(out, (x1 - w) / img.width, (y1 - h) / img.height, w / img.width, h / img.height);
  }
  if (im.motionBlur) out = motionBlur(out, im.motionBlur, im.motionAngle ?? 0);
  if (im.blurSigma) out = gaussianBlur(out, im.blurSigma);
  if (im.brightness !== undefined || im.contrast !== undefined) out = tone(out, im.brightness ?? 0, im.contrast ?? 1);
  if (im.noiseSigma) out = addNoise(out, im.noiseSigma, rng);
  if (im.crop !== undefined) out = cropCenter(out, im.crop);
  if (im.jpegQuality !== undefined) out = jpegArtifacts(out, im.jpegQuality);
  return out;
}
