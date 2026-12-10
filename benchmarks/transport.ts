/**
 * Transport-only benchmarks: sender -> simulated packet channel -> receiver.
 * No QR codes are involved here; see optical.ts for the camera path.
 *
 *   node benchmarks/transport.ts [--smoke]
 */
import { Rng, type TransportName } from "@photon/core";
import { runTransportTrial, type ChannelSpec, type LossSpec, describeLoss } from "@photon/sim";
import { lineChart, median, pool, quantile, round, saveTable, save, SMOKE, taskArg, type Row } from "./lib.ts";

interface Variant {
  id: string;
  transport: TransportName;
  ltDecoder?: "gauss" | "peel";
}
const VARIANTS: Variant[] = [
  { id: "sequential", transport: "seq" },
  { id: "rlf (default)", transport: "rlf" },
  { id: "lt + gauss", transport: "lt", ltDecoder: "gauss" },
  { id: "lt + peeling", transport: "lt", ltDecoder: "peel" },
];
const T = 1000; // payload bytes per packet, close to the Balanced profile
const SEEDS = SMOKE ? 4 : 30;

interface Agg {
  frames: number[];
  overhead: number[];
  ok: number;
  n: number;
  decodeMs: number[];
  encodeMs: number[];
  K: number;
}

async function trials(
  v: Variant,
  size: number,
  channel: ChannelSpec,
  seeds: number,
  opts: { maxBlockSymbols?: number; budget?: number; symbolSize?: number } = {},
): Promise<Agg> {
  const agg: Agg = { frames: [], overhead: [], ok: 0, n: seeds, decodeMs: [], encodeMs: [], K: 0 };
  for (let s = 0; s < seeds; s++) {
    const file = new Rng(1000 + s).bytes(size);
    const sym = opts.symbolSize ?? T;
    const K = Math.max(1, Math.ceil(size / sym));
    const r = await runTransportTrial({
      file,
      sender: { name: "bench.bin", transport: v.transport, symbolSize: sym, compression: "none", sessionId: 0x1000 + s, maxBlockSymbols: opts.maxBlockSymbols },
      channel,
      seed: 7919 * (s + 1),
      maxFrames: Math.ceil((opts.budget ?? 400) * (K + 4)),
      ltDecoder: v.ltDecoder,
    });
    agg.K = r.sourceSymbols;
    if (r.success) {
      agg.ok++;
      agg.frames.push(r.framesPerSymbol);
      agg.overhead.push(r.receptionOverhead);
      agg.decodeMs.push(r.decodeMs + r.finalizeMs);
      agg.encodeMs.push(r.encodeMs);
    }
  }
  return agg;
}

const lossRate = (l: LossSpec): number => (l.kind === "random" || l.kind === "burst" ? l.rate : l.kind === "periodic" ? l.gap / l.period : 0);

function row(label: Record<string, string | number>, a: Agg, loss: LossSpec): Row {
  const ideal = 1 / (1 - lossRate(loss));
  return {
    ...label,
    trials: a.n,
    success: `${a.ok}/${a.n}`,
    source_symbols: a.K,
    frames_per_symbol_median: round(median(a.frames)),
    frames_per_symbol_p95: round(quantile(a.frames, 0.95)),
    frames_per_symbol_max: round(a.frames.length ? Math.max(...a.frames) : NaN),
    ideal_frames_per_symbol: round(ideal),
    efficiency_vs_ideal: round(ideal / median(a.frames)),
    reception_overhead_median_pct: round(median(a.overhead) * 100, 2),
    reception_overhead_p95_pct: round(quantile(a.overhead, 0.95) * 100, 2),
    decode_ms_median: round(median(a.decodeMs), 1),
    encode_ms_median: round(median(a.encodeMs), 1),
  };
}

/** Child-process task: one large trial with peak memory recorded. */
interface ScaleTask {
  size: number;
  transport: TransportName;
  loss: number;
}
const task = taskArg<ScaleTask>();
if (task) {
  const file = new Rng(42).bytes(task.size);
  const K = Math.max(1, Math.ceil(task.size / T));
  const before = process.memoryUsage().rss;
  const t0 = performance.now();
  const r = await runTransportTrial({
    file,
    sender: { name: "scale.bin", transport: task.transport, symbolSize: T, compression: "none", sessionId: 99 },
    channel: { loss: task.loss > 0 ? { kind: "random", rate: task.loss } : { kind: "none" } },
    seed: 31337,
    maxFrames: 6 * (K + 50),
  });
  console.log(
    JSON.stringify({
      ...r,
      packets: undefined,
      wallMs: performance.now() - t0,
      peakRssMiB: process.resourceUsage().maxRSS / 1024,
      baselineRssMiB: before / 2 ** 20,
    }),
  );
  process.exit(0);
}

export async function runTransport(): Promise<Record<string, Row[]>> {
  const out: Record<string, Row[]> = {};
  const size = SMOKE ? 20_000 : 100 * 1024;

  // 1. Random loss sweep.
  const rates = SMOKE ? [0, 0.2] : [0, 0.05, 0.1, 0.2, 0.3, 0.5, 0.7];
  out.random_loss = [];
  const chart: Record<string, Array<[number, number]>> = {};
  for (const rate of rates) {
    const loss: LossSpec = rate === 0 ? { kind: "none" } : { kind: "random", rate };
    for (const v of VARIANTS) {
      const a = await trials(v, size, { loss }, SEEDS);
      out.random_loss.push(row({ transport: v.id, loss: describeLoss(loss) }, a, loss));
      (chart[v.id] ??= []).push([rate * 100, median(a.frames)]);
    }
    (chart["theoretical minimum 1/(1-p)"] ??= []).push([rate * 100, 1 / (1 - rate)]);
  }
  saveTable("transport-random-loss", out.random_loss);
  save(
    "charts/transport-random-loss.svg",
    lineChart({
      title: "Frames needed per source symbol vs random frame loss (transport-only simulation)",
      xLabel: "frame loss (%)",
      yLabel: "frames sent / source symbols (median, log)",
      logY: true,
      series: Object.entries(chart).map(([name, points]) => ({ name, points })),
      note: `100 KiB random file, ${T}-byte symbols, ${SEEDS} seeds per point. No optics.`,
    }),
  );

  // 2. Acceptance: success probability inside a fixed transmission budget at 20% loss.
  out.budget = [];
  for (const v of VARIANTS) {
    for (const budget of [1.3, 1.4, 1.5, 2, 3]) {
      const a = await trials(v, size, { loss: { kind: "random", rate: 0.2 } }, SMOKE ? 4 : 50, { budget });
      out.budget.push({ transport: v.id, loss: "20% random", budget_frames_per_symbol: budget, success: `${a.ok}/${a.n}`, success_rate: round(a.ok / a.n, 3) });
    }
  }
  saveTable("transport-budget-20pct", out.budget);

  // 3. Burst and periodic loss.
  out.burst = [];
  const bursts: LossSpec[] = SMOKE
    ? [{ kind: "burst", rate: 0.2, burst: 5 }]
    : [
        { kind: "burst", rate: 0.2, burst: 2 },
        { kind: "burst", rate: 0.2, burst: 5 },
        { kind: "burst", rate: 0.2, burst: 20 },
        { kind: "burst", rate: 0.2, burst: 60 },
        { kind: "burst", rate: 0.5, burst: 10 },
        { kind: "periodic", period: 30, gap: 10 },
        { kind: "periodic", period: 105, gap: 21 },
      ];
  for (const loss of bursts)
    for (const v of VARIANTS) out.burst.push(row({ transport: v.id, loss: describeLoss(loss) }, await trials(v, size, { loss }, SEEDS), loss));
  saveTable("transport-burst-loss", out.burst);

  // 4. Channel pathologies at 20% loss: duplicates, reordering, corruption, late join, interruption.
  out.pathology = [];
  const K = Math.ceil(size / T);
  const cases: Array<[string, ChannelSpec]> = [
    ["duplicates 30%", { loss: { kind: "random", rate: 0.2 }, duplicate: 0.3 }],
    ["reordering window 16", { loss: { kind: "random", rate: 0.2 }, reorderWindow: 16 }],
    ["corruption 10% (bit flips)", { loss: { kind: "random", rate: 0.2 }, corrupt: 0.1 }],
    ["late join after K/2 frames", { loss: { kind: "random", rate: 0.2 }, lateStart: Math.floor(K / 2) }],
    ["late join after 3K frames (repair only)", { loss: { kind: "random", rate: 0.2 }, lateStart: 3 * K }],
    ["interruption of K frames at K/2", { loss: { kind: "random", rate: 0.2 }, interruption: { at: Math.floor(K / 2), length: K } }],
    ["everything at once", { loss: { kind: "burst", rate: 0.3, burst: 6 }, duplicate: 0.2, reorderWindow: 8, corrupt: 0.05, lateStart: 17 }],
  ];
  for (const [name, channel] of SMOKE ? cases.slice(0, 2) : cases) {
    for (const v of VARIANTS) {
      const a = await trials(v, size, channel, SEEDS);
      const r = row({ transport: v.id, condition: name }, a, channel.loss);
      // Frames the receiver was not watching are not the code's fault: report frames after it joined too.
      r.frames_per_symbol_after_join_median = round(median(a.frames) - (channel.lateStart ?? 0) / a.K);
      out.pathology.push(r);
    }
  }
  saveTable("transport-pathologies", out.pathology);

  // 5. Small-K behaviour (where LT codes are known to be weak).
  out.small_k = [];
  for (const k of SMOKE ? [10] : [1, 2, 5, 10, 20, 50, 100, 300, 1000]) {
    for (const v of VARIANTS) {
      const a = await trials(v, k * 200, { loss: { kind: "random", rate: 0.2 } }, SEEDS, { symbolSize: 200 });
      out.small_k.push(row({ transport: v.id, K: k, loss: "20% random" }, a, { kind: "random", rate: 0.2 }));
    }
  }
  saveTable("transport-small-k", out.small_k);
  save(
    "charts/transport-overhead-vs-k.svg",
    lineChart({
      title: "Reception overhead vs block size K at 20% loss (transport-only simulation)",
      xLabel: "source symbols K (log10)",
      yLabel: "extra data packets needed (%, median)",
      series: VARIANTS.filter((v) => v.transport !== "seq").map((v) => ({
        name: v.id,
        points: out
          .small_k!.filter((r) => r.transport === v.id)
          .map((r) => [Math.log10(Number(r.K)), Number(r.reception_overhead_median_pct)] as [number, number]),
      })),
      note: `200-byte symbols, ${SEEDS} seeds per point. Sequential repetition omitted (it has no coding overhead, only waiting time).`,
    }),
  );

  // 6. Block size (K_max) trade-off for a 1 MiB file.
  out.block_size = [];
  for (const kmax of SMOKE ? [256] : [64, 128, 256, 512, 1024, 2048, 4096]) {
    for (const v of VARIANTS.filter((x) => x.transport !== "seq")) {
      const a = await trials(v, SMOKE ? 200_000 : 1 << 20, { loss: { kind: "random", rate: 0.2 } }, SMOKE ? 2 : 8, { maxBlockSymbols: kmax });
      out.block_size.push(row({ transport: v.id, max_block_symbols: kmax, blocks: Math.ceil(a.K / kmax) }, a, { kind: "random", rate: 0.2 }));
    }
  }
  saveTable("transport-block-size", out.block_size);

  // 7. File-size scaling with peak memory, one child process per point.
  const sizes = SMOKE ? [0, 100, 10_240] : [0, 100, 1024, 10 * 1024, 100 * 1024, 256 * 1024, 1 << 20, 5 << 20, 10 << 20, 32 << 20];
  const tasks: ScaleTask[] = sizes.flatMap((s) =>
    (["rlf", "lt", "seq"] as TransportName[]).filter((t) => t !== "seq" || s <= 1 << 20).map((transport) => ({ size: s, transport, loss: 0.2 })),
  );
  const res = await pool<ScaleTask, Record<string, number | boolean | string>>(import.meta.filename, tasks, 4);
  out.scaling = tasks.map((t, i) => {
    const r = res[i]!;
    return {
      transport: t.transport,
      file_bytes: t.size,
      loss: "20% random",
      verified: Boolean(r.verified),
      source_symbols: Number(r.sourceSymbols),
      frames_sent: Number(r.framesSent),
      frames_per_symbol: round(Number(r.framesPerSymbol)),
      encode_ms: round(Number(r.encodeMs), 1),
      decode_ms: round(Number(r.decodeMs), 1),
      finalize_ms: round(Number(r.finalizeMs), 1),
      encode_MBps: round(t.size / 1e6 / (Number(r.encodeMs) / 1000), 1),
      decode_MBps: round(t.size / 1e6 / ((Number(r.decodeMs) + Number(r.finalizeMs)) / 1000), 1),
      peak_rss_MiB: round(Number(r.peakRssMiB), 0),
      peak_rss_over_file: t.size > 0 ? round((Number(r.peakRssMiB) * 2 ** 20) / t.size, 1) : null,
    };
  });
  saveTable("transport-file-size-scaling", out.scaling);
  return out;
}

if (import.meta.main) {
  const t0 = performance.now();
  const r = await runTransport();
  for (const [k, rows] of Object.entries(r)) console.log(`${k}: ${rows.length} rows`);
  console.log(`transport benchmarks finished in ${round((performance.now() - t0) / 1000, 1)} s`);
}
