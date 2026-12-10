/**
 * Component benchmarks on this machine: compression by file category, file preparation,
 * packet generation, QR generation, QR decoding and decoder options.
 * Run alone (not next to other benchmarks) so the timings are meaningful.
 *
 *   node benchmarks/micro.ts [--smoke]
 */
import { createSender, DEFAULT_KDF_ITERATIONS, deriveKey, inflateExact, chooseCompression, Rng } from "@photon/core";
import {
  DEFAULT_DECODER,
  FAST_DECODER,
  PROFILES,
  byteCapacity,
  decodeImage,
  encodeFrame,
  grayToRgba,
  packetCapacity,
  rasterize,
  symbolSizeFor,
  warmUpDecoder,
  type DecoderOptions,
  type GrayImage,
} from "@photon/qr";
import { VirtualCamera, type CameraSpec, type Impairments, type Pose } from "@photon/sim";
import { dataset } from "../scripts/gen-test-data.ts";
import { mean, median, quantile, round, saveTable, SMOKE, type Row } from "./lib.ts";

const REPS = SMOKE ? 2 : 7;

async function timeIt(fn: () => unknown | Promise<unknown>, reps = REPS): Promise<number> {
  const ts: number[] = [];
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    await fn();
    ts.push(performance.now() - t0);
  }
  return median(ts);
}

export async function runMicro(): Promise<Record<string, Row[]>> {
  const out: Record<string, Row[]> = {};
  await warmUpDecoder();
  const bal = PROFILES.balanced;
  const balRate = symbolSizeFor(bal.version, bal.ecc, bal.encoding) * bal.fps;

  // 1. Compression by file category.
  out.compression = [];
  for (const s of dataset()) {
    const d = chooseCompression(s.bytes, "auto");
    const compressMs = await timeIt(() => chooseCompression(s.bytes, "auto"));
    const inflateMs = d.compressed ? await timeIt(() => inflateExact(d.data, s.bytes.length)) : 0;
    const saved = s.bytes.length - d.data.length;
    out.compression.push({
      file: s.name,
      category: s.category,
      original_bytes: s.bytes.length,
      deflate_bytes: d.deflatedSize,
      ratio: s.bytes.length ? round(d.deflatedSize / s.bytes.length, 3) : null,
      sent_compressed: d.compressed,
      decision: d.reason,
      sent_bytes: d.data.length,
      compress_ms: round(compressMs, 2),
      inflate_ms: round(inflateMs, 2),
      // At the Balanced profile's nominal payload rate, before losses.
      transfer_seconds_saved_balanced: round(saved / balRate - (compressMs + inflateMs) / 1000, 2),
    });
  }
  saveTable("micro-compression", out.compression);

  // 2. File preparation (hash, compression decision, optional encryption).
  out.prepare = [];
  const kdfMs = await timeIt(() => deriveKey("benchmark password", new Uint8Array(16), DEFAULT_KDF_ITERATIONS), SMOKE ? 1 : 5);
  for (const size of SMOKE ? [100 * 1024] : [100 * 1024, 1 << 20, 10 << 20, 32 << 20]) {
    for (const kind of ["random", "text-like"] as const) {
      const rng = new Rng(5);
      const file = kind === "random" ? rng.bytes(size) : Uint8Array.from({ length: size }, (_, i) => 97 + ((i * 7 + (i >> 5)) % 23));
      for (const password of [undefined, "benchmark password"]) {
        let stats = (await createSender(file, { name: "p.bin", symbolSize: 1000, password })).stats;
        const ms = await timeIt(async () => (stats = (await createSender(file, { name: "p.bin", symbolSize: 1000, password })).stats), SMOKE ? 1 : 3);
        out.prepare.push({
          file_bytes: size,
          content: kind,
          encrypted: Boolean(password),
          compressed: stats.compressed,
          transfer_bytes: stats.transferLength,
          prepare_ms: round(ms, 1),
          hash_ms: round(stats.hashMs, 1),
          compress_ms: round(stats.compressMs, 1),
          encrypt_ms_incl_kdf: round(stats.encryptMs, 1),
          throughput_MBps: round(size / 1e6 / (ms / 1000), 1),
        });
      }
    }
  }
  out.prepare.push({
    file_bytes: null,
    content: `PBKDF2-HMAC-SHA256, ${DEFAULT_KDF_ITERATIONS} iterations (key derivation alone)`,
    encrypted: true,
    compressed: null,
    transfer_bytes: null,
    prepare_ms: round(kdfMs, 1),
    hash_ms: null,
    compress_ms: null,
    encrypt_ms_incl_kdf: null,
    throughput_MBps: null,
  });
  saveTable("micro-prepare", out.prepare);

  // 3. Packet generation, QR generation and clean-frame QR decoding per profile and at the extremes.
  out.frame_pipeline = [];
  const configs = [
    ...Object.values(PROFILES).map((p) => ({ label: `${p.label} (${p.version}-${p.ecc})`, version: p.version, ecc: p.ecc, fps: p.fps })),
    { label: "40-L (maximum density)", version: 40, ecc: "L" as const, fps: 0 },
  ];
  for (const c of configs) {
    const T = symbolSizeFor(c.version, c.ecc, "binary");
    const K = 1024;
    const sender = await createSender(new Rng(9).bytes(T * K), {
      name: "f.bin",
      symbolSize: T,
      compression: "none",
      sessionId: 3,
      maxPacketBytes: packetCapacity(c.version, c.ecc, "binary"),
    });
    const N = SMOKE ? 30 : 300;
    const src = await timeIt(() => {
      for (let i = 1; i <= N; i++) sender.frame(i);
    }, 3);
    const first = sender.framesForOnePass + 1;
    const rep = await timeIt(() => {
      for (let i = 0; i < N; i++) sender.frame(first + i);
    }, 3);
    const packets = Array.from({ length: 20 }, (_, i) => sender.frame(first + i).bytes);
    const qrMs = (await timeIt(() => packets.forEach((p) => encodeFrame(p, { version: c.version, ecc: c.ecc, encoding: "binary" })), 3)) / packets.length;
    const matrices = packets.map((p) => encodeFrame(p, { version: c.version, ecc: c.ecc, encoding: "binary" }));
    const rasterMs = (await timeIt(() => matrices.forEach((m) => rasterize(m, 4)), 3)) / matrices.length;
    const images = matrices.map((m) => grayToRgba(rasterize(m, 4)));
    let good = 0;
    const decMs: number[] = [];
    for (const img of images) {
      const t0 = performance.now();
      const r = await decodeImage(img, DEFAULT_DECODER);
      decMs.push(performance.now() - t0);
      if (r.length) good++;
    }
    out.frame_pipeline.push({
      config: c.label,
      modules: matrices[0]!.size,
      payload_bytes: T,
      header_overhead_pct: round((16 / (T + 16)) * 100, 2),
      source_packet_us: round((src / N) * 1000, 1),
      repair_packet_us_K1024: round((rep / N) * 1000, 1),
      qr_encode_ms: round(qrMs, 2),
      rasterize_ms: round(rasterMs, 2),
      sender_frames_per_second_possible: Math.round(1000 / (rep / N + qrMs + rasterMs)),
      profile_fps: c.fps || null,
      clean_decode_ms_median: round(median(decMs), 2),
      clean_decode_ms_p95: round(quantile(decMs, 0.95), 2),
      clean_decoded: `${good}/${images.length}`,
    });
  }
  saveTable("micro-frame-pipeline", out.frame_pipeline);

  // 4. Encoding capacity: raw byte mode against Base45 in alphanumeric mode.
  out.encoding_capacity = [];
  for (const [v, e] of [
    [12, "M"],
    [22, "L"],
    [32, "L"],
    [40, "L"],
  ] as const) {
    const b = packetCapacity(v, e, "binary");
    const a = packetCapacity(v, e, "base45");
    out.encoding_capacity.push({
      qr: `${v}-${e}`,
      qr_byte_capacity: byteCapacity(v, e),
      binary_packet_bytes: b,
      base45_packet_bytes: a,
      base45_vs_binary: round(a / b, 4),
      binary_file_bytes_per_frame: b - 16,
      base45_file_bytes_per_frame: a - 16,
    });
  }
  saveTable("micro-encoding-capacity", out.encoding_capacity);

  // 5. Decoder options and receiver-side preprocessing on simulated camera frames.
  const variants: Array<[string, DecoderOptions]> = [
    ["default (tryHarder+rotate+downscale)", DEFAULT_DECODER],
    ["fast (all search options off)", FAST_DECODER],
    ["default without tryHarder", { ...DEFAULT_DECODER, tryHarder: false }],
    ["default without tryRotate", { ...DEFAULT_DECODER, tryRotate: false }],
    ["default without tryDownscale", { ...DEFAULT_DECODER, tryDownscale: false }],
    ["default + GlobalHistogram binarizer", { ...DEFAULT_DECODER, binarizer: "GlobalHistogram" }],
  ];
  const base: Pose = { fill: 0.88, rotation: 2, yaw: 5, pitch: 3 };
  const mild: Impairments = { blurSigma: 0.7, noiseSigma: 4, jpegQuality: 85 };
  const scenes: Array<[string, Partial<CameraSpec>]> = [
    ["baseline 720p", {}],
    ["rotated 90 deg", { pose: { ...base, rotation: 90 } }],
    ["rotated 30 deg + yaw 25 deg (corners cut off by the frame)", { pose: { ...base, rotation: 30, yaw: 25 } }],
    ["rotated 30 deg + yaw 25 deg, whole code in view (fills 58%)", { pose: { ...base, rotation: 30, yaw: 25, fill: 0.58 } }],
    ["defocus sigma 1.5 px", { impairments: { ...mild, blurSigma: 1.5 } }],
    ["dark, low contrast", { impairments: { ...mild, brightness: -50, contrast: 0.5 } }],
    ["uneven: far (fills 45%), 1080p", { width: 1920, height: 1080, pose: { ...base, fill: 0.45 } }],
  ];
  const T = symbolSizeFor(bal.version, bal.ecc, bal.encoding);
  const sender = await createSender(new Rng(11).bytes(T * 80), {
    name: "d.bin",
    symbolSize: T,
    compression: "none",
    sessionId: 4,
    maxPacketBytes: packetCapacity(bal.version, bal.ecc, bal.encoding),
  });
  const NF = SMOKE ? 6 : 30;
  out.decoder_options = [];
  out.preprocessing = [];
  for (const [scene, over] of SMOKE ? scenes.slice(0, 2) : scenes) {
    const camSpec: CameraSpec = { width: 1280, height: 720, fps: 30, exposureMs: 8, readoutMs: 20, phase: 0.3, pose: base, impairments: mild, ...over };
    const cam = new VirtualCamera(sender, { fps: bal.fps, scale: 4, frame: { version: bal.version, ecc: bal.ecc, encoding: bal.encoding } }, camSpec, 77);
    const frames: GrayImage[] = Array.from({ length: NF }, (_, k) => cam.capture(k * 3));
    const rgba = frames.map(grayToRgba);
    for (const [name, opts] of variants) {
      let ok = 0;
      const ms: number[] = [];
      for (const img of rgba) {
        const t0 = performance.now();
        if ((await decodeImage(img, opts)).length) ok++;
        ms.push(performance.now() - t0);
      }
      out.decoder_options.push({
        scene,
        decoder: name,
        frames: NF,
        decoded: ok,
        decode_rate: round(ok / NF, 3),
        ms_mean: round(mean(ms), 2),
        ms_p95: round(quantile(ms, 0.95), 2),
        decoded_frames_per_cpu_second: Math.round((ok / ms.reduce((a, b) => a + b, 0)) * 1000),
      });
    }
    // Preprocessing candidates, each measured against the untouched frame with the default decoder.
    const xs = cam.quad.map((p) => p.x);
    const ys = cam.quad.map((p) => p.y);
    const pre: Array<[string, (g: GrayImage) => GrayImage]> = [
      ["none (full frame)", (g) => g],
      ["crop to tracked region (+12% margin)", (g) => crop(g, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 0.12)],
      ["2x box downsample", (g) => downsample(g)],
      ["contrast stretch (1st-99th percentile)", (g) => stretch(g)],
      ["3x3 unsharp mask", (g) => unsharp(g)],
    ];
    for (const [name, f] of pre) {
      let ok = 0;
      let pms = 0;
      let dms = 0;
      for (const g of frames) {
        const t0 = performance.now();
        const img = grayToRgba(f(g));
        const t1 = performance.now();
        if ((await decodeImage(img, DEFAULT_DECODER)).length) ok++;
        pms += t1 - t0;
        dms += performance.now() - t1;
      }
      out.preprocessing.push({
        scene,
        preprocessing: name,
        frames: NF,
        decoded: ok,
        decode_rate: round(ok / NF, 3),
        preprocess_ms_mean: round(pms / NF, 2),
        decode_ms_mean: round(dms / NF, 2),
        total_ms_mean: round((pms + dms) / NF, 2),
      });
    }
  }
  saveTable("micro-decoder-options", out.decoder_options);
  saveTable("micro-preprocessing", out.preprocessing);
  return out;
}

function crop(g: GrayImage, x0: number, y0: number, x1: number, y1: number, margin: number): GrayImage {
  const mx = (x1 - x0) * margin;
  const my = (y1 - y0) * margin;
  const a = Math.max(0, Math.floor(x0 - mx));
  const b = Math.max(0, Math.floor(y0 - my));
  const w = Math.min(g.width, Math.ceil(x1 + mx)) - a;
  const h = Math.min(g.height, Math.ceil(y1 + my)) - b;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) data.set(g.data.subarray((y + b) * g.width + a, (y + b) * g.width + a + w), y * w);
  return { width: w, height: h, data };
}
function downsample(g: GrayImage): GrayImage {
  const w = g.width >> 1;
  const h = g.height >> 1;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      data[y * w + x] =
        (g.data[2 * y * g.width + 2 * x]! +
          g.data[2 * y * g.width + 2 * x + 1]! +
          g.data[(2 * y + 1) * g.width + 2 * x]! +
          g.data[(2 * y + 1) * g.width + 2 * x + 1]!) >>
        2;
  return { width: w, height: h, data };
}
function stretch(g: GrayImage): GrayImage {
  const hist = new Uint32Array(256);
  for (const v of g.data) hist[v]!++;
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255 && (acc += hist[lo]!) < g.data.length * 0.01; lo++);
  for (let acc = 0; hi > 0 && (acc += hist[hi]!) < g.data.length * 0.01; hi--);
  const k = 255 / Math.max(1, hi - lo);
  return { width: g.width, height: g.height, data: g.data.map((v) => Math.max(0, Math.min(255, (v - lo) * k))) };
}
function unsharp(g: GrayImage): GrayImage {
  const { width: w, height: h, data: d } = g;
  const out = new Uint8Array(d);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = 5 * d[i]! - d[i - 1]! - d[i + 1]! - d[i - w]! - d[i + w]!;
      out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  return { width: w, height: h, data: out };
}

if (import.meta.main) {
  const t0 = performance.now();
  const r = await runMicro();
  for (const [k, rows] of Object.entries(r)) console.log(`${k}: ${rows.length} rows`);
  console.log(`component benchmarks finished in ${round((performance.now() - t0) / 1000, 1)} s`);
}
