/** File-format helpers for the CLI: packet streams, frame directories, video containers. */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { concatBytes, readU16, writeU16 } from "@photon/core";
import { grayToRgba, type RgbaImage } from "@photon/qr";
import { decodeGif, decodePng, parseY4m } from "@photon/sim";

/** ".potp" packet stream: "POTPS1\n" then repeated (u16 big-endian length, packet bytes). */
const STREAM_MAGIC = new TextEncoder().encode("POTPS1\n");

export function writePacketStream(packets: Uint8Array[]): Uint8Array {
  const parts: Uint8Array[] = [STREAM_MAGIC];
  for (const p of packets) {
    const len = new Uint8Array(2);
    writeU16(len, 0, p.length);
    parts.push(len, p);
  }
  return concatBytes(parts);
}

export function readPacketStream(buf: Uint8Array): Uint8Array[] {
  for (let i = 0; i < STREAM_MAGIC.length; i++) if (buf[i] !== STREAM_MAGIC[i]) throw new Error("not a .potp packet stream");
  const out: Uint8Array[] = [];
  let o = STREAM_MAGIC.length;
  while (o + 2 <= buf.length) {
    const len = readU16(buf, o);
    o += 2;
    if (o + len > buf.length) throw new Error("truncated packet stream");
    out.push(buf.subarray(o, o + len));
    o += len;
  }
  return out;
}

export function isPacketStream(buf: Uint8Array): boolean {
  return buf.length >= STREAM_MAGIC.length && STREAM_MAGIC.every((b, i) => buf[i] === b);
}

export function hasFfmpeg(): boolean {
  return spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
}

/** Yields camera/display images from a directory of PNGs, an animated .gif, a .y4m file, or (via ffmpeg) any other video. */
export function* imagesFrom(path: string): Generator<RgbaImage> {
  if (!existsSync(path)) throw new Error(`no such file or directory: ${path}`);
  if (statSync(path).isDirectory()) {
    const files = readdirSync(path)
      .filter((f) => f.toLowerCase().endsWith(".png"))
      .sort();
    if (files.length === 0) throw new Error(`no PNG frames found in ${path}`);
    for (const f of files) yield decodePng(readFileSync(join(path, f)));
    return;
  }
  const ext = extname(path).toLowerCase();
  if (ext === ".png") {
    yield decodePng(readFileSync(path));
    return;
  }
  if (ext === ".gif") {
    for (const f of decodeGif(readFileSync(path)).frames) yield grayToRgba(f);
    return;
  }
  let y4m: Uint8Array;
  if (ext === ".y4m") {
    y4m = readFileSync(path);
  } else {
    if (!hasFfmpeg()) throw new Error(`reading ${ext} video needs ffmpeg on PATH (Y4M and PNG frames work without it)`);
    const r = spawnSync("ffmpeg", ["-v", "error", "-i", path, "-pix_fmt", "yuv420p", "-f", "yuv4mpegpipe", "-"], {
      maxBuffer: 8 * 1024 ** 3,
    });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.toString().trim()}`);
    y4m = r.stdout;
  }
  const v = parseY4m(y4m);
  for (let i = 0; i < v.frames; i++) yield grayToRgba(v.frame(i));
}
