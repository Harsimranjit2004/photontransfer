/**
 * Research laboratory: transport simulation, recovery visualisation, packet inspection
 * and on-device performance measurement. Everything here runs locally and is labelled
 * as simulation or as a measurement of this device.
 */
import { createSender, describePacket, fromHex, Receiver, Rng, toHex, utf8, type TransportName } from "@photon/core";
import {
  byteCapacity,
  configureDecoder,
  DEFAULT_DECODER,
  decodeImage,
  encodeFrame,
  FAST_DECODER,
  grayToRgba,
  modulesFor,
  packetCapacity,
  PROFILES,
  rasterize,
  symbolSizeFor,
  type Ecc,
} from "@photon/qr";
import { Channel, describeLoss, type LossSpec } from "@photon/sim/channel";
import { runTransportTrial } from "@photon/sim/transport";
import { useEffect, useMemo, useRef, useState } from "react";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { QrCanvas } from "../components/QrCanvas.tsx";
import { formatBytes, formatRate } from "../lib/format.ts";
import { downloadText } from "../lib/save.ts";

type Variant = { id: string; label: string; transport: TransportName; ltDecoder?: "gauss" | "peel"; color: string };
const VARIANTS: Variant[] = [
  { id: "seq", label: "Sequential repeat", transport: "seq", color: "#8a8f98" },
  { id: "rlf", label: "RLF + Gaussian elimination", transport: "rlf", color: "#c2350f" },
  { id: "lt-gauss", label: "LT + Gaussian elimination", transport: "lt", ltDecoder: "gauss", color: "#1f5bd8" },
  { id: "lt-peel", label: "LT + peeling", transport: "lt", ltDecoder: "peel", color: "#17703d" },
];

const quantile = (xs: number[], q: number): number => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  return s[Math.floor(i)]! + (s[Math.ceil(i)]! - s[Math.floor(i)]!) * (i - Math.floor(i));
};
const pause = (): Promise<void> => new Promise((r) => setTimeout(r));

interface ChannelForm {
  sizeKiB: number;
  symbolSize: number;
  block: number;
  lossKind: "none" | "random" | "burst";
  rate: number;
  burst: number;
  trials: number;
  seed: number;
  budget: number;
}
const FORM0: ChannelForm = { sizeKiB: 64, symbolSize: 987, block: 1024, lossKind: "random", rate: 20, burst: 8, trials: 12, seed: 1, budget: 4 };
const lossOf = (f: ChannelForm): LossSpec =>
  f.lossKind === "none" || f.rate <= 0
    ? { kind: "none" }
    : f.lossKind === "burst"
      ? { kind: "burst", rate: f.rate / 100, burst: Math.max(2, f.burst) }
      : { kind: "random", rate: f.rate / 100 };

function ChannelFields({ f, set, trials }: { f: ChannelForm; set: (p: Partial<ChannelForm>) => void; trials?: boolean }) {
  const n = (k: keyof ChannelForm, min: number, max: number) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set({ [k]: Math.max(min, Math.min(max, Number(e.target.value) || min)) });
  return (
    <div className="grid3">
      <label className="field">
        File size (KiB)
        <input type="number" value={f.sizeKiB} min={1} max={4096} onChange={n("sizeKiB", 1, 4096)} />
      </label>
      <label className="field">
        Symbol size (bytes)
        <input type="number" value={f.symbolSize} min={16} max={4096} onChange={n("symbolSize", 16, 4096)} />
      </label>
      <label className="field">
        Block size (symbols)
        <input type="number" value={f.block} min={1} max={8192} onChange={n("block", 1, 8192)} />
      </label>
      <label className="field">
        Loss model
        <select value={f.lossKind} onChange={(e) => set({ lossKind: e.target.value as ChannelForm["lossKind"] })}>
          <option value="none">No loss</option>
          <option value="random">Independent random loss</option>
          <option value="burst">Burst loss (Gilbert-Elliott)</option>
        </select>
      </label>
      <label className="field">
        Loss rate (%)
        <input type="number" value={f.rate} min={0} max={95} onChange={n("rate", 0, 95)} data-testid="lab-loss" />
      </label>
      {f.lossKind === "burst" && (
        <label className="field">
          Mean burst length (frames)
          <input type="number" value={f.burst} min={2} max={500} onChange={n("burst", 2, 500)} />
        </label>
      )}
      {trials && (
        <label className="field">
          Trials per transport
          <input type="number" value={f.trials} min={1} max={200} onChange={n("trials", 1, 200)} />
        </label>
      )}
      <label className="field">
        Random seed
        <input type="number" value={f.seed} min={0} max={1e9} onChange={n("seed", 0, 1e9)} />
      </label>
      {trials && (
        <label className="field">
          Budget (x file size)
          <input type="number" value={f.budget} min={1} max={50} onChange={n("budget", 1, 50)} />
        </label>
      )}
    </div>
  );
}

interface CompareRow {
  variant: string;
  label: string;
  trials: number;
  successes: number;
  framesPerSymbolMedian: number;
  framesPerSymbolP90: number;
  overheadMedian: number;
  encodeMsMedian: number;
  decodeMsMedian: number;
}

function Compare() {
  const [f, setF] = useState(FORM0);
  const [rows, setRows] = useState<CompareRow[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const stop = useRef(false);
  const meta = useMemo(() => ({ loss: describeLoss(lossOf(f)), ...f }), [f]);

  const run = async (): Promise<void> => {
    stop.current = false;
    setRows([]);
    const file = new Rng(f.seed).bytes(f.sizeKiB * 1024);
    const out: CompareRow[] = [];
    for (const v of VARIANTS) {
      const res = [];
      for (let i = 0; i < f.trials; i++) {
        if (stop.current) break;
        setRunning(`${v.label}: trial ${i + 1} of ${f.trials}`);
        const opts = {
          name: "lab.bin",
          symbolSize: f.symbolSize,
          maxBlockSymbols: f.block,
          transport: v.transport,
          compression: "none" as const,
          sessionId: (f.seed * 7919 + i) >>> 0,
        };
        const K = Math.ceil((f.sizeKiB * 1024) / f.symbolSize);
        res.push(
          await runTransportTrial({
            file,
            sender: opts,
            channel: { loss: lossOf(f) },
            seed: f.seed + i,
            maxFrames: Math.ceil(K * f.budget * 1.05) + 8,
            ltDecoder: v.ltDecoder,
          }),
        );
        await pause();
      }
      if (stop.current) break;
      const ok = res.filter((r) => r.success);
      out.push({
        variant: v.id,
        label: v.label,
        trials: res.length,
        successes: ok.length,
        framesPerSymbolMedian: quantile(
          ok.map((r) => r.framesPerSymbol),
          0.5,
        ),
        framesPerSymbolP90: quantile(
          ok.map((r) => r.framesPerSymbol),
          0.9,
        ),
        overheadMedian: quantile(
          ok.map((r) => r.receptionOverhead),
          0.5,
        ),
        encodeMsMedian: quantile(
          res.map((r) => r.encodeMs),
          0.5,
        ),
        decodeMsMedian: quantile(
          res.map((r) => r.decodeMs),
          0.5,
        ),
      });
      setRows([...out]);
    }
    setRunning(null);
  };

  const ideal = 1 / (1 - (f.lossKind === "none" ? 0 : f.rate / 100));
  const max = Math.max(ideal * 1.2, ...rows.map((r) => (Number.isFinite(r.framesPerSymbolP90) ? r.framesPerSymbolP90 : 0)));
  return (
    <div className="stack">
      <p className="muted small">
        Transport-only simulation: packets pass through a simulated lossy channel with no QR encoding or camera involved. It isolates how well each erasure code
        turns received frames into file data.
      </p>
      <ChannelFields f={f} set={(p) => setF({ ...f, ...p })} trials />
      <div className="row">
        <button className="btn primary" onClick={() => void run()} disabled={running !== null} data-testid="lab-run">
          Run comparison
        </button>
        {running && (
          <button className="btn" onClick={() => (stop.current = true)}>
            Stop
          </button>
        )}
        {running && (
          <span className="small muted" role="status">
            {running}
          </span>
        )}
      </div>
      {rows.length > 0 && (
        <>
          <svg className="chart" viewBox={`0 0 720 ${40 + rows.length * 44}`} role="img" aria-label="Frames sent per source symbol, by transport">
            {rows.map((r, i) => {
              const v = VARIANTS.find((x) => x.id === r.variant)!;
              const w = Number.isFinite(r.framesPerSymbolMedian) ? (r.framesPerSymbolMedian / max) * 470 : 0;
              return (
                <g key={r.variant} transform={`translate(0 ${14 + i * 44})`}>
                  <text x="8" y="16">
                    {r.label}
                  </text>
                  <rect x="230" y="2" width={w} height="20" fill={v.color} />
                  <text x={236 + w} y="16">
                    {Number.isFinite(r.framesPerSymbolMedian) ? `${r.framesPerSymbolMedian.toFixed(3)} frames/symbol` : "no successful trial"} ({r.successes}/
                    {r.trials})
                  </text>
                </g>
              );
            })}
            <line className="axis" x1={230 + (ideal / max) * 470} x2={230 + (ideal / max) * 470} y1="6" y2={20 + rows.length * 44} strokeDasharray="4 3" />
            <text x={234 + (ideal / max) * 470} y={34 + rows.length * 44 - 6}>
              ideal 1/(1-loss) = {ideal.toFixed(3)}
            </text>
          </svg>
          <div className="table-wrap">
            <table data-testid="lab-table">
              <thead>
                <tr>
                  <th>Transport</th>
                  <th className="num">Verified</th>
                  <th className="num">Frames/symbol (median)</th>
                  <th className="num">p90</th>
                  <th className="num">Reception overhead</th>
                  <th className="num">Encode ms</th>
                  <th className="num">Decode ms</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.variant}>
                    <td>{r.label}</td>
                    <td className="num">
                      {r.successes}/{r.trials}
                    </td>
                    <td className="num">{r.framesPerSymbolMedian.toFixed(3)}</td>
                    <td className="num">{r.framesPerSymbolP90.toFixed(3)}</td>
                    <td className="num">{(r.overheadMedian * 100).toFixed(2)}%</td>
                    <td className="num">{r.encodeMsMedian.toFixed(1)}</td>
                    <td className="num">{r.decodeMsMedian.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">
            Frames/symbol counts every frame the sender had to show (including lost ones and manifests) per source symbol; lower is better and 1/(1-loss) is the
            theoretical floor. "Verified" counts trials that reconstructed the exact file within the budget. Timings are for this device.
          </p>
          <div className="row">
            <button
              className="btn quiet"
              onClick={() =>
                downloadText(
                  "photon-transport-comparison.json",
                  JSON.stringify({ kind: "transport-simulation", config: meta, userAgent: navigator.userAgent, rows }, null, 2),
                  "application/json",
                )
              }
            >
              Export JSON
            </button>
            <button
              className="btn quiet"
              onClick={() =>
                downloadText(
                  "photon-transport-comparison.csv",
                  [
                    "variant,trials,successes,frames_per_symbol_median,frames_per_symbol_p90,reception_overhead_median,encode_ms_median,decode_ms_median",
                    ...rows.map((r) =>
                      [
                        r.variant,
                        r.trials,
                        r.successes,
                        r.framesPerSymbolMedian,
                        r.framesPerSymbolP90,
                        r.overheadMedian,
                        r.encodeMsMedian,
                        r.decodeMsMedian,
                      ].join(","),
                    ),
                  ].join("\n"),
                  "text/csv",
                )
              }
            >
              Export CSV
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Recovery() {
  const [f, setF] = useState({ ...FORM0, sizeKiB: 96, block: 128 });
  const [curves, setCurves] = useState<Array<{ v: Variant; pts: Array<[number, number]>; sent: number; K: number }>>([]);
  const run = async (): Promise<void> => {
    const file = new Rng(f.seed).bytes(f.sizeKiB * 1024);
    const out = [];
    for (const v of VARIANTS) {
      const sender = await createSender(file, {
        name: "lab.bin",
        symbolSize: f.symbolSize,
        maxBlockSymbols: f.block,
        transport: v.transport,
        compression: "none",
        sessionId: f.seed,
      });
      const rx = new Receiver({ ltDecoder: v.ltDecoder });
      const ch = new Channel({ loss: lossOf(f) }, f.seed);
      const K = sender.plan.totalSymbols;
      const pts: Array<[number, number]> = [[0, 0]];
      let n = 0;
      const cap = K * 12 + 50;
      while (!rx.assembled && n < cap) {
        for (const p of ch.send(sender.frame(n).bytes)) rx.push(p);
        n++;
        if (n % Math.max(1, Math.floor(K / 200)) === 0 || rx.assembled) pts.push([n / K, rx.status.symbolsRecovered / K]);
      }
      out.push({ v, pts, sent: n, K });
      await pause();
    }
    setCurves(out);
  };
  const xmax = Math.max(1.5, ...curves.map((c) => c.pts[c.pts.length - 1]![0])) * 1.02;
  const X = (x: number): number => 50 + (x / xmax) * 650;
  const Y = (y: number): number => 250 - y * 220;
  return (
    <div className="stack">
      <p className="muted small">
        One simulated transfer per transport over the same channel. The curve shows the share of the file's source symbols the receiver can determine as frames
        go by. Fountain codes climb steadily and finish; plain repetition stalls waiting for specific missing frames to come round again.
      </p>
      <ChannelFields f={f} set={(p) => setF({ ...f, ...p })} />
      <div className="row">
        <button className="btn primary" onClick={() => void run()} data-testid="recovery-run">
          Simulate
        </button>
      </div>
      {curves.length > 0 && (
        <>
          <svg className="chart" viewBox="0 0 720 290" role="img" aria-label="Recovered share of the file against frames sent">
            {[0, 0.25, 0.5, 0.75, 1].map((y) => (
              <g key={y}>
                <line className="gridline" x1="50" x2="700" y1={Y(y)} y2={Y(y)} />
                <text x="8" y={Y(y) + 4}>
                  {y * 100}%
                </text>
              </g>
            ))}
            {Array.from({ length: Math.floor(xmax) + 1 }, (_, i) => i)
              .filter((i) => i % Math.ceil(xmax / 8) === 0)
              .map((x) => (
                <text key={x} x={X(x) - 6} y="270">
                  {x}x
                </text>
              ))}
            <line className="axis" x1="50" x2="700" y1="250" y2="250" />
            <line className="axis" x1="50" x2="50" y1="30" y2="250" />
            <text x="560" y="286">
              frames sent / source symbols
            </text>
            {curves.map((c) => (
              <polyline
                key={c.v.id}
                fill="none"
                stroke={c.v.color}
                strokeWidth="2.5"
                points={c.pts.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(" ")}
              />
            ))}
          </svg>
          <div className="legend">
            {curves.map((c) => (
              <span key={c.v.id}>
                <i style={{ background: c.v.color }} />
                {c.v.label}: done after {c.sent} frames ({(c.sent / c.K).toFixed(2)}x)
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const FIELD_CLASS: Array<[number, number, string, string]> = [
  [0, 1, "f-magic", "magic"],
  [1, 2, "f-vt", "version/type"],
  [2, 6, "f-session", "session id"],
];

function Inspector() {
  const [hex, setHex] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const bytes = useMemo(() => {
    if (!hex.trim()) return null;
    try {
      setErr(null);
      return fromHex(hex);
    } catch (e) {
      setErr((e as Error).message);
      return null;
    }
  }, [hex]);
  const info = bytes ? describePacket(bytes) : null;
  const sample = async (kind: "manifest" | "data" | "repair" | "corrupt"): Promise<void> => {
    const s = await createSender(utf8("PhotonTransfer sample payload. ".repeat(40)), {
      name: "sample.txt",
      mime: "text/plain",
      symbolSize: 96,
      sessionId: 0x50544f4e,
      compression: "none",
    });
    let p = kind === "manifest" ? s.manifestPacket : s.dataPacket(0, kind === "repair" ? s.plan.blockK[0]! + 3 : 2);
    if (kind === "corrupt") {
      p = p.slice();
      p[20]! ^= 0x40;
    }
    setHex(toHex(p));
  };
  const cls = (i: number, n: number, isData: boolean): string => {
    for (const [a, b, c] of FIELD_CLASS) if (i >= a && i < b) return c;
    if (i >= n - 4) return "f-crc";
    if (isData && i >= 6 && i < 8) return "f-block";
    if (isData && i >= 8 && i < 12) return "f-esi";
    if (!isData && i < 19) return "f-head";
    return "";
  };
  const isData = bytes ? (bytes[1]! & 15) === 1 : false;
  return (
    <div className="stack">
      <p className="muted small">Paste any POTP packet as hexadecimal, or load a sample. Parsing uses the same validator as the receiver.</p>
      <div className="row">
        <button className="btn quiet" onClick={() => void sample("manifest")} data-testid="sample-manifest">
          Sample manifest
        </button>
        <button className="btn quiet" onClick={() => void sample("data")}>
          Sample source packet
        </button>
        <button className="btn quiet" onClick={() => void sample("repair")}>
          Sample repair packet
        </button>
        <button className="btn quiet" onClick={() => void sample("corrupt")}>
          Corrupted packet
        </button>
      </div>
      <label className="field">
        Packet (hex)
        <textarea value={hex} onChange={(e) => setHex(e.target.value)} spellCheck={false} data-testid="inspect-hex" />
      </label>
      {err && (
        <p className="note bad" role="alert">
          {err}
        </p>
      )}
      {bytes && info && (
        <>
          <div className="hexdump" aria-label="Packet bytes coloured by field">
            {[...bytes].map((b, i) => (
              <span key={i} className={cls(i, bytes.length, isData)}>
                {b.toString(16).padStart(2, "0")}
              </span>
            ))}
          </div>
          <div className="legend small">
            <span>
              <i className="f-magic" />
              magic
            </span>
            <span>
              <i className="f-vt" />
              version | type
            </span>
            <span>
              <i className="f-session" />
              session id
            </span>
            {isData ? (
              <>
                <span>
                  <i className="f-block" />
                  block
                </span>
                <span>
                  <i className="f-esi" />
                  symbol id
                </span>
              </>
            ) : (
              <span>
                <i className="f-head" />
                manifest fields
              </span>
            )}
            <span>
              <i className="f-crc" />
              CRC-32C
            </span>
          </div>
          <div className="table-wrap">
            <table data-testid="inspect-table">
              <tbody>
                {Object.entries(info).map(([k, v]) => (
                  <tr key={k}>
                    <th>{k}</th>
                    <td className="mono" style={{ overflowWrap: "anywhere" }}>
                      {typeof v === "object" ? JSON.stringify(v) : String(v)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function Optics() {
  const [ecc, setEcc] = useState<Ecc>("L");
  const [fps, setFps] = useState(12);
  const [version, setVersion] = useState(22);
  const [frame, setFrame] = useState<{ modules: Uint8Array; size: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    let alive = true;
    let n = 0;
    let timer: ReturnType<typeof setTimeout>;
    void (async () => {
      const T = symbolSizeFor(version, ecc, "binary");
      if (T < 16) return;
      const s = await createSender(new Rng(7).bytes(T * 200), { name: "stream.bin", symbolSize: T, compression: "none" });
      const tick = (): void => {
        if (!alive) return;
        setFrame(encodeFrame(s.frame(n++).bytes, { version, ecc, encoding: "binary" }));
        timer = setTimeout(tick, 1000 / fps);
      };
      tick();
    })();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [playing, version, ecc, fps]);
  const rows = [5, 10, 15, 20, 22, 25, 30, 32, 35, 40];
  return (
    <div className="stack">
      <p className="muted small">
        Theoretical figures from the QR standard and the POTP packet format. "Max goodput" assumes every displayed frame is captured and decoded, which real
        cameras do not achieve; treat it as a ceiling, not a prediction.
      </p>
      <div className="grid3">
        <label className="field">
          Error correction
          <select value={ecc} onChange={(e) => setEcc(e.target.value as Ecc)}>
            <option>L</option>
            <option>M</option>
            <option>Q</option>
            <option>H</option>
          </select>
        </label>
        <label className="field">
          Frame rate (fps)
          <input type="number" min={1} max={60} value={fps} onChange={(e) => setFps(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} />
        </label>
        <label className="field">
          Preview QR version
          <input type="number" min={3} max={40} value={version} onChange={(e) => setVersion(Math.max(3, Math.min(40, Number(e.target.value) || 3)))} />
        </label>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Version</th>
              <th className="num">Modules</th>
              <th className="num">QR byte capacity</th>
              <th className="num">POTP payload</th>
              <th className="num">Header overhead</th>
              <th className="num">Base45 payload</th>
              <th className="num">Max goodput @ {fps} fps</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v) => {
              const cap = byteCapacity(v, ecc);
              const pay = cap - 16;
              return (
                <tr key={v}>
                  <td>
                    {v}-{ecc}
                    {Object.values(PROFILES).some((p) => p.version === v && p.ecc === ecc) ? " (profile)" : ""}
                  </td>
                  <td className="num">{modulesFor(v)}</td>
                  <td className="num">{cap}</td>
                  <td className="num">{pay > 0 ? pay : "-"}</td>
                  <td className="num">{pay > 0 ? `${((16 / cap) * 100).toFixed(1)}%` : "-"}</td>
                  <td className="num">{Math.max(0, packetCapacity(v, ecc, "base45") - 16)}</td>
                  <td className="num">{pay > 0 ? formatRate(pay * fps * (23 / 24)) : "-"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row">
        <button className="btn" onClick={() => setPlaying((p) => !p)} data-testid="stream-toggle">
          {playing ? "Stop test stream" : "Generate test stream"}
        </button>
        <span className="small muted">
          Random data at QR {version}-{ecc}, {fps} fps: point a receiver at it to try a configuration.
        </span>
      </div>
      {playing && frame && (
        <div className="stage" style={{ maxWidth: 520 }}>
          <QrCanvas modules={frame.modules} size={frame.size} box={480} label="Experimental QR test stream" />
        </div>
      )}
    </div>
  );
}

interface PerfRow {
  test: string;
  value: number;
  unit: string;
  note: string;
}

function Perf() {
  const [rows, setRows] = useState<PerfRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (): Promise<void> => {
    const out: PerfRow[] = [];
    const add = (r: PerfRow): void => {
      out.push(r);
      setRows([...out]);
    };
    const step = async (label: string): Promise<void> => {
      setBusy(label);
      await pause();
    };
    const file = new Rng(3).bytes(1024 * 1024);
    await step("Preparing a 1 MiB file");
    let t = performance.now();
    const s = await createSender(file, { name: "perf.bin", symbolSize: 987, maxBlockSymbols: 1024, compression: "none" });
    add({ test: "Prepare 1 MiB (hash, plan)", value: performance.now() - t, unit: "ms", note: "SHA-256 + symbol layout" });
    await step("Generating repair symbols");
    t = performance.now();
    const K = s.plan.blockK[0]!;
    for (let i = 0; i < 300; i++) s.dataPacket(0, K + i);
    let dt = performance.now() - t;
    add({
      test: "RLF repair symbol generation",
      value: (300 * 987) / 1024 / 1024 / (dt / 1000),
      unit: "MiB/s",
      note: `K=${K}, 987-byte symbols, ${(dt / 300).toFixed(2)} ms each`,
    });
    await step("Decoding with 25% loss");
    const rx = new Receiver();
    const rng = new Rng(9);
    let n = 0;
    t = performance.now();
    while (!rx.assembled) {
      const fr = s.frame(n++);
      if (rng.float() >= 0.25) rx.push(fr.bytes);
    }
    dt = performance.now() - t;
    add({ test: "Encode + decode 1 MiB at 25% loss", value: dt, unit: "ms", note: `${n} frames, includes Gaussian elimination` });
    t = performance.now();
    await rx.finalize();
    add({ test: "Reassemble + verify 1 MiB", value: performance.now() - t, unit: "ms", note: "copy + SHA-256" });
    configureDecoder(new URL(wasmUrl, window.location.href).href);
    for (const p of Object.values(PROFILES)) {
      await step(`QR ${p.version}-${p.ecc}`);
      const T = symbolSizeFor(p.version, p.ecc, p.encoding);
      const ps = await createSender(new Rng(4).bytes(T * 40), { name: "q.bin", symbolSize: T, compression: "none" });
      const opts = { version: p.version, ecc: p.ecc, encoding: p.encoding };
      t = performance.now();
      const qrs = [];
      for (let i = 1; i <= 20; i++) qrs.push(encodeFrame(ps.frame(i).bytes, opts));
      add({
        test: `QR generation, ${p.label} (${p.version}-${p.ecc})`,
        value: (performance.now() - t) / 20,
        unit: "ms/frame",
        note: `${T + 16} bytes per frame`,
      });
      const imgs = qrs.map((q) => grayToRgba(rasterize(q, 4)));
      await decodeImage(imgs[0]!, FAST_DECODER);
      for (const [name, d] of [
        ["fast", FAST_DECODER],
        ["thorough", DEFAULT_DECODER],
      ] as const) {
        t = performance.now();
        let ok = 0;
        for (const img of imgs) ok += (await decodeImage(img, d)).length;
        add({
          test: `QR decoding (${name}), ${p.label}`,
          value: (performance.now() - t) / imgs.length,
          unit: "ms/frame",
          note: `clean ${imgs[0]!.width}px image, ${ok}/${imgs.length} decoded`,
        });
      }
    }
    setBusy(null);
  };
  return (
    <div className="stack">
      <p className="muted small">
        Measures this device and browser. QR decoding here uses clean synthetic images, so it is a lower bound on per-frame cost; camera frames are larger and
        noisier.
      </p>
      <div className="row">
        <button className="btn primary" onClick={() => void run()} disabled={busy !== null} data-testid="perf-run">
          Run measurements
        </button>
        {busy && (
          <span className="small muted" role="status">
            {busy}...
          </span>
        )}
      </div>
      {rows.length > 0 && (
        <>
          <div className="table-wrap">
            <table data-testid="perf-table">
              <thead>
                <tr>
                  <th>Measurement</th>
                  <th className="num">Result</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.test}>
                    <td>{r.test}</td>
                    <td className="num">
                      {r.value.toFixed(2)} {r.unit}
                    </td>
                    <td className="muted">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            className="btn quiet"
            style={{ alignSelf: "flex-start" }}
            onClick={() =>
              downloadText(
                "photon-device-performance.json",
                JSON.stringify(
                  {
                    kind: "device-measurement",
                    userAgent: navigator.userAgent,
                    hardwareConcurrency: navigator.hardwareConcurrency,
                    when: new Date().toISOString(),
                    rows,
                  },
                  null,
                  2,
                ),
                "application/json",
              )
            }
          >
            Export JSON
          </button>
        </>
      )}
    </div>
  );
}

const TABS = [
  { id: "compare", label: "Compare transports", el: <Compare /> },
  { id: "recovery", label: "Recovery curve", el: <Recovery /> },
  { id: "inspect", label: "Packet inspector", el: <Inspector /> },
  { id: "optics", label: "Optical budget", el: <Optics /> },
  { id: "perf", label: "Device performance", el: <Perf /> },
];

export default function Lab() {
  const [tab, setTab] = useState("compare");
  return (
    <div className="stack lg">
      <div className="stack sm">
        <p className="eyebrow">Research laboratory</p>
        <h2>Measure and inspect the protocol</h2>
        <p className="muted small">File size shown as {formatBytes(64 * 1024)} etc. Simulations are deterministic for a given seed.</p>
      </div>
      <div className="tabs" role="tablist" aria-label="Lab tools">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} data-testid={`tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{TABS.find((t) => t.id === tab)!.el}</div>
    </div>
  );
}
