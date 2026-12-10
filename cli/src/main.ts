/**
 * photon - command-line interface to the PhotonTransfer protocol engine.
 * Every command accepts --json for machine-readable output on stdout.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  bytesEqual,
  createSender,
  describePacket,
  fromHex,
  Receiver,
  Rng,
  sha256,
  toHex,
  type Sender,
  type SenderOptions,
  type TransportName,
  DEFAULT_MANIFEST_INTERVAL,
} from "@photon/core";
import {
  DEFAULT_DECODER,
  decodeImage,
  encodeFrame,
  PROFILES,
  rasterize,
  symbolSizeFor,
  validateFrameConfig,
  type Ecc,
  type FrameEncoding,
  type FrameOptions,
} from "@photon/qr";
import { describeLoss, encodeGrayPng, IDEAL_POSE, runOpticalTrial, runTransportTrial, encodeGif, y4mFrame, y4mHeader, type LossSpec } from "@photon/sim";
import { hasFfmpeg, imagesFrom, isPacketStream, readPacketStream, writePacketStream } from "./io.ts";

const HELP = `photon - offline optical file transfer over animated QR codes

Usage: photon <command> [options]

Commands
  encode <file> -o <out.potp>     Encode a file into a stream of protocol packets
  render <file> -o <dir|out.gif|out.y4m>  Render the transmission as PNG frames, an animated GIF, or video (Y4M; MP4 with ffmpeg)
  decode <input> -o <dir>         Reconstruct a file from a .potp stream, PNG frames or a video
  scan <input> -o <dir>           Alias of decode, for recordings and frame directories
  inspect <packet|hex|.potp>      Show the header fields of protocol packets
  simulate                        Run transport (packet-loss) or optical simulations
  benchmark [--smoke]             Run the reproducible benchmark suite
  verify <a> <b>                  Compare two files by SHA-256

Transmission options (encode, render, simulate)
  --profile <compat|balanced|fast>   Preset (default balanced)
  --qr-version <1-40>  --ecc <L|M|Q|H>  --encoding <binary|base45>  --fps <n>
  --transport <rlf|lt|seq>   Erasure code (default rlf)
  --block <n>                Max source symbols per block (default 1024)
  --compression <auto|none|deflate>
  --password <text>          Encrypt with AES-256-GCM (or set PHOTON_PASSWORD)
  --manifest-interval <n>    One manifest every n frames (default 23)
  --session <hex>            Fixed session id (reproducible output)
  --frames <n>               Frames to emit (default: one pass plus 30% repair)
  --scale <px>               Pixels per QR module when rendering (default 4)
  --canvas <WxH>             Centre the code on a white video canvas of this size (video output)

Simulation options
  --size <bytes>  --loss <0-1>  --burst <frames>  --trials <n>  --seed <n>  --budget <x>
  --optical                  Simulate the camera path with real QR encode/decode
  --lt-decoder <gauss|peel>

General
  --json   Machine-readable output      --force   Overwrite existing output
  -h, --help
`;

function parseCli() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        out: { type: "string", short: "o" },
        profile: { type: "string" },
        "qr-version": { type: "string" },
        ecc: { type: "string" },
        encoding: { type: "string" },
        fps: { type: "string" },
        transport: { type: "string" },
        block: { type: "string" },
        compression: { type: "string" },
        password: { type: "string" },
        "manifest-interval": { type: "string" },
        session: { type: "string" },
        frames: { type: "string" },
        scale: { type: "string" },
        canvas: { type: "string" },
        size: { type: "string" },
        loss: { type: "string" },
        burst: { type: "string" },
        trials: { type: "string" },
        seed: { type: "string" },
        budget: { type: "string" },
        optical: { type: "boolean" },
        "lt-decoder": { type: "string" },
        smoke: { type: "boolean" },
        json: { type: "boolean" },
        force: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    process.stderr.write(`photon: ${(e as Error).message} (try --help)\n`);
    process.exit(64);
  }
}
const { values: opt, positionals } = parseCli();
/** The password comes from --password or, to keep it out of the process list and shell history, PHOTON_PASSWORD. */
const password: string | undefined = opt.password ?? process.env.PHOTON_PASSWORD;

class UsageError extends Error {}

function emit(human: string, data: unknown): void {
  process.stdout.write(opt.json ? JSON.stringify(data, null, 2) + "\n" : human + "\n");
}

function int(name: keyof typeof opt, fallback: number): number {
  const v = opt[name];
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new UsageError(`--${name} must be a number`);
  return n;
}

interface Config {
  frame: FrameOptions;
  fps: number;
  sender: Omit<SenderOptions, "name">;
}

function config(): Config {
  const pid = (opt.profile ?? "balanced") as keyof typeof PROFILES;
  const p = PROFILES[pid];
  if (!p) throw new UsageError(`unknown profile "${opt.profile}" (compat, balanced, fast)`);
  const version = int("qr-version", p.version);
  const ecc = (opt.ecc ?? p.ecc).toUpperCase() as Ecc;
  const encoding = (opt.encoding ?? p.encoding) as FrameEncoding;
  const fps = int("fps", p.fps);
  if (!["L", "M", "Q", "H"].includes(ecc)) throw new UsageError("--ecc must be L, M, Q or H");
  if (encoding !== "binary" && encoding !== "base45") throw new UsageError("--encoding must be binary or base45");
  const problem = validateFrameConfig(version, ecc, encoding, fps);
  if (problem) throw new UsageError(problem);
  const transport = (opt.transport ?? "rlf") as TransportName;
  if (!["rlf", "lt", "seq"].includes(transport)) throw new UsageError("--transport must be rlf, lt or seq");
  const compression = (opt.compression ?? "auto") as "auto" | "none" | "deflate";
  if (!["auto", "none", "deflate"].includes(compression)) throw new UsageError("--compression must be auto, none or deflate");
  const symbolSize = symbolSizeFor(version, ecc, encoding);
  return {
    frame: { version, ecc, encoding },
    fps,
    sender: {
      transport,
      symbolSize,
      maxPacketBytes: symbolSize + 16,
      maxBlockSymbols: int("block", 1024),
      compression,
      password,
      manifestInterval: int("manifest-interval", DEFAULT_MANIFEST_INTERVAL),
      sessionId: sessionOpt(),
    },
  };
}

function needFile(i: number, what: string): string {
  const p = positionals[i];
  if (!p) throw new UsageError(`missing ${what}`);
  if (!existsSync(p)) throw new UsageError(`no such file: ${p}`);
  return p;
}

function mime(name: string): string {
  const m: Record<string, string> = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".txt": "text/plain",
    ".json": "application/json",
    ".csv": "text/csv",
    ".zip": "application/zip",
    ".mp4": "video/mp4",
    ".mp3": "audio/mpeg",
    ".html": "text/html",
    ".md": "text/markdown",
    ".wav": "audio/wav",
    ".gif": "image/gif",
  };
  return m[extname(name).toLowerCase()] ?? "application/octet-stream";
}

async function open(path: string): Promise<{ sender: Sender; cfg: Config; frames: number }> {
  const cfg = config();
  const file = readFileSync(path);
  const sender = await createSender(file, { ...cfg.sender, name: basename(path), mime: mime(path) });
  const frames = int("frames", Math.ceil(sender.framesForOnePass * 1.3) + 2);
  return { sender, cfg, frames };
}

function senderSummary(sender: Sender, cfg: Config, frames: number) {
  const s = sender.stats;
  return {
    sessionId: sender.sessionId.toString(16).padStart(8, "0"),
    transport: sender.transport,
    qr: `${cfg.frame.version}-${cfg.frame.ecc}`,
    encoding: cfg.frame.encoding,
    fps: cfg.fps,
    originalBytes: s.originalLength,
    transferBytes: s.transferLength,
    compressed: s.compressed,
    compression: s.compressionReason,
    encrypted: s.encrypted,
    symbolSize: sender.manifest.symbolSize,
    sourceSymbols: sender.plan.totalSymbols,
    blocks: sender.plan.blockCount,
    frames,
    framesForOnePass: sender.framesForOnePass,
    secondsAtFps: +(frames / cfg.fps).toFixed(2),
    prepareMs: +s.prepareMs.toFixed(1),
  };
}

function sessionOpt(): number | undefined {
  if (opt.session === undefined) return undefined;
  if (!/^[0-9a-fA-F]{1,8}$/.test(opt.session)) throw new UsageError("--session must be 1 to 8 hexadecimal digits");
  return parseInt(opt.session, 16) >>> 0;
}

function ltDecoderOpt(): "gauss" | "peel" {
  const v = opt["lt-decoder"] ?? "gauss";
  if (v !== "gauss" && v !== "peel") throw new UsageError("--lt-decoder must be gauss or peel");
  return v;
}

function guardOutput(path: string): void {
  if (existsSync(path) && !opt.force) throw new UsageError(`${path} already exists (use --force to overwrite)`);
  mkdirSync(dirname(resolve(path)), { recursive: true });
}

async function cmdEncode(): Promise<void> {
  const input = needFile(1, "input file");
  const out = opt.out ?? input + ".potp";
  guardOutput(out);
  const { sender, cfg, frames } = await open(input);
  const packets: Uint8Array[] = [];
  for (let n = 0; n < frames; n++) packets.push(sender.frame(n).bytes.slice());
  writeFileSync(out, writePacketStream(packets));
  const info = { ...senderSummary(sender, cfg, frames), output: out };
  emit(`Wrote ${frames} packets (${info.sourceSymbols} source symbols, session ${info.sessionId}) to ${out}`, info);
}

async function cmdRender(): Promise<void> {
  const input = needFile(1, "input file");
  const out = opt.out;
  if (!out) throw new UsageError("render needs -o <directory | file.gif | file.y4m | file.mp4>");
  const { sender, cfg, frames } = await open(input);
  const scale = int("scale", 4);
  const ext = extname(out).toLowerCase();
  const t0 = performance.now();
  const image = (n: number) => rasterize(encodeFrame(sender.frame(n).bytes, cfg.frame), scale);
  const first = image(0);
  let format: string;
  if (ext === ".y4m" || ext === ".mp4" || ext === ".webm") {
    guardOutput(out);
    let W = first.width + (first.width % 2);
    let H = W;
    if (opt.canvas) {
      const m = /^(\d+)x(\d+)$/.exec(opt.canvas);
      if (!m) throw new UsageError("--canvas must look like 1280x720");
      W = Number(m[1]) + (Number(m[1]) % 2);
      H = Number(m[2]) + (Number(m[2]) % 2);
      if (first.width > W || first.width > H) throw new UsageError(`the code is ${first.width}px wide and does not fit a ${opt.canvas} canvas; lower --scale`);
    }
    const ox = Math.floor((W - first.width) / 2);
    const oy = Math.floor((H - first.height) / 2);
    const pad = (img: ReturnType<typeof image>) => {
      if (img.width === W && img.height === H) return img;
      const data = new Uint8Array(W * H).fill(255);
      for (let y = 0; y < img.height; y++) data.set(img.data.subarray(y * img.width, (y + 1) * img.width), (y + oy) * W + ox);
      return { width: W, height: H, data };
    };
    const y4mPath = ext === ".y4m" ? out : out + ".tmp.y4m";
    const parts: Uint8Array[] = [y4mHeader(W, H, cfg.fps)];
    for (let n = 0; n < frames; n++) parts.push(y4mFrame(pad(image(n))));
    writeFileSync(y4mPath, Buffer.concat(parts));
    format = "y4m";
    if (ext !== ".y4m") {
      if (!hasFfmpeg()) throw new UsageError(`writing ${ext} needs ffmpeg on PATH; the uncompressed video was kept at ${y4mPath}`);
      const codec = ext === ".mp4" ? ["-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p"] : ["-c:v", "libvpx-vp9", "-crf", "20", "-b:v", "0"];
      const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", y4mPath, ...codec, out]);
      if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.toString().trim()}`);
      spawnSync("rm", [y4mPath]);
      format = ext.slice(1);
    }
  } else if (ext === ".gif") {
    guardOutput(out);
    writeFileSync(
      out,
      encodeGif(
        Array.from({ length: frames }, (_, n) => image(n)),
        cfg.fps,
      ),
    );
    format = "gif";
  } else {
    if (existsSync(out) && readdirSync(out).some((f) => /^frame-\d+\.png$/.test(f)) && !opt.force) {
      throw new UsageError(`${out} already holds rendered frames (use --force to overwrite)`);
    }
    mkdirSync(out, { recursive: true });
    const width = String(frames - 1).length;
    for (let n = 0; n < frames; n++) writeFileSync(join(out, `frame-${String(n).padStart(Math.max(5, width), "0")}.png`), encodeGrayPng(image(n)));
    format = "png";
  }
  const ms = performance.now() - t0;
  const info = {
    ...senderSummary(sender, cfg, frames),
    output: out,
    format,
    pixels: first.width,
    renderMs: +ms.toFixed(0),
    framesPerSecondRendered: +((frames / ms) * 1000).toFixed(1),
  };
  emit(`Rendered ${frames} frames (${first.width}px, QR ${info.qr}, ${format}) to ${out} in ${info.renderMs} ms`, info);
}

async function cmdDecode(): Promise<void> {
  const input = positionals[1];
  if (!input) throw new UsageError("missing input (.potp stream, PNG directory or video)");
  if (!existsSync(input)) throw new UsageError(`no such file or directory: ${input}`);
  const outDir = opt.out ?? ".";
  const receiver = new Receiver({ ltDecoder: ltDecoderOpt() });
  let images = 0;
  let decodedImages = 0;
  const t0 = performance.now();
  const direct = !existsSync(input)
    ? null
    : (() => {
        try {
          const b = readFileSync(input);
          return isPacketStream(b) ? b : null;
        } catch {
          return null;
        }
      })();
  if (direct) {
    for (const p of readPacketStream(direct)) {
      receiver.push(p);
      if (receiver.assembled) break;
    }
  } else {
    for (const img of imagesFrom(input)) {
      images++;
      const found = await decodeImage(img, DEFAULT_DECODER, 4);
      if (found.length > 0) decodedImages++;
      for (const f of found) receiver.push(f.packet);
      if (receiver.assembled) break;
    }
  }
  const st = receiver.status;
  const stats = {
    images,
    decodedImages,
    packets: st.packets,
    rejectedBy: st.rejectedBy,
    symbols: `${st.symbolsRecovered}/${st.totalSymbols}`,
    blocks: `${st.blocksDone}/${st.blocksTotal}`,
  };
  if (!receiver.assembled) {
    emit(`Incomplete: recovered ${stats.symbols} symbols (${stats.blocks} blocks). No file was written.`, { success: false, state: st.state, ...stats });
    process.exitCode = 2;
    return;
  }
  if (st.encrypted) {
    if (!password) throw new UsageError("this transfer is encrypted; supply --password or set PHOTON_PASSWORD");
    if (!(await receiver.unlock(password))) {
      emit("Wrong password. No file was written.", { success: false, error: "wrong-password", ...stats });
      process.exitCode = 3;
      return;
    }
  }
  const file = await receiver.finalize();
  mkdirSync(outDir, { recursive: true });
  let target = join(outDir, file.name);
  if (existsSync(target) && !opt.force) {
    const ext = extname(file.name);
    for (let i = 1; existsSync(target); i++) target = join(outDir, `${file.name.slice(0, file.name.length - ext.length)} (${i})${ext}`);
  }
  writeFileSync(target, file.bytes);
  const info = {
    success: true,
    verified: true,
    output: target,
    bytes: file.bytes.length,
    sha256: toHex(file.sha256),
    ms: +(performance.now() - t0).toFixed(0),
    ...stats,
  };
  emit(`Verified (SHA-256 ${info.sha256.slice(0, 16)}...) and wrote ${info.bytes} bytes to ${target}`, info);
}

function cmdInspect(): void {
  const arg = positionals[1];
  if (!arg) throw new UsageError("missing packet file, hex string or .potp stream");
  let packets: Uint8Array[];
  if (existsSync(arg)) {
    const b = readFileSync(arg);
    packets = isPacketStream(b) ? readPacketStream(b) : [new Uint8Array(b)];
  } else {
    try {
      packets = [fromHex(arg)];
    } catch {
      throw new UsageError(`"${arg}" is neither a file nor a hex string`);
    }
  }
  const limit = int("frames", packets.length > 1 ? 12 : 1);
  const out = packets.slice(0, limit).map((p) => describePacket(p));
  emit(
    out
      .map(
        (d, i) =>
          `#${i} ` +
          Object.entries(d)
            .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`)
            .join(" "),
      )
      .join("\n") + (packets.length > limit ? `\n... ${packets.length - limit} more (use --frames)` : ""),
    packets.length === 1 ? out[0] : { count: packets.length, packets: out },
  );
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}

async function cmdSimulate(): Promise<void> {
  const cfg = config();
  const size = int("size", 100 * 1024);
  const rate = int("loss", 0.2);
  const burst = int("burst", 0);
  const trials = int("trials", 20);
  const seed = int("seed", 1);
  const budget = int("budget", 3);
  const loss: LossSpec = rate <= 0 ? { kind: "none" } : burst > 1 ? { kind: "burst", rate, burst } : { kind: "random", rate };
  const file = positionals[1] ? readFileSync(needFile(1, "file")) : new Rng(seed).bytes(size);
  if (opt.optical) {
    const results = [];
    for (let i = 0; i < trials; i++) {
      results.push(
        await runOpticalTrial({
          file,
          sender: { ...cfg.sender, name: "sim.bin" },
          display: { fps: cfg.fps, scale: int("scale", 4), frame: cfg.frame },
          camera: {
            width: 1280,
            height: 720,
            fps: 30,
            exposureMs: 8,
            readoutMs: 16,
            phase: ((seed + i) * 0.37) % 1,
            pose: { ...IDEAL_POSE, rotation: 2, yaw: 6, pitch: 3 },
            impairments: { blurSigma: 0.6, noiseSigma: 4, jpegQuality: 90 },
          },
          decoder: DEFAULT_DECODER,
          seed: seed + i,
          maxSeconds: Math.max(20, (file.length / 2000) * budget),
        }),
      );
    }
    const ok = results.filter((r) => r.success);
    const g = ok.map((r) => r.goodputBps).sort((a, b) => a - b);
    const info = {
      kind: "optical-simulation",
      note: "simulated camera, real QR encode/decode; not a physical measurement",
      fileBytes: file.length,
      qr: `${cfg.frame.version}-${cfg.frame.ecc}`,
      fps: cfg.fps,
      trials,
      successes: ok.length,
      goodputBytesPerSecond: { median: Math.round(quantile(g, 0.5)), p10: Math.round(quantile(g, 0.1)), p90: Math.round(quantile(g, 0.9)) },
      decodeRate: +(results.reduce((a, r) => a + r.decodeRate, 0) / results.length).toFixed(3),
      results,
    };
    emit(
      `Optical simulation (not a physical measurement): ${ok.length}/${trials} verified, median goodput ${info.goodputBytesPerSecond.median} B/s, frame decode rate ${info.decodeRate}`,
      info,
    );
    return;
  }
  const results = [];
  for (let i = 0; i < trials; i++) {
    const probe = await createSender(file, { ...cfg.sender, name: "sim.bin", sessionId: 1 });
    results.push(
      await runTransportTrial({
        file,
        sender: { ...cfg.sender, name: "sim.bin", sessionId: (seed * 7919 + i) >>> 0 },
        channel: { loss },
        seed: seed + i,
        maxFrames: Math.ceil(probe.framesForOnePass * budget) + 8,
        ltDecoder: ltDecoderOpt(),
      }),
    );
  }
  const ok = results.filter((r) => r.success);
  const fps = ok.map((r) => r.framesPerSymbol).sort((a, b) => a - b);
  const ov = ok.map((r) => r.receptionOverhead).sort((a, b) => a - b);
  const info = {
    kind: "transport-simulation",
    fileBytes: file.length,
    transport: cfg.sender.transport,
    symbolSize: cfg.sender.symbolSize,
    loss: describeLoss(loss),
    budgetPasses: budget,
    trials,
    successes: ok.length,
    successRate: ok.length / trials,
    framesPerSourceSymbol: { median: +quantile(fps, 0.5).toFixed(3), p90: +quantile(fps, 0.9).toFixed(3) },
    receptionOverhead: { median: +quantile(ov, 0.5).toFixed(4), p90: +quantile(ov, 0.9).toFixed(4) },
    results,
  };
  emit(
    `Transport simulation: ${info.transport}, loss ${info.loss}: ${ok.length}/${trials} verified within ${budget}x budget; median ${info.framesPerSourceSymbol.median} frames per source symbol, reception overhead ${(info.receptionOverhead.median * 100).toFixed(2)}%`,
    info,
  );
  if (ok.length < trials) process.exitCode = 2;
}

async function cmdVerify(): Promise<void> {
  const a = readFileSync(needFile(1, "first file"));
  const b = readFileSync(needFile(2, "second file"));
  const [ha, hb] = [toHex(await sha256(a)), toHex(await sha256(b))];
  const same = bytesEqual(a, b);
  emit(
    same
      ? `IDENTICAL  ${a.length} bytes  sha256 ${ha}`
      : `DIFFERENT\n  ${positionals[1]}: ${a.length} bytes  ${ha}\n  ${positionals[2]}: ${b.length} bytes  ${hb}`,
    { identical: same, a: { bytes: a.length, sha256: ha }, b: { bytes: b.length, sha256: hb } },
  );
  if (!same) process.exitCode = 1;
}

function cmdBenchmark(): void {
  const script = join(dirname(fileURLToPath(import.meta.url)), "../../benchmarks/run-all.ts");
  const r = spawnSync(process.execPath, [script, ...(opt.smoke ? ["--smoke"] : [])], { stdio: "inherit" });
  process.exitCode = r.status ?? 1;
}

async function main(): Promise<void> {
  const cmd = positionals[0];
  if (opt.help || !cmd) {
    process.stdout.write(HELP);
    return;
  }
  switch (cmd) {
    case "encode":
      return cmdEncode();
    case "render":
      return cmdRender();
    case "decode":
    case "scan":
      return cmdDecode();
    case "inspect":
      return cmdInspect();
    case "simulate":
      return cmdSimulate();
    case "benchmark":
      return cmdBenchmark();
    case "verify":
      return cmdVerify();
    default:
      throw new UsageError(`unknown command "${cmd}" (try --help)`);
  }
}

main().catch((e: Error) => {
  if (opt.json) process.stdout.write(JSON.stringify({ success: false, error: e.message }) + "\n");
  else process.stderr.write(`photon: ${e.message}\n`);
  process.exitCode = e instanceof UsageError ? 64 : 1;
});
