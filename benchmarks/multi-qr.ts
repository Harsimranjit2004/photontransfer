/**
 * EXPERIMENTAL (research only, not part of the product path): spatial multiplexing.
 * Instead of one dense QR code per display frame, show a g x g grid of smaller standard
 * QR codes in the same screen area, each carrying a different POTP packet. The receiver
 * needs no protocol change: every code is an ordinary frame and the fountain code does
 * not care which packets arrive together.
 *
 * Question: at equal screen area, does a grid beat a single dense code?
 * Simulated camera, real encoder and decoder. Not a physical measurement.
 *
 *   node benchmarks/multi-qr.ts [--smoke]
 */
import { cpus } from "node:os";
import { bytesEqual, createSender, Receiver, Rng, type Sender } from "@photon/core";
import { DEFAULT_DECODER, decodeImage, encodeFrame, grayToRgba, packetCapacity, rasterize, symbolSizeFor, warmUpDecoder, type GrayImage } from "@photon/qr";
import { VirtualCamera, type CameraSpec, type DisplaySpec } from "@photon/sim";
import { lineChart, mean, median, pool, round, save, saveTable, SIM_NOTE, SMOKE, taskArg, type Row } from "./lib.ts";

interface Task {
  layout: string;
  grid: number;
  version: number;
  displayFps: number;
  camW: number;
  camH: number;
  exposureMs: number;
  seed: number;
}

/** A virtual camera whose display shows grid*grid codes; tile i of display frame n carries sender frame n*grid^2 + i. */
class GridCamera extends VirtualCamera {
  private readonly tiles = new Map<number, GrayImage>();
  private readonly src: Sender;
  private readonly spec: DisplaySpec;
  private readonly grid: number;
  constructor(sender: Sender, display: DisplaySpec, camera: CameraSpec, seed: number, grid: number) {
    super(sender, display, camera, seed);
    this.src = sender;
    this.spec = display;
    this.grid = grid;
  }
  override displayFrame(n: number): GrayImage {
    let img = this.tiles.get(n);
    if (img) return img;
    const g = this.grid;
    const cells = Array.from({ length: g * g }, (_, i) => rasterize(encodeFrame(this.src.frame(n * g * g + i).bytes, this.spec.frame), this.spec.scale));
    const side = cells[0]!.width;
    img = { width: side * g, height: side * g, data: new Uint8Array(side * g * side * g).fill(255) };
    cells.forEach((c, i) => {
      const ox = (i % g) * side;
      const oy = Math.floor(i / g) * side;
      for (let y = 0; y < side; y++) img!.data.set(c.data.subarray(y * side, (y + 1) * side), (oy + y) * side * g + ox);
    });
    if (this.tiles.size >= 3) this.tiles.delete(this.tiles.keys().next().value!);
    this.tiles.set(n, img);
    return img;
  }
}

const t = taskArg<Task>();
if (t) {
  await warmUpDecoder();
  const T = symbolSizeFor(t.version, "L", "binary");
  const size = SMOKE ? 12_000 : 60_000; // same file for every layout
  const file = new Rng(t.seed).bytes(size);
  const sender = await createSender(file, {
    name: "multi.bin",
    transport: "rlf",
    symbolSize: T,
    compression: "none",
    sessionId: 0x7000 + t.seed,
    maxPacketBytes: packetCapacity(t.version, "L", "binary"),
    manifestInterval: 24 * t.grid * t.grid,
  });
  const camera: CameraSpec = {
    width: t.camW,
    height: t.camH,
    fps: 30,
    exposureMs: t.exposureMs,
    readoutMs: 20,
    phase: (t.seed * 0.377) % 1,
    pose: { fill: 0.9, rotation: 2, yaw: 5, pitch: 3 },
    impairments: { blurSigma: 0.7, noiseSigma: 4, jpegQuality: 85 },
  };
  const cam = new GridCamera(sender, { fps: t.displayFps, scale: 4, frame: { version: t.version, ecc: "L", encoding: "binary" } }, camera, t.seed, t.grid);
  const receiver = new Receiver();
  const ideal = size / (T * t.grid * t.grid * t.displayFps);
  const maxFrames = Math.ceil((ideal * 5 + 3) * 30);
  let k = 0;
  let codes = 0;
  let ms = 0;
  while (!receiver.assembled && k < maxFrames) {
    const img = grayToRgba(cam.capture(k++));
    const t0 = performance.now();
    const res = await decodeImage(img, DEFAULT_DECODER, t.grid * t.grid);
    ms += performance.now() - t0;
    codes += res.length;
    for (const r of res) receiver.push(r.packet);
  }
  const seconds = cam.timeOf(Math.max(0, k - 1)) + 0.03;
  let verified = false;
  if (receiver.assembled) verified = bytesEqual((await receiver.finalize()).bytes, file);
  const module = cam.displayFrame(0).width / 4;
  console.log(
    JSON.stringify({
      verified,
      seconds,
      goodput: verified ? size / seconds : 0,
      codesPerCapture: codes / k,
      decodeMs: ms / k,
      modulesAcross: module,
      payloadPerDisplayFrame: T * t.grid * t.grid,
      useful: receiver.status.packets.useful,
      dup: receiver.status.packets.duplicate + receiver.status.packets.redundant,
    }),
  );
  process.exit(0);
}

interface Res {
  verified: boolean;
  seconds: number;
  goodput: number;
  codesPerCapture: number;
  decodeMs: number;
  modulesAcross: number;
  payloadPerDisplayFrame: number;
  useful: number;
  dup: number;
}

export async function runMulti(): Promise<Row[]> {
  // Layouts chosen to have nearly the same number of modules across the screen (same module pitch).
  const layouts = [
    { layout: "1 x 32-L", grid: 1, version: 32 },
    { layout: "2x2 x 14-L", grid: 2, version: 14 },
    { layout: "3x3 x 8-L", grid: 3, version: 8 },
    { layout: "1 x 40-L", grid: 1, version: 40 },
    { layout: "2x2 x 18-L", grid: 2, version: 18 },
    { layout: "2x2 x 22-L", grid: 2, version: 22 },
  ];
  const tasks: Task[] = [];
  for (const cam of SMOKE
    ? [[1280, 720]]
    : [
        [1280, 720],
        [1920, 1080],
      ])
    for (const l of SMOKE ? layouts.slice(0, 2) : layouts)
      for (const [displayFps, exposureMs] of SMOKE
        ? [[15, 8]]
        : [
            [10, 8],
            [15, 8],
            [20, 8],
            [30, 8],
            [15, 25],
          ])
        for (let s = 1; s <= (SMOKE ? 1 : 3); s++)
          tasks.push({ ...l, displayFps: displayFps!, exposureMs: exposureMs!, camW: cam[0]!, camH: cam[1]!, seed: s });
  const results = await pool<Task, Res>(import.meta.filename, tasks, Math.max(2, cpus().length - 2));
  const groups = new Map<string, { t: Task; rs: Res[] }>();
  tasks.forEach((tk, i) => {
    const key = `${tk.camH}|${tk.layout}|${tk.displayFps}|${tk.exposureMs}`;
    if (!groups.has(key)) groups.set(key, { t: tk, rs: [] });
    groups.get(key)!.rs.push(results[i]!);
  });
  const rows: Row[] = [...groups.values()].map(({ t: tk, rs }) => {
    const ok = rs.filter((r) => r.verified);
    return {
      camera: `${tk.camH}p`,
      layout: tk.layout,
      display_fps: tk.displayFps,
      exposure_ms: tk.exposureMs,
      modules_across: rs[0]!.modulesAcross,
      payload_bytes_per_display_frame: rs[0]!.payloadPerDisplayFrame,
      raw_display_Bps: rs[0]!.payloadPerDisplayFrame * tk.displayFps,
      success: `${ok.length}/${rs.length}`,
      codes_decoded_per_capture: round(mean(rs.map((r) => r.codesPerCapture)), 2),
      goodput_Bps_expected: Math.round(mean(rs.map((r) => r.goodput))),
      goodput_Bps_median: ok.length ? Math.round(median(ok.map((r) => r.goodput))) : 0,
      decode_ms_per_capture: round(mean(rs.map((r) => r.decodeMs)), 1),
    };
  });
  saveTable("optical-multi", rows);
  for (const cam of ["720p", "1080p"]) {
    const series = layouts.map((l) => ({
      name: l.layout,
      points: rows
        .filter((r) => r.camera === cam && r.layout === l.layout && r.exposure_ms === 8)
        .map((r) => [Number(r.display_fps), Number(r.goodput_Bps_expected)] as [number, number]),
    }));
    if (series.some((s) => s.points.length))
      save(
        `charts/optical-multi-${cam}.svg`,
        lineChart({
          title: `Experimental: grids of codes vs one dense code, ${cam} simulated camera at 30 fps`,
          xLabel: "display frames per second",
          yLabel: "verified file bytes per second (failures count as 0)",
          series,
          note: SIM_NOTE,
        }),
      );
  }
  return rows;
}

if (import.meta.main) {
  const t0 = performance.now();
  const rows = await runMulti();
  console.log(`multi-QR experiment: ${rows.length} rows in ${round((performance.now() - t0) / 1000, 1)} s`);
}
