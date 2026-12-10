import { PROFILES, symbolSizeFor, validateFrameConfig, type Ecc, type FrameEncoding, type Profile } from "@photon/qr";
import type { TransportName } from "@photon/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QrCanvas } from "../components/QrCanvas.tsx";
import { Meter, Stat } from "../components/Stat.tsx";
import { formatBytes, formatDuration, formatRate, formatRough } from "../lib/format.ts";
import { addHistory } from "../lib/history.ts";
import { activeOptics, updateSettings, useSettings } from "../lib/settings.ts";
import type { FrameMsg, SenderInfo, SenderRequest, SenderResponse } from "../workers/protocol.ts";

type Phase = "pick" | "preparing" | "ready" | "sending" | "paused" | "stopped";

interface Picked {
  file: File;
}

export function Send() {
  const settings = useSettings();
  const optics = activeOptics(settings);
  const [files, setFiles] = useState<Picked[]>([]);
  const [password, setPassword] = useState("");
  const [phase, setPhase] = useState<Phase>("pick");
  const [info, setInfo] = useState<SenderInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [frame, setFrame] = useState<FrameMsg | null>(null);
  const [sent, setSent] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [actualFps, setActualFps] = useState(0);
  const [box, setBox] = useState(360);
  const [fs, setFs] = useState(false);

  const worker = useRef<Worker | null>(null);
  const buffer = useRef(new Map<number, FrameMsg>());
  const requested = useRef(0);
  const next = useRef(0);
  const running = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const prepareToken = useRef(0);

  const configProblem = validateFrameConfig(optics.version, optics.ecc, optics.encoding, optics.fps);
  const totalBytes = files.reduce((a, f) => a + f.file.size, 0);
  const tooLarge = totalBytes > settings.maxSendMiB * 1024 * 1024;

  // One worker for the lifetime of the page.
  useEffect(() => {
    const w = new Worker(new URL("../workers/sender.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    w.onmessage = (ev: MessageEvent<SenderResponse>) => {
      const m = ev.data;
      if (m.type === "ready") {
        setInfo(m.info);
        setPhase((p) => (p === "preparing" ? "ready" : p));
      } else if (m.type === "frames") {
        for (const f of m.frames) buffer.current.set(f.index, f);
      } else if (m.type === "error") {
        setError(m.message);
        setPhase("pick");
        running.current = false;
      }
    };
    return () => {
      running.current = false;
      w.terminate();
    };
  }, []);

  // (Re)prepare whenever the inputs change; typing a password is debounced.
  useEffect(() => {
    if (files.length === 0 || tooLarge || configProblem) {
      setInfo(null);
      if (phase !== "pick") setPhase("pick");
      return;
    }
    if (phase === "sending" || phase === "paused") return;
    const token = ++prepareToken.current;
    setPhase("preparing");
    setError(null);
    const t = setTimeout(
      async () => {
        const payload = await Promise.all(
          files.map(async (p) => ({ name: p.file.name, mime: p.file.type || "application/octet-stream", bytes: await p.file.arrayBuffer() })),
        );
        if (token !== prepareToken.current) return;
        const req: SenderRequest = {
          type: "prepare",
          files: payload,
          options: {
            transport: settings.transport,
            version: optics.version,
            ecc: optics.ecc,
            encoding: optics.encoding,
            maxBlockSymbols: settings.maxBlockSymbols,
            compression: settings.compression,
            manifestInterval: settings.manifestInterval,
            password: password || undefined,
          },
        };
        worker.current?.postMessage(
          req,
          payload.map((p) => p.bytes),
        );
      },
      password ? 450 : 60,
    );
    return () => clearTimeout(t);
  }, [
    files,
    password,
    settings.transport,
    optics.version,
    optics.ecc,
    optics.encoding,
    settings.maxBlockSymbols,
    settings.compression,
    settings.manifestInterval,
    tooLarge,
    configProblem,
  ]);

  // Size the code to the space available.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setBox(Math.max(160, Math.floor(Math.min(r.width, fs ? r.height : Math.min(window.innerHeight * 0.78, 900)) - (fs ? 8 : 28))));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fs, phase]);

  useEffect(() => {
    const on = (): void => setFs(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  // The animation loop. Frames are shown strictly in order; a late frame delays, never skips.
  const loop = useCallback(() => {
    const interval = 1000 / optics.fps;
    let deadline = performance.now();
    let started = performance.now();
    let shownInWindow = 0;
    let windowStart = performance.now();
    let base = 0;
    const tick = (): void => {
      if (!running.current) return;
      const now = performance.now();
      const buf = buffer.current;
      if (buf.size < 6 && requested.current < next.current + 12) {
        const from = requested.current;
        requested.current += 8;
        worker.current?.postMessage({ type: "frames", from, count: 8 } satisfies SenderRequest);
      }
      if (now >= deadline) {
        const f = buf.get(next.current);
        if (f) {
          buf.delete(next.current);
          next.current++;
          setFrame(f);
          setSent(next.current);
          shownInWindow++;
          deadline = Math.max(deadline + interval, now - interval);
        }
      }
      if (now - windowStart >= 1000) {
        setActualFps((shownInWindow * 1000) / (now - windowStart));
        shownInWindow = 0;
        windowStart = now;
      }
      if (now - started - base >= 200) {
        // Compute the increment before scheduling the update: the updater runs later, after `base` has moved.
        const delta = (now - started - base) / 1000;
        base = now - started;
        setElapsed((e) => e + delta);
      }
      requestAnimationFrame(tick);
    };
    started = performance.now();
    requestAnimationFrame(tick);
  }, [optics.fps]);

  const wake = useRef<{ release: () => Promise<void> } | null>(null);
  const holdWake = async (on: boolean): Promise<void> => {
    try {
      if (on && "wakeLock" in navigator)
        wake.current = await (navigator as Navigator & { wakeLock: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock.request(
          "screen",
        );
      else if (!on) await wake.current?.release();
    } catch {
      /* wake lock is best-effort */
    }
  };

  const start = (): void => {
    buffer.current.clear();
    requested.current = 0;
    next.current = 0;
    setSent(0);
    setElapsed(0);
    setFrame(null);
    running.current = true;
    setPhase("sending");
    void holdWake(true);
    loop();
  };
  const pause = (): void => {
    running.current = false;
    setPhase("paused");
  };
  const resume = (): void => {
    running.current = true;
    setPhase("sending");
    loop();
  };
  const stop = (final: Phase = "stopped"): void => {
    running.current = false;
    void holdWake(false);
    if (document.fullscreenElement) void document.exitFullscreen();
    if (info && settings.history && sent > 0) addHistory({ direction: "sent", name: info.name, bytes: info.originalBytes, seconds: elapsed, when: Date.now() });
    setPhase(final);
  };

  // Optional automatic stop after a configured amount of redundancy.
  useEffect(() => {
    if (phase === "sending" && info && settings.autoStopPasses > 0 && sent >= info.framesForOnePass * settings.autoStopPasses) stop();
  }, [sent]);

  const toggleFs = (): void => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else stage.current?.requestFullscreen?.().catch(() => setFs((v) => !v));
  };

  const addFiles = (list: FileList | File[]): void => {
    const arr = [...list].filter((f) => f.size >= 0);
    if (arr.length) setFiles((cur) => [...cur, ...arr.map((file) => ({ file }))]);
  };

  const est = useMemo(() => {
    if (!info) return null;
    const ideal = info.framesForOnePass / optics.fps;
    return { ideal, typical: ideal / (1 - settings.assumedLoss) };
  }, [info, optics.fps, settings.assumedLoss]);

  const symbolSize = configProblem ? 0 : symbolSizeFor(optics.version, optics.ecc, optics.encoding);
  const active = phase === "sending" || phase === "paused";
  const passProgress = info ? sent / info.framesForOnePass : 0;

  if (active && info) {
    return (
      <div className="stack">
        <div className="row">
          <h2 className="grow">Transmitting {info.name}</h2>
          <span className={`badge ${phase === "sending" ? "beam" : "warn"}`} data-testid="send-state">
            {phase === "sending" ? "LIVE" : "PAUSED"}
          </span>
        </div>
        <div className="send-layout">
          <div ref={stage} className={`stage ${fs ? "fs" : ""}`} data-testid="stage">
            <QrCanvas modules={frame?.modules ?? null} size={info.modules} box={box} />
            {fs && (
              <div className="fs-bar">
                <button className="btn" onClick={toggleFs}>
                  Exit full screen
                </button>
                <button className="btn" onClick={phase === "sending" ? pause : resume}>
                  {phase === "sending" ? "Pause" : "Resume"}
                </button>
              </div>
            )}
          </div>
          <div className="stack">
            <div className="row">
              {phase === "sending" ? (
                <button className="btn ink grow" onClick={pause}>
                  Pause
                </button>
              ) : (
                <button className="btn primary grow" onClick={resume}>
                  Resume
                </button>
              )}
              <button className="btn grow" onClick={() => stop()}>
                Stop
              </button>
              <button className="btn quiet" onClick={toggleFs}>
                Full screen
              </button>
            </div>
            <div className="stack sm">
              <div className="row small">
                <span className="grow">
                  {passProgress < 1 ? "First pass of the file (estimate)" : `Sending repair frames - ${(passProgress * 100 - 100).toFixed(0)}% extra so far`}
                </span>
                <span className="mono">{Math.min(100, passProgress * 100).toFixed(0)}%</span>
              </div>
              <Meter value={passProgress} kind="est" label="Estimated share of the file shown at least once" />
              <p className="small muted">
                This is what the screen has shown, not what the receiver has captured. The sender has no way to see the receiver: watch the receiving device and
                stop here when it reports a verified file.
              </p>
            </div>
            <dl className="stats">
              <Stat label="Elapsed" value={formatDuration(elapsed)} testId="send-elapsed" />
              <Stat label="Frames shown" value={sent} testId="send-frames" />
              <Stat label="Frame rate" value={actualFps ? actualFps.toFixed(1) : "-"} unit={`of ${optics.fps} fps`} />
              <Stat label="Payload rate" value={formatRate(info.symbolSize * (actualFps || optics.fps))} />
              <Stat label="Frame kind" value={frame?.kind ?? "-"} />
              <Stat label="Session" value={<span className="mono">{info.sessionId}</span>} />
            </dl>
            {info.encrypted ? (
              <p className="note ok small">Encrypted. The receiver needs the password you set.</p>
            ) : (
              <p className="note warn small">Not encrypted: any camera that can see this screen can copy the file.</p>
            )}
            <p className="small muted">
              QR {optics.version}-{optics.ecc}, {info.modules}x{info.modules} modules, {info.symbolSize} bytes per frame, {info.transport.toUpperCase()} coding.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="stack lg">
      <div className="stack sm">
        <p className="eyebrow">Send</p>
        <h2>Choose what to transmit</h2>
      </div>

      {phase === "stopped" && info && (
        <div className="note" role="status" data-testid="send-stopped">
          Transmission stopped after {sent} frames ({formatDuration(elapsed)}). Whether the file arrived is shown on the receiving device.
        </div>
      )}

      <label
        className={`drop ${over ? "over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        <input
          ref={fileInput}
          type="file"
          multiple
          data-testid="file-input"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <strong>Drop files here, or choose them</strong>
        <span className="muted small">Any file type. Several files are sent together as one ZIP. Limit {settings.maxSendMiB} MiB (change in Settings).</span>
        <span className="btn" aria-hidden="true">
          Choose files
        </span>
      </label>

      {files.length > 0 && (
        <ul className="plain filelist" aria-label="Selected files">
          {files.map((p, i) => (
            <li key={`${p.file.name}-${i}`}>
              <span className="name" title={p.file.name}>
                {p.file.name}
              </span>
              <span className="mono small muted">{formatBytes(p.file.size)}</span>
              <button
                className="btn quiet"
                style={{ minHeight: 32, padding: "2px 10px" }}
                onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
                aria-label={`Remove ${p.file.name}`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {tooLarge && (
        <p className="note bad" role="alert">
          These files total {formatBytes(totalBytes)}, above the {settings.maxSendMiB} MiB limit. Optical transfer of large files takes a very long time; raise
          the limit in Settings if you really want to.
        </p>
      )}
      {error && (
        <p className="note bad" role="alert">
          {error}
        </p>
      )}

      <fieldset className="stack sm" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="eyebrow" style={{ padding: 0, marginBottom: 8 }}>
          Transmission profile
        </legend>
        <div className="profiles">
          {(Object.values(PROFILES) as Profile[]).map((p) => (
            <label key={p.id} className="profile">
              <input type="radio" name="profile" checked={settings.profile === p.id} onChange={() => updateSettings({ profile: p.id })} />
              <b>{p.label}</b>
              <span>{p.description}</span>
              <code>
                QR {p.version}-{p.ecc} / {p.fps} fps / {formatRate(symbolSizeFor(p.version, p.ecc, p.encoding) * p.fps)} max
              </code>
            </label>
          ))}
          <label className="profile">
            <input type="radio" name="profile" checked={settings.profile === "custom"} onChange={() => updateSettings({ profile: "custom" })} />
            <b>Experimental</b>
            <span>Set every parameter yourself. For testing and research.</span>
            <code>
              QR {settings.version}-{settings.ecc} / {settings.fps} fps
            </code>
          </label>
        </div>
      </fieldset>

      <div className="grid2">
        <label className="field">
          Password (optional)
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            data-testid="password"
            placeholder="Leave empty to send unencrypted"
          />
          <span className="hint">Encrypts the file and its name with AES-256-GCM. Tell the receiver the password some other way.</span>
        </label>
        <div className="stack sm">
          {!password && <p className="note warn small">Without a password, anyone whose camera can see your screen can copy the file.</p>}
          {password && password.length < 8 && <p className="note warn small">Short passwords can be guessed by someone who records the screen.</p>}
        </div>
      </div>

      <details open={settings.profile === "custom"}>
        <summary>Advanced settings</summary>
        <div className="grid3">
          {settings.profile === "custom" && (
            <>
              <label className="field">
                QR version (1-40)
                <input type="number" min={1} max={40} value={settings.version} onChange={(e) => updateSettings({ version: Number(e.target.value) })} />
                <span className="hint">Higher = more data per frame, smaller modules.</span>
              </label>
              <label className="field">
                Error correction
                <select value={settings.ecc} onChange={(e) => updateSettings({ ecc: e.target.value as Ecc })}>
                  <option value="L">L - 7% (most data)</option>
                  <option value="M">M - 15%</option>
                  <option value="Q">Q - 25%</option>
                  <option value="H">H - 30% (most robust)</option>
                </select>
              </label>
              <label className="field">
                Frame rate (fps)
                <input type="number" min={1} max={60} value={settings.fps} onChange={(e) => updateSettings({ fps: Number(e.target.value) })} />
                <span className="hint">Keep at or below half the camera's frame rate.</span>
              </label>
              <label className="field">
                Frame encoding
                <select value={settings.encoding} onChange={(e) => updateSettings({ encoding: e.target.value as FrameEncoding })}>
                  <option value="binary">Binary (byte mode)</option>
                  <option value="base45">Base45 (alphanumeric mode)</option>
                </select>
                <span className="hint">Base45 costs about 3% but survives text-only decoders.</span>
              </label>
            </>
          )}
          <label className="field">
            Transport
            <select value={settings.transport} onChange={(e) => updateSettings({ transport: e.target.value as TransportName })}>
              <option value="rlf">RLF fountain code (recommended)</option>
              <option value="lt">LT fountain code</option>
              <option value="seq">Sequential repeat (baseline)</option>
            </select>
            <span className="hint">How missed frames are recovered.</span>
          </label>
          <label className="field">
            Block size (symbols)
            <input
              type="number"
              min={16}
              max={8192}
              step={16}
              value={settings.maxBlockSymbols}
              onChange={(e) => updateSettings({ maxBlockSymbols: Math.max(1, Math.min(8192, Number(e.target.value) || 1024)) })}
            />
            <span className="hint">Larger blocks cost more memory and CPU on the receiver.</span>
          </label>
          <label className="field">
            Compression
            <select value={settings.compression} onChange={(e) => updateSettings({ compression: e.target.value as "auto" | "none" | "deflate" })}>
              <option value="auto">Automatic (only if it helps)</option>
              <option value="none">Off</option>
              <option value="deflate">Always DEFLATE</option>
            </select>
          </label>
          <label className="field">
            Stop automatically
            <select value={settings.autoStopPasses} onChange={(e) => updateSettings({ autoStopPasses: Number(e.target.value) })}>
              <option value={0}>Never (until I stop it)</option>
              <option value={1.5}>After 1.5x the file</option>
              <option value={2}>After 2x the file</option>
              <option value={4}>After 4x the file</option>
            </select>
          </label>
        </div>
        {configProblem && (
          <p className="note bad" role="alert" style={{ marginTop: 12 }}>
            {configProblem}
          </p>
        )}
      </details>

      <div className="panel strong stack" aria-live="polite">
        {files.length === 0 ? (
          <p className="muted">Select a file to see its transfer estimate.</p>
        ) : phase === "preparing" || !info ? (
          <p className="muted" data-testid="preparing">
            {configProblem || tooLarge ? "Fix the problem above to continue." : "Analysing the file..."}
          </p>
        ) : (
          <>
            <dl className="stats" data-testid="send-summary">
              <Stat label="File size" value={formatBytes(info.originalBytes)} />
              <Stat label="To transmit" value={formatBytes(info.transferBytes)} />
              <Stat label="Compression" value={info.compressed ? `${((1 - info.transferBytes / info.originalBytes) * 100).toFixed(0)}% smaller` : "Off"} />
              <Stat label="Frames needed" value={info.framesForOnePass} unit="minimum" />
              <Stat label="Encryption" value={info.encrypted ? "AES-256-GCM" : "None"} />
            </dl>
            <p className="small muted">
              {info.compressed
                ? `DEFLATE reduced the payload from ${formatBytes(info.originalBytes)} to ${formatBytes(info.transferBytes)}.`
                : `Compression not used: ${info.compressionReason}.`}{" "}
              {info.bundle && "The selected files were bundled into one ZIP archive. "}
              Prepared in {info.prepareMs.toFixed(0)} ms.
            </p>
            {est && (
              <p>
                <strong>Estimated time: {formatRough(est.typical)}</strong>{" "}
                <span className="muted small">
                  (at least {formatDuration(est.ideal)} if the camera catches every frame; the estimate assumes {Math.round(settings.assumedLoss * 100)}% of
                  frames are missed, at {optics.fps} fps and {symbolSize} bytes per frame. Real conditions vary.)
                </span>
              </p>
            )}
          </>
        )}
        <div className="row">
          <button className="btn primary big" disabled={phase !== "ready" && phase !== "stopped"} onClick={start} data-testid="start-send">
            Start transmission
          </button>
          {files.length > 0 && (
            <button
              className="btn quiet"
              onClick={() => {
                setFiles([]);
                setInfo(null);
                setPhase("pick");
              }}
            >
              Clear
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
