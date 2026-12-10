/** Shared helpers for the benchmark suite: statistics, environment capture, CSV, SVG charts, process pool. */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem, arch } from "node:os";
import { dirname, join } from "node:path";

export const ROOT = join(import.meta.dirname, "..");
export const SMOKE = process.argv.includes("--smoke");
/** Smoke runs write to a scratch directory so they never overwrite recorded results. */
export const OUT = SMOKE ? join(ROOT, "artifacts", "tmp", "bench-smoke") : join(ROOT, "artifacts", "benchmarks");

export function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}
export const median = (xs: number[]): number => quantile(xs, 0.5);
export const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export const round = (x: number, d = 3): number => (Number.isFinite(x) ? Number(x.toFixed(d)) : x);

export type Row = Record<string, string | number | boolean | null>;

export function toCsv(rows: Row[]): string {
  if (rows.length === 0) return "";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: Row[string] | undefined): string => {
    if (v === undefined || v === null || (typeof v === "number" && Number.isNaN(v))) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}

export function save(name: string, content: string | Uint8Array): string {
  const path = join(OUT, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

export function saveTable(name: string, rows: Row[]): void {
  save(`${name}.csv`, toCsv(rows));
  save(`${name}.json`, JSON.stringify(rows, null, 1) + "\n");
}

export function mdTable(rows: Row[], cols?: string[]): string {
  if (rows.length === 0) return "_no rows_\n";
  const c = cols ?? Object.keys(rows[0]!);
  const fmt = (v: Row[string] | undefined): string => (v === undefined || v === null || (typeof v === "number" && Number.isNaN(v)) ? "–" : String(v));
  return [`| ${c.join(" | ")} |`, `| ${c.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${c.map((k) => fmt(r[k])).join(" | ")} |`)].join("\n") + "\n";
}

export function environment(): Record<string, unknown> {
  const pkg = (p: string): string => {
    try {
      return JSON.parse(readFileSync(join(ROOT, "node_modules", p, "package.json"), "utf8")).version;
    } catch {
      return "unknown";
    }
  };
  return {
    date: new Date().toISOString(),
    os: `${platform()} ${release()} ${arch()}`,
    cpu: cpus()[0]?.model ?? "unknown",
    cores: cpus().length,
    memoryGiB: round(totalmem() / 2 ** 30, 1),
    node: process.version,
    v8: process.versions.v8,
    dependencies: { "zxing-wasm": pkg("zxing-wasm"), "qrcode-generator": pkg("qrcode-generator"), fflate: pkg("fflate"), "jpeg-js": pkg("jpeg-js") },
    smoke: SMOKE,
    note: "All optical figures are SOFTWARE SIMULATIONS using the real QR encoder and decoder. No physical camera or display was involved.",
  };
}

/** Run `tasks` in up to `width` child processes of `script`; each child receives its task as JSON in argv and prints one JSON line. */
export async function pool<T, R>(script: string, tasks: T[], width: number, onDone?: (done: number, total: number) => void): Promise<R[]> {
  const results = new Array<R>(tasks.length);
  let next = 0;
  let done = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await new Promise<R>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--disable-warning=ExperimentalWarning", script, ...(SMOKE ? ["--smoke"] : []), "--task", JSON.stringify(tasks[i])],
          { stdio: ["ignore", "pipe", "inherit"] },
        );
        let out = "";
        child.stdout.on("data", (d) => (out += d));
        child.on("close", (code) => {
          if (code !== 0) return reject(new Error(`${script} task ${i} exited ${code}`));
          try {
            resolve(JSON.parse(out.trim().split("\n").pop()!) as R);
          } catch (e) {
            reject(new Error(`${script} task ${i}: bad output ${out.slice(0, 200)} (${(e as Error).message})`));
          }
        });
      });
      onDone?.(++done, tasks.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, tasks.length) }, worker));
  return results;
}

export function taskArg<T>(): T | null {
  const i = process.argv.indexOf("--task");
  return i > 0 ? (JSON.parse(process.argv[i + 1]!) as T) : null;
}

export interface Series {
  name: string;
  points: Array<[number, number]>;
}

const PALETTE = ["#1f6feb", "#d1242f", "#1a7f37", "#9a6700", "#8250df", "#0a7ea4", "#bf3989", "#57606a"];

/** Minimal dependency-free SVG line chart (linear or log-y). */
export function lineChart(opts: { title: string; xLabel: string; yLabel: string; series: Series[]; logY?: boolean; xTicks?: number[]; note?: string }): string {
  const W = 760;
  const H = 440;
  const m = { l: 68, r: 170, t: 44, b: 64 };
  const pts = opts.series.flatMap((s) => s.points).filter((p) => Number.isFinite(p[1]) && (!opts.logY || p[1] > 0));
  if (pts.length === 0) return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="20" y="40">${opts.title}: no data</text></svg>`;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs) === x0 ? x0 + 1 : Math.max(...xs);
  const ty = (y: number): number => (opts.logY ? Math.log10(y) : y);
  let y0 = opts.logY ? Math.floor(ty(Math.min(...ys))) : 0;
  let y1 = opts.logY ? Math.ceil(ty(Math.max(...ys))) : Math.max(...ys) * 1.08;
  if (y1 === y0) y1 = y0 + 1;
  if (!opts.logY) y0 = Math.min(0, Math.min(...ys));
  const px = (x: number): number => m.l + ((x - x0) / (x1 - x0)) * (W - m.l - m.r);
  const py = (y: number): number => H - m.b - ((ty(y) - y0) / (y1 - y0)) * (H - m.t - m.b);
  const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const yTicks = opts.logY ? Array.from({ length: y1 - y0 + 1 }, (_, i) => 10 ** (y0 + i)) : Array.from({ length: 6 }, (_, i) => y0 + ((y1 - y0) * i) / 5);
  const xTicks = opts.xTicks ?? [...new Set(xs)].sort((a, b) => a - b);
  const fmt = (v: number): string => (Math.abs(v) >= 1000 ? `${round(v / 1000, 1)}k` : String(round(v, 2)));
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, sans-serif" font-size="12">`;
  svg += `<rect width="${W}" height="${H}" fill="#ffffff"/><text x="${m.l}" y="24" font-size="15" font-weight="600" fill="#111">${esc(opts.title)}</text>`;
  for (const t of yTicks)
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${py(t)}" y2="${py(t)}" stroke="#e5e7eb"/><text x="${m.l - 8}" y="${py(t) + 4}" text-anchor="end" fill="#444">${fmt(t)}</text>`;
  for (const t of xTicks)
    svg += `<line x1="${px(t)}" x2="${px(t)}" y1="${H - m.b}" y2="${H - m.b + 5}" stroke="#444"/><text x="${px(t)}" y="${H - m.b + 19}" text-anchor="middle" fill="#444">${fmt(t)}</text>`;
  svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${H - m.b}" y2="${H - m.b}" stroke="#444"/><line x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${H - m.b}" stroke="#444"/>`;
  svg += `<text x="${(m.l + W - m.r) / 2}" y="${H - 22}" text-anchor="middle" fill="#111">${esc(opts.xLabel)}</text>`;
  svg += `<text transform="translate(16 ${(m.t + H - m.b) / 2}) rotate(-90)" text-anchor="middle" fill="#111">${esc(opts.yLabel)}</text>`;
  opts.series.forEach((s, i) => {
    const color = PALETTE[i % PALETTE.length]!;
    const good = s.points.filter((p) => Number.isFinite(p[1]) && (!opts.logY || p[1] > 0));
    if (good.length > 1)
      svg += `<polyline fill="none" stroke="${color}" stroke-width="2" points="${good.map((p) => `${round(px(p[0]), 1)},${round(py(p[1]), 1)}`).join(" ")}"/>`;
    for (const p of good) svg += `<circle cx="${round(px(p[0]), 1)}" cy="${round(py(p[1]), 1)}" r="3" fill="${color}"/>`;
    svg += `<rect x="${W - m.r + 14}" y="${m.t + i * 20}" width="12" height="12" fill="${color}"/><text x="${W - m.r + 32}" y="${m.t + i * 20 + 10}" fill="#111">${esc(s.name)}</text>`;
  });
  if (opts.note) svg += `<text x="${m.l}" y="${H - 6}" font-size="10.5" fill="#666">${esc(opts.note)}</text>`;
  return svg + "</svg>\n";
}

export const SIM_NOTE = "Software simulation with the real QR encoder/decoder; not a physical-device measurement.";
