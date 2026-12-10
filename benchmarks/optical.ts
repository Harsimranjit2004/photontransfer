/**
 * Software optical benchmarks. Every trial renders the sender's real QR frames, images them
 * with a simulated camera (pose, rolling shutter, exposure, blur, noise, JPEG) and decodes
 * them with the production decoder (ZXing-C++ via WebAssembly).
 *
 * THESE ARE SIMULATIONS. They rank configurations and expose failure modes; they are not
 * measurements of any physical phone, screen or camera.
 *
 *   node benchmarks/optical.ts [--smoke] [--only density,fps,...]
 */
import { cpus } from "node:os";
import { Rng } from "@photon/core";
import { DEFAULT_DECODER, PROFILES, packetCapacity, symbolSizeFor, warmUpDecoder, type DecoderOptions, type Ecc, type FrameEncoding } from "@photon/qr";
import { runOpticalTrial, type Impairments, type Pose } from "@photon/sim";
import { lineChart, mean, median, pool, round, save, saveTable, SIM_NOTE, SMOKE, taskArg, type Row } from "./lib.ts";

interface Task {
  exp: string;
  label: Record<string, string | number>;
  version: number;
  ecc: Ecc;
  encoding: FrameEncoding;
  displayFps: number;
  camW: number;
  camH: number;
  camFps: number;
  exposureMs: number;
  readoutMs: number;
  pose: Pose;
  impairments: Impairments;
  decoder: DecoderOptions;
  cpuSlowdown: number;
  symbols: number;
  seed: number;
}

const BASE_POSE: Pose = { fill: 0.88, rotation: 2, yaw: 5, pitch: 3 };
const BASE_IMPAIR: Impairments = { blurSigma: 0.7, noiseSigma: 4, jpegQuality: 85 };

function task(exp: string, label: Task["label"], over: Partial<Task>, seed: number): Task {
  return {
    exp,
    label,
    version: 22,
    ecc: "L",
    encoding: "binary",
    displayFps: 12,
    camW: 1280,
    camH: 720,
    camFps: 30,
    exposureMs: 8,
    readoutMs: 20,
    pose: BASE_POSE,
    impairments: BASE_IMPAIR,
    decoder: DEFAULT_DECODER,
    cpuSlowdown: 0,
    symbols: SMOKE ? 12 : 40,
    seed,
    ...over,
  };
}

const t = taskArg<Task>();
if (t) {
  await warmUpDecoder();
  const T = symbolSizeFor(t.version, t.ecc, t.encoding);
  const size = T * t.symbols - 7;
  const ideal = t.symbols / t.displayFps;
  const r = await runOpticalTrial({
    file: new Rng(t.seed).bytes(size),
    sender: {
      name: "optical.bin",
      transport: "rlf",
      symbolSize: T,
      compression: "none",
      sessionId: 0x5000 + t.seed,
      maxPacketBytes: packetCapacity(t.version, t.ecc, t.encoding),
    },
    display: { fps: t.displayFps, scale: 4, frame: { version: t.version, ecc: t.ecc, encoding: t.encoding } },
    camera: {
      width: t.camW,
      height: t.camH,
      fps: t.camFps,
      exposureMs: t.exposureMs,
      readoutMs: t.readoutMs,
      phase: (t.seed * 0.377) % 1,
      pose: t.pose,
      impairments: t.impairments,
    },
    decoder: t.decoder,
    seed: t.seed,
    maxSeconds: ideal * 4 + 3,
    cpuSlowdown: t.cpuSlowdown,
  });
  console.log(JSON.stringify({ ...r, fileBytes: size, symbolSize: T, idealSeconds: ideal }));
  process.exit(0);
}

type Res = Awaited<ReturnType<typeof runOpticalTrial>> & { fileBytes: number; symbolSize: number; idealSeconds: number };

function aggregate(tasks: Task[], results: Res[]): Row[] {
  const groups = new Map<string, { t: Task; rs: Res[] }>();
  tasks.forEach((tk, i) => {
    const key = JSON.stringify(tk.label);
    if (!groups.has(key)) groups.set(key, { t: tk, rs: [] });
    groups.get(key)!.rs.push(results[i]!);
  });
  return [...groups.values()].map(({ t: tk, rs }) => {
    const ok = rs.filter((r) => r.verified);
    return {
      ...tk.label,
      trials: rs.length,
      success: `${ok.length}/${rs.length}`,
      qr_modules: rs[0]!.qrModules,
      camera_px_per_module: round(rs[0]!.pixelsPerModule, 2),
      payload_bytes_per_frame: rs[0]!.symbolSize,
      frame_decode_rate: round(mean(rs.map((r) => r.decodeRate)), 3),
      goodput_Bps_median: ok.length ? Math.round(median(ok.map((r) => r.goodputBps))) : 0,
      goodput_Bps_min: ok.length ? Math.round(Math.min(...ok.map((r) => r.goodputBps))) : 0,
      // Failed trials count as zero goodput: the figure a user would actually experience.
      goodput_Bps_expected: Math.round(mean(rs.map((r) => (r.verified ? r.goodputBps : 0)))),
      raw_display_Bps: Math.round(rs[0]!.symbolSize * tk.displayFps),
      seconds_median: ok.length ? round(median(ok.map((r) => r.seconds)), 2) : null,
      decode_ms_per_frame: round(mean(rs.map((r) => r.avgDecodeMs)), 1),
      frames_dropped_busy: Math.round(mean(rs.map((r) => r.framesDropped))),
    };
  });
}

/** Capture-quality tiers for the simulated camera. They are modelling assumptions, not measurements of real phones. */
export const TIERS: Record<string, Partial<Task>> = {
  "steady and sharp": {},
  "hand-held": {
    pose: { fill: 0.75, rotation: 4, yaw: 10, pitch: 5 },
    impairments: { blurSigma: 1.1, motionBlur: 2.5, motionAngle: 20, noiseSigma: 7, jpegQuality: 70 },
  },
  "poor (far, soft, noisy)": {
    pose: { fill: 0.6, rotation: 8, yaw: 15, pitch: 8 },
    impairments: { blurSigma: 1.6, motionBlur: 4, motionAngle: 20, noiseSigma: 12, jpegQuality: 55, brightness: -15, contrast: 0.8 },
  },
};

const CAMS = { "720p": [1280, 720], "1080p": [1920, 1080] } as const;
const seeds = (n: number): number[] => Array.from({ length: SMOKE ? 1 : n }, (_, i) => i + 1);

function experiments(): Record<string, Task[]> {
  const e: Record<string, Task[]> = {};
  // 1. QR density: which version maximises goodput for a given camera resolution?
  e.density = [];
  for (const [cam, [w, h]] of Object.entries(CAMS))
    for (const ecc of ["L", "M"] as Ecc[])
      for (const version of SMOKE ? [12, 30] : [6, 10, 14, 18, 22, 26, 30, 34, 38, 40])
        for (const s of seeds(3)) e.density.push(task("density", { camera: cam, ecc, version }, { camW: w, camH: h, version, ecc }, s));
  // 1b. The same sweep under three capture-quality tiers. The baseline above is a sharp, steady,
  // close capture; real hand-held use is worse, and the best density depends on how much worse.
  e.conditions = [];
  for (const [tier, over] of Object.entries(TIERS))
    for (const [cam, [w, h]] of Object.entries(CAMS))
      for (const ecc of ["L", "M"] as Ecc[])
        for (const version of SMOKE ? [12, 30] : [6, 10, 14, 18, 22, 26, 30, 34, 38, 40])
          for (const s of seeds(2)) e.conditions.push(task("conditions", { tier, camera: cam, ecc, version }, { camW: w, camH: h, version, ecc, ...over }, s));
  // 2. Display frame rate against camera frame rate.
  e.fps = [];
  for (const camFps of [30, 60])
    for (const displayFps of SMOKE ? [12, 30] : [6, 8, 10, 12, 15, 20, 24, 30])
      for (const s of seeds(4))
        e.fps.push(
          task(
            "fps",
            { camera_fps: camFps, display_fps: displayFps, version: 22 },
            { camFps, displayFps, exposureMs: camFps === 60 ? 6 : 8, readoutMs: camFps === 60 ? 12 : 20 },
            s,
          ),
        );
  // 2b. The same with a long exposure (dim room), where consecutive frames blend.
  for (const displayFps of SMOKE ? [15] : [8, 12, 15, 20, 30])
    for (const s of seeds(3))
      e.fps.push(task("fps", { camera_fps: 30, display_fps: displayFps, version: 22, exposure: "25 ms (dim)" }, { displayFps, exposureMs: 25 }, s));
  // 3. Error-correction level against defocus blur, fixed QR version (so higher levels carry less).
  // Version 20 is about 5.9 camera pixels per module here, so the range runs up to 0.75 of a module.
  e.ecc = [];
  for (const ecc of ["L", "M", "Q", "H"] as Ecc[])
    for (const blur of SMOKE ? [1.0] : [1, 2, 2.5, 3, 3.5, 4, 4.5])
      for (const s of seeds(2))
        e.ecc.push(task("ecc", { ecc, blur_sigma_px: blur, version: 20 }, { ecc, version: 20, impairments: { ...BASE_IMPAIR, blurSigma: blur } }, s));
  // 4. Frame encoding.
  e.encoding = [];
  for (const encoding of ["binary", "base45"] as FrameEncoding[])
    for (const version of SMOKE ? [22] : [12, 22, 32])
      for (const s of seeds(3)) e.encoding.push(task("encoding", { encoding, version }, { encoding, version }, s));
  // 5. Robustness of each shipped profile.
  e.robustness = [];
  const conditions: Array<[string, Partial<Task>]> = [
    ["baseline", {}],
    // At 88% fill a square turned 20 degrees no longer fits the frame height: its corners are cut off.
    ["rotated 20 deg (corners cut off by the frame)", { pose: { ...BASE_POSE, rotation: 20 } }],
    ["rotated 20 deg, whole code in view (fills 65%)", { pose: { ...BASE_POSE, rotation: 20, fill: 0.65 } }],
    ["rotated 45 deg, whole code in view (fills 60%)", { pose: { ...BASE_POSE, rotation: 45, fill: 0.6 } }],
    ["rotated 90 deg", { pose: { ...BASE_POSE, rotation: 90 } }],
    ["yaw 25 deg", { pose: { ...BASE_POSE, yaw: 25 } }],
    ["yaw 40 deg + pitch 15 deg", { pose: { ...BASE_POSE, yaw: 40, pitch: 15 } }],
    ["far (code fills 55%)", { pose: { ...BASE_POSE, fill: 0.55 } }],
    ["very far (code fills 35%)", { pose: { ...BASE_POSE, fill: 0.35 } }],
    ["defocus sigma 1.5 px", { impairments: { ...BASE_IMPAIR, blurSigma: 1.5 } }],
    ["motion blur 6 px", { impairments: { ...BASE_IMPAIR, motionBlur: 6, motionAngle: 30 } }],
    ["dark, low contrast", { impairments: { ...BASE_IMPAIR, brightness: -50, contrast: 0.5 } }],
    ["overexposed", { impairments: { ...BASE_IMPAIR, brightness: 70, contrast: 0.8 } }],
    ["sensor noise sigma 18", { impairments: { ...BASE_IMPAIR, noiseSigma: 18 } }],
    ["JPEG quality 35", { impairments: { ...BASE_IMPAIR, jpegQuality: 35 } }],
    ["corner covered 3%", { impairments: { ...BASE_IMPAIR, occlusion: 0.03 } }],
    ["corner covered 10%", { impairments: { ...BASE_IMPAIR, occlusion: 0.1 } }],
    ["1080p camera", { camW: 1920, camH: 1080 }],
    ["VGA camera 640x480", { camW: 640, camH: 480 }],
    ["15 fps camera", { camFps: 15 }],
  ];
  for (const p of Object.values(PROFILES))
    for (const [name, over] of SMOKE ? conditions.slice(0, 2) : conditions)
      for (const s of seeds(2))
        e.robustness.push(
          task("robustness", { profile: p.id, condition: name }, { version: p.version, ecc: p.ecc, encoding: p.encoding, displayFps: p.fps, ...over }, s),
        );
  // 6. Slow receivers: decoder N times slower than this machine, stale frames dropped.
  e.slow_receiver = [];
  for (const p of Object.values(PROFILES))
    for (const slow of SMOKE ? [10] : [0, 4, 10, 25])
      for (const s of seeds(2))
        e.slow_receiver.push(
          task(
            "slow_receiver",
            { profile: p.id, decoder_slowdown: slow },
            { version: p.version, ecc: p.ecc, encoding: p.encoding, displayFps: p.fps, cpuSlowdown: slow },
            s,
          ),
        );
  return e;
}

export async function runOptical(only?: string[]): Promise<Record<string, Row[]>> {
  const exps = experiments();
  const out: Record<string, Row[]> = {};
  for (const [name, tasks] of Object.entries(exps)) {
    if (only && !only.includes(name)) continue;
    const t0 = performance.now();
    // Timing-sensitive experiment runs with little parallelism so decode times stay honest.
    const width = name === "slow_receiver" ? 3 : Math.max(2, cpus().length - 2);
    const results = await pool<Task, Res>(import.meta.filename, tasks, width);
    out[name] = aggregate(tasks, results);
    saveTable(`optical-${name.replace(/_/g, "-")}`, out[name]);
    save(`raw/optical-${name}.json`, JSON.stringify(tasks.map((tk, i) => ({ task: tk, result: results[i] }))) + "\n");
    console.error(`optical/${name}: ${tasks.length} trials in ${round((performance.now() - t0) / 1000, 1)} s`);
  }
  if (out.density) {
    const series = ["720p", "1080p"].flatMap((cam) =>
      (["L", "M"] as const).map((ecc) => ({
        name: `${cam}, level ${ecc}`,
        points: out
          .density!.filter((r) => r.camera === cam && r.ecc === ecc)
          .map((r) => [Number(r.version), Number(r.goodput_Bps_expected)] as [number, number]),
      })),
    );
    save(
      "charts/optical-density.svg",
      lineChart({
        title: "Goodput vs QR version (simulated camera, 12 fps display, 30 fps camera)",
        xLabel: "QR version",
        yLabel: "verified file bytes per second (failures count as 0)",
        series,
        note: SIM_NOTE,
      }),
    );
  }
  if (out.conditions) {
    for (const cam of ["720p", "1080p"]) {
      const series = Object.keys(TIERS).flatMap((tier) =>
        (["L", "M"] as const).map((ecc) => ({
          name: `${tier}, ${ecc}`,
          points: out
            .conditions!.filter((r) => r.camera === cam && r.tier === tier && r.ecc === ecc)
            .map((r) => [Number(r.version), Number(r.goodput_Bps_expected)] as [number, number]),
        })),
      );
      save(
        `charts/optical-conditions-${cam}.svg`,
        lineChart({
          title: `Goodput vs QR version under three capture-quality tiers (${cam} simulated camera)`,
          xLabel: "QR version",
          yLabel: "verified file bytes per second (failures count as 0)",
          series,
          note: SIM_NOTE,
        }),
      );
    }
  }
  if (out.fps) {
    const series = [
      { name: "30 fps camera", f: (r: Row) => r.camera_fps === 30 && !r.exposure },
      { name: "60 fps camera", f: (r: Row) => r.camera_fps === 60 },
      { name: "30 fps camera, 25 ms exposure", f: (r: Row) => Boolean(r.exposure) },
    ].map((s) => ({ name: s.name, points: out.fps!.filter(s.f).map((r) => [Number(r.display_fps), Number(r.goodput_Bps_expected)] as [number, number]) }));
    save(
      "charts/optical-fps.svg",
      lineChart({
        title: "Goodput vs display frame rate (simulated camera, QR version 22-L)",
        xLabel: "display frames per second",
        yLabel: "verified file bytes per second (failures count as 0)",
        series,
        note: SIM_NOTE,
      }),
    );
  }
  if (out.ecc) {
    const series = (["L", "M", "Q", "H"] as const).map((ecc) => ({
      name: `level ${ecc}`,
      points: out.ecc!.filter((r) => r.ecc === ecc).map((r) => [Number(r.blur_sigma_px), Number(r.goodput_Bps_expected)] as [number, number]),
    }));
    save(
      "charts/optical-ecc.svg",
      lineChart({
        title: "Goodput vs defocus blur by error-correction level (simulated, version 20)",
        xLabel: "Gaussian blur sigma (camera pixels)",
        yLabel: "verified file bytes per second (failures count as 0)",
        series,
        note: SIM_NOTE,
      }),
    );
  }
  return out;
}

if (import.meta.main) {
  const i = process.argv.indexOf("--only");
  const t0 = performance.now();
  const r = await runOptical(i > 0 ? process.argv[i + 1]!.split(",") : undefined);
  for (const [k, rows] of Object.entries(r)) console.log(`${k}: ${rows.length} rows`);
  console.log(`optical benchmarks finished in ${round((performance.now() - t0) / 1000, 1)} s`);
}
