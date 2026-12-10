/**
 * Runs every benchmark and writes artifacts/benchmarks/{*.csv,*.json,charts/*.svg,SUMMARY.md}.
 *
 *   node benchmarks/run-all.ts            full run (roughly an hour on a 12-core laptop)
 *   node benchmarks/run-all.ts --smoke    tiny configuration for CI (about a minute), written to artifacts/tmp/bench-smoke
 *   node benchmarks/run-all.ts --skip optical      skip a suite (transport | micro | optical)
 *   node benchmarks/run-all.ts --summary-only      rebuild SUMMARY.md from the saved tables
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { environment, mdTable, OUT, round, save, SMOKE, type Row } from "./lib.ts";

const skip = new Set((process.argv[process.argv.indexOf("--skip") + 1] ?? "").split(","));
const summaryOnly = process.argv.includes("--summary-only");
const t0 = performance.now();

if (!summaryOnly) {
  save("environment.json", JSON.stringify(environment(), null, 2) + "\n");
  // Timing-sensitive suites run first and alone; the optical sweep then uses every core.
  if (!skip.has("transport")) await (await import("./transport.ts")).runTransport();
  console.error(`transport done (${round((performance.now() - t0) / 1000, 0)} s)`);
  if (!skip.has("micro")) await (await import("./micro.ts")).runMicro();
  console.error(`micro done (${round((performance.now() - t0) / 1000, 0)} s)`);
  if (!skip.has("optical")) {
    await (await import("./optical.ts")).runOptical();
    await (await import("./multi-qr.ts")).runMulti();
  }
  console.error(`optical done (${round((performance.now() - t0) / 1000, 0)} s)`);
}

const load = (name: string): Row[] => (existsSync(join(OUT, `${name}.json`)) ? (JSON.parse(readFileSync(join(OUT, `${name}.json`), "utf8")) as Row[]) : []);
const env = existsSync(join(OUT, "environment.json")) ? JSON.parse(readFileSync(join(OUT, "environment.json"), "utf8")) : environment();

const SECTIONS: Array<{ title: string; kind: string; intro: string; tables: Array<[string, string, string[]?]> }> = [
  {
    title: "Transport-only simulation",
    kind: "Category 2 of 5 (transport-only simulation). No QR codes or images are involved; packets are dropped by a seeded channel model.",
    intro:
      "`frames_per_symbol` is frames the sender had to show divided by the number of source symbols, manifests included. The theoretical floor on a channel losing a fraction p of frames is 1/(1-p).",
    tables: [
      [
        "transport-random-loss",
        "Random loss, 100 KiB file, 1000-byte symbols",
        [
          "transport",
          "loss",
          "success",
          "frames_per_symbol_median",
          "frames_per_symbol_p95",
          "frames_per_symbol_max",
          "ideal_frames_per_symbol",
          "efficiency_vs_ideal",
          "reception_overhead_median_pct",
          "decode_ms_median",
        ],
      ],
      ["transport-budget-20pct", "Success rate inside a fixed transmission budget at 20% random loss (acceptance criterion)"],
      [
        "transport-burst-loss",
        "Burst (Gilbert-Elliott) and periodic loss",
        [
          "transport",
          "loss",
          "success",
          "frames_per_symbol_median",
          "frames_per_symbol_p95",
          "ideal_frames_per_symbol",
          "efficiency_vs_ideal",
          "reception_overhead_median_pct",
        ],
      ],
      [
        "transport-pathologies",
        "Duplicates, reordering, corruption, late join, interruption (all at 20% loss)",
        [
          "transport",
          "condition",
          "success",
          "frames_per_symbol_median",
          "frames_per_symbol_after_join_median",
          "frames_per_symbol_p95",
          "reception_overhead_median_pct",
        ],
      ],
      [
        "transport-small-k",
        "Small blocks, 20% loss, 200-byte symbols",
        [
          "transport",
          "K",
          "success",
          "frames_per_symbol_median",
          "frames_per_symbol_p95",
          "efficiency_vs_ideal",
          "reception_overhead_median_pct",
          "reception_overhead_p95_pct",
        ],
      ],
      [
        "transport-block-size",
        "Block size (K_max) for a 1 MiB file at 20% loss",
        [
          "transport",
          "max_block_symbols",
          "blocks",
          "success",
          "frames_per_symbol_median",
          "frames_per_symbol_p95",
          "efficiency_vs_ideal",
          "decode_ms_median",
          "encode_ms_median",
        ],
      ],
      ["transport-file-size-scaling", "File size scaling at 20% loss, with peak process memory (one process per row)"],
    ],
  },
  {
    title: "Component measurements on this machine",
    kind: "Real timings of the production code on the machine described above (single thread, Node.js).",
    intro: "",
    tables: [
      ["micro-compression", "Compression decision by file category"],
      ["micro-prepare", "File preparation"],
      ["micro-frame-pipeline", "Per-frame sender work and clean-image decode time"],
      ["micro-encoding-capacity", "Binary (QR byte mode) against Base45 (QR alphanumeric mode)"],
      ["micro-decoder-options", "Decoder search options on simulated camera frames (Balanced profile code)"],
      ["micro-preprocessing", "Receiver-side preprocessing candidates (default decoder)"],
    ],
  },
  {
    title: "Software optical simulation",
    kind: "Category 3 of 5 (software optical simulation). Real QR encoder, simulated display timing and camera, real QR decoder. NOT physical-device results.",
    intro:
      "`goodput_Bps_expected` is verified file bytes per simulated second with failed trials counted as zero. `raw_display_Bps` is payload bytes put on screen per second, the ceiling for that configuration.",
    tables: [
      ["optical-density", "QR version (density) by camera resolution and error-correction level"],
      ["optical-conditions", "QR version under three capture-quality tiers (the basis for the shipped profiles)"],
      ["optical-fps", "Display frame rate against camera frame rate (version 22-L)"],
      ["optical-ecc", "Error-correction level against defocus blur (version 20)"],
      ["optical-encoding", "Frame encoding"],
      ["optical-robustness", "Robustness of the shipped profiles"],
      ["optical-slow-receiver", "Slow receivers (decoder N times slower; timing-dependent, indicative only)"],
      ["optical-multi", "Experimental: several codes side by side in one frame"],
    ],
  },
];

let md = `# PhotonTransfer benchmark results\n\nGenerated by \`node benchmarks/run-all.ts${SMOKE ? " --smoke" : ""}\`.\n\n`;
md += `## Environment\n\n| | |\n| --- | --- |\n| Date | ${env.date} |\n| Machine | ${env.cpu}, ${env.cores} cores, ${env.memoryGiB} GiB |\n| OS | ${env.os} |\n| Runtime | Node.js ${env.node} (V8 ${env.v8}) |\n| Libraries | ${Object.entries(
  env.dependencies as Record<string, string>,
)
  .map(([k, v]) => `${k} ${v}`)
  .join(", ")} |\n| Browser | none: these suites run in Node.js. Browser figures come from the in-app Lab and the Playwright virtual-camera tests. |\n\n`;
md += `## What these numbers are and are not\n\nThe project distinguishes five kinds of throughput figure. This file contains kinds 2 and 3 plus component timings.\n\n1. Theoretical maximum (QR capacity x frame rate): shown as \`raw_display_Bps\`.\n2. Transport-only simulation: packets through a seeded loss model, no optics.\n3. Software optical simulation: real QR encode and decode around a simulated camera.\n4. Virtual-camera end to end: the web app in Chromium fed a generated video (see \`tests/e2e\` and \`artifacts/demo\`).\n5. Physical devices: **not measured**. No physical camera test has been run for this project.\n\nAll random inputs are seeded; re-running reproduces the tables except for wall-clock timings.\n\n`;
for (const s of SECTIONS) {
  const present = s.tables.filter(([f]) => load(f).length > 0);
  if (present.length === 0) continue;
  md += `## ${s.title}\n\n${s.kind}\n\n${s.intro ? s.intro + "\n\n" : ""}`;
  for (const [file, title, cols] of present) md += `### ${title}\n\nData: [\`${file}.csv\`](${file}.csv)\n\n${mdTable(load(file), cols)}\n`;
}
const charts = existsSync(join(OUT, "charts")) ? readdirSync(join(OUT, "charts")).filter((f) => f.endsWith(".svg")) : [];
if (charts.length) md += `## Charts\n\n${charts.map((c) => `![${c}](charts/${c})`).join("\n\n")}\n`;
save("SUMMARY.md", md);
console.log(`wrote ${join(OUT, "SUMMARY.md")} (${round((performance.now() - t0) / 1000, 0)} s)`);
