import type { ReceiverStatus } from "@photon/core";
import { useCallback, useEffect, useRef, useState } from "react";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { Meter, Stat } from "../components/Stat.tsx";
import { formatBytes, formatDuration, formatRate, hexShort } from "../lib/format.ts";
import { addHistory } from "../lib/history.ts";
import { saveFile } from "../lib/save.ts";
import { useSettings } from "../lib/settings.ts";
import type { ReceiverRequest, ReceiverResponse, ScanResult } from "../workers/protocol.ts";

type Phase = "idle" | "starting" | "scanning" | "done" | "failed";

interface Done {
  name: string;
  mime: string;
  bytes: Uint8Array;
  sha256: string;
  seconds: number;
  timings: Record<string, number>;
  status: ReceiverStatus;
}

function cameraErrorText(e: unknown): string {
  const name = (e as DOMException)?.name ?? "";
  if (!window.isSecureContext || !navigator.mediaDevices) {
    return "The camera is only available on secure pages. Open PhotonTransfer over HTTPS, or on localhost.";
  }
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera access was blocked. Allow the camera for this site in your browser's site settings, then try again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No usable camera was found on this device.";
    case "NotReadableError":
    case "AbortError":
      return "The camera is in use by another app, or could not be started. Close other camera apps and try again.";
    default:
      return `The camera could not be started (${name || (e as Error)?.message || "unknown error"}).`;
  }
}

export function Receive() {
  const settings = useSettings();
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<ReceiverStatus | null>(null);
  const [scan, setScan] = useState<{ locked: boolean; decodeMs: number; qr: string | null; fps: number; roi: boolean; width: number; height: number } | null>(
    null,
  );
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>("");
  const [password, setPassword] = useState("");
  const [pwState, setPwState] = useState<"idle" | "checking" | "wrong">("idle");
  const [done, setDone] = useState<Done | null>(null);
  const [rate, setRate] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [saved, setSaved] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const worker = useRef<Worker | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const busy = useRef(false);
  const live = useRef(false);
  const finalizing = useRef(false);
  const samples = useRef<Array<{ t: number; s: number }>>([]);
  const scanCount = useRef({ n: 0, t: 0 });
  const startedAt = useRef(0);
  const fallbackCanvas = useRef<HTMLCanvasElement | null>(null);
  const objectUrl = useRef<string | null>(null);

  const stopCamera = useCallback(() => {
    live.current = false;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    const v = video.current;
    if (v) {
      v.pause();
      v.srcObject = null;
      v.removeAttribute("src");
      v.load();
    }
    if (objectUrl.current) {
      URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
    }
  }, []);

  const drawOverlay = (r: ScanResult): void => {
    const c = overlay.current;
    if (!c) return;
    if (c.width !== r.frameWidth || c.height !== r.frameHeight) {
      c.width = r.frameWidth;
      c.height = r.frameHeight;
    }
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    if (!r.corners) return;
    ctx.lineWidth = Math.max(3, c.width / 240);
    ctx.strokeStyle = "#5fd08f";
    ctx.beginPath();
    r.corners.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
  };

  const onMessage = useCallback(
    (ev: MessageEvent<ReceiverResponse>) => {
      const m = ev.data;
      if (m.type === "scan") {
        busy.current = false;
        const now = performance.now();
        const sc = scanCount.current;
        sc.n++;
        let fps = 0;
        if (now - sc.t >= 1000) {
          fps = (sc.n * 1000) / (now - sc.t);
          sc.n = 0;
          sc.t = now;
        }
        setScan((prev) => ({
          locked: m.found > 0,
          decodeMs: m.decodeMs,
          qr: m.qr ?? prev?.qr ?? null,
          fps: fps || prev?.fps || 0,
          roi: m.usedRoi,
          width: m.frameWidth,
          height: m.frameHeight,
        }));
        drawOverlay(m);
        setStatus(m.status);
        const st = m.status;
        if (st.firstPacketAt !== null) {
          if (startedAt.current === 0) startedAt.current = now;
          setElapsed((now - startedAt.current) / 1000);
          const s = samples.current;
          s.push({ t: now, s: st.symbolsRecovered });
          while (s.length > 2 && now - s[0]!.t > 3000) s.shift();
          if (s.length > 1 && now - s[0]!.t > 400) setRate(((st.symbolsRecovered - s[0]!.s) * st.symbolSize * 1000) / (now - s[0]!.t));
        }
        if (st.state === "assembled" && !st.locked && !finalizing.current) {
          finalizing.current = true;
          worker.current?.postMessage({ type: "finalize" } satisfies ReceiverRequest);
        }
      } else if (m.type === "unlock") {
        setStatus(m.status);
        setPwState(m.ok ? "idle" : "wrong");
        if (m.ok && m.status.state === "assembled" && !finalizing.current) {
          finalizing.current = true;
          worker.current?.postMessage({ type: "finalize" } satisfies ReceiverRequest);
        }
      } else if (m.type === "file") {
        const seconds = startedAt.current ? (performance.now() - startedAt.current) / 1000 : 0;
        stopCamera();
        setDone({ name: m.name, mime: m.mime, bytes: new Uint8Array(m.bytes), sha256: m.sha256, seconds, timings: m.timings, status: m.status });
        setStatus(m.status);
        setPhase("done");
        if (settings.history) addHistory({ direction: "received", name: m.name, bytes: m.bytes.byteLength, seconds, when: Date.now(), verified: true });
      } else if (m.type === "error") {
        busy.current = false;
        if (m.status) setStatus(m.status);
        if (m.status?.state === "failed" || finalizing.current) {
          stopCamera();
          setError(`The transfer could not be verified: ${m.message}. No file was saved. Start again and rescan.`);
          setPhase("failed");
        }
      }
    },
    [settings.history, stopCamera],
  );

  const ensureWorker = useCallback(async (): Promise<Worker> => {
    worker.current?.terminate();
    const w = new Worker(new URL("../workers/receiver.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    await new Promise<void>((resolve, reject) => {
      w.onmessage = (ev: MessageEvent<ReceiverResponse>) =>
        ev.data.type === "ready" ? resolve() : ev.data.type === "error" ? reject(new Error(ev.data.message)) : undefined;
      w.onerror = (e) => reject(new Error(e.message || "decoder failed to load"));
      w.postMessage({
        type: "init",
        wasmUrl: new URL(wasmUrl, window.location.href).href,
        maxTransferBytes: settings.maxReceiveMiB * 1024 * 1024,
        maxFileBytes: settings.maxReceiveMiB * 4 * 1024 * 1024,
        effort: settings.decoderEffort,
      } satisfies ReceiverRequest);
    });
    w.onmessage = onMessage;
    return w;
  }, [onMessage, settings.maxReceiveMiB, settings.decoderEffort]);

  /** Push the newest video frame to the worker, but only when it is idle: stale frames are never queued. */
  const pump = useCallback(() => {
    const v = video.current;
    const tick = async (): Promise<void> => {
      if (!live.current || !v) return;
      if (!busy.current && v.readyState >= 2 && v.videoWidth > 0) {
        busy.current = true;
        const t = performance.now();
        try {
          if (typeof OffscreenCanvas !== "undefined" && "createImageBitmap" in window) {
            const bitmap = await createImageBitmap(v);
            worker.current?.postMessage({ type: "bitmap", bitmap, t } satisfies ReceiverRequest, [bitmap]);
          } else {
            const c = (fallbackCanvas.current ??= document.createElement("canvas"));
            if (c.width !== v.videoWidth) {
              c.width = v.videoWidth;
              c.height = v.videoHeight;
            }
            const ctx = c.getContext("2d", { willReadFrequently: true })!;
            ctx.drawImage(v, 0, 0);
            const img = ctx.getImageData(0, 0, c.width, c.height);
            worker.current?.postMessage({ type: "pixels", data: img.data.buffer, width: c.width, height: c.height, t } satisfies ReceiverRequest, [
              img.data.buffer,
            ]);
          }
        } catch {
          busy.current = false;
        }
      }
      if (!live.current) return;
      const rvfc = (v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback;
      if (rvfc) rvfc.call(v, () => void tick());
      else requestAnimationFrame(() => void tick());
    };
    void tick();
  }, []);

  const begin = (): void => {
    setError(null);
    setStatus(null);
    setScan(null);
    setDone(null);
    setSaved(false);
    setRate(0);
    setElapsed(0);
    setPassword("");
    setPwState("idle");
    samples.current = [];
    startedAt.current = 0;
    finalizing.current = false;
    busy.current = false;
    scanCount.current = { n: 0, t: performance.now() };
  };

  const startCamera = async (id?: string): Promise<void> => {
    begin();
    setPhase("starting");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("insecure", "SecurityError");
      stopCamera();
      const h = settings.cameraResolution;
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: "environment" } }),
          width: { ideal: h === 1080 ? 1920 : 1280 },
          height: { ideal: h },
          frameRate: { ideal: 30 },
        },
      });
      stream.current = s;
      const v = video.current!;
      v.srcObject = s;
      await v.play();
      const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
      setDevices(all);
      setDeviceId(s.getVideoTracks()[0]?.getSettings().deviceId ?? id ?? "");
      await ensureWorker();
      live.current = true;
      setPhase("scanning");
      pump();
    } catch (e) {
      stopCamera();
      setError(cameraErrorText(e));
      setPhase("idle");
    }
  };

  const startRecording = async (file: File): Promise<void> => {
    begin();
    setPhase("starting");
    try {
      stopCamera();
      const v = video.current!;
      objectUrl.current = URL.createObjectURL(file);
      v.src = objectUrl.current;
      v.loop = true;
      v.muted = true;
      await v.play();
      await ensureWorker();
      live.current = true;
      setPhase("scanning");
      pump();
    } catch (e) {
      stopCamera();
      setError(`That recording could not be played in this browser (${(e as Error).message}).`);
      setPhase("idle");
    }
  };

  const cancel = (): void => {
    stopCamera();
    worker.current?.terminate();
    worker.current = null;
    setPhase("idle");
    setStatus(null);
    setScan(null);
  };

  // Release the camera when leaving the page.
  useEffect(
    () => () => {
      stopCamera();
      worker.current?.terminate();
    },
    [stopCamera],
  );

  const tryPassword = (): void => {
    if (!password) return;
    setPwState("checking");
    worker.current?.postMessage({ type: "unlock", password } satisfies ReceiverRequest);
  };

  const st = status;
  const progress = st && st.totalSymbols > 0 ? st.symbolsRecovered / st.totalSymbols : 0;
  const remaining = st && rate > 0 && st.totalSymbols > st.symbolsRecovered ? ((st.totalSymbols - st.symbolsRecovered) * st.symbolSize) / rate : NaN;

  if (phase === "done" && done) {
    const s = done.status;
    return (
      <div className="stack lg" data-testid="receive-done">
        <div className="verified-mark">
          <div className="box" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="square">
              <path d="M4 12.5l5.5 5.5L20 6.5" />
            </svg>
          </div>
          <div>
            <p className="eyebrow">Transfer complete</p>
            <h2>File received and verified</h2>
          </div>
        </div>
        <dl className="stats">
          <Stat label="File" value={<span data-testid="done-name">{done.name}</span>} />
          <Stat label="Size" value={formatBytes(done.bytes.length)} testId="done-size" />
          <Stat label="Duration" value={formatDuration(done.seconds)} />
          <Stat label="Average speed" value={formatRate(done.bytes.length / Math.max(done.seconds, 0.001))} />
          <Stat label="Integrity" value={<span className="badge ok">SHA-256 verified</span>} />
        </dl>
        <p className="small muted">
          SHA-256{" "}
          <code data-testid="done-sha" data-sha={done.sha256} title={done.sha256}>
            {hexShort(done.sha256)}
          </code>
          . The reconstructed file matches the digest announced by the sender
          {s.encrypted ? " and was authenticated with your password" : ""}.
        </p>
        <div className="row">
          <button
            className="btn primary big"
            data-testid="save-file"
            onClick={async () => {
              if ((await saveFile(done.name, done.mime, done.bytes)) === "saved") setSaved(true);
            }}
          >
            Save file
          </button>
          <button
            className="btn big"
            onClick={() => {
              setDone(null);
              setPhase("idle");
              setStatus(null);
            }}
          >
            Receive another
          </button>
          {saved && (
            <span className="badge ok" role="status">
              Saved
            </span>
          )}
        </div>
        <p className="small muted">PhotonTransfer never opens received files. Only open files from senders you trust.</p>
        <details open={showDetails} onToggle={(e) => setShowDetails((e.target as HTMLDetailsElement).open)}>
          <summary>Technical details</summary>
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <th>Session</th>
                  <td className="mono">{s.sessionId?.toString(16).padStart(8, "0")}</td>
                </tr>
                <tr>
                  <th>Transport</th>
                  <td>
                    {s.transport?.toUpperCase()}, {s.blocksTotal} block(s), {s.totalSymbols} source symbols of {s.symbolSize} bytes
                  </td>
                </tr>
                <tr>
                  <th>Packets</th>
                  <td>
                    {s.packets.useful} useful, {s.packets.redundant} redundant, {s.packets.duplicate} duplicate, {s.packets.manifests} manifests,{" "}
                    {s.packets.rejected} rejected, {s.packets.foreign} from other sessions
                  </td>
                </tr>
                {scan && (
                  <tr>
                    <th>Camera</th>
                    <td data-testid="camera-details">
                      {scan.width} x {scan.height} pixels, {scan.fps.toFixed(0)} frames scanned per second, {scan.decodeMs.toFixed(0)} ms per frame
                      {scan.qr ? `, code ${scan.qr}` : ""}
                    </td>
                  </tr>
                )}
                <tr>
                  <th>Reception overhead</th>
                  <td>
                    {s.totalSymbols ? (((s.packets.useful + s.packets.redundant + s.packets.duplicate) / s.totalSymbols - 1) * 100).toFixed(1) : "0"}% beyond
                    the minimum
                  </td>
                </tr>
                <tr>
                  <th>Transmitted size</th>
                  <td>
                    {formatBytes(s.transferLength)}
                    {s.compressed ? " (compressed)" : ""}
                    {s.encrypted ? " (encrypted)" : ""}
                  </td>
                </tr>
                <tr>
                  <th>Reconstruction</th>
                  <td>
                    assemble {done.timings.assembleMs?.toFixed(1)} ms, decrypt {done.timings.decryptMs?.toFixed(1)} ms, inflate{" "}
                    {done.timings.inflateMs?.toFixed(1)} ms, hash {done.timings.hashMs?.toFixed(1)} ms
                  </td>
                </tr>
                <tr>
                  <th>Full SHA-256</th>
                  <td className="mono" style={{ wordBreak: "break-all" }}>
                    {done.sha256}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      </div>
    );
  }

  const active = phase === "scanning" || phase === "starting";
  return (
    <div className="stack lg">
      <div className="stack sm">
        <p className="eyebrow">Receive</p>
        <h2>Point the camera at the animated code</h2>
      </div>
      {error && (
        <p className="note bad" role="alert" data-testid="receive-error">
          {error}
        </p>
      )}
      <div className="recv-layout">
        <div className="stack">
          <div className="viewfinder">
            <video ref={video} playsInline muted aria-label="Camera preview" />
            <canvas ref={overlay} className="overlay" aria-hidden="true" />
            {!active && (
              <div className="empty">
                <p>{phase === "failed" ? "Camera stopped." : "The camera is off. Nothing is recorded or uploaded."}</p>
              </div>
            )}
            {phase === "scanning" && (
              <div className="hud" aria-live="polite">
                <span className={`badge ${scan?.locked ? "lock" : ""}`} data-testid="scan-indicator">
                  {scan?.locked ? "CODE LOCKED" : "SEARCHING"}
                </span>
                {scan?.qr && <span className="badge">QR {scan.qr}</span>}
                {scan && scan.fps > 0 && <span className="badge">{scan.fps.toFixed(0)} scans/s</span>}
              </div>
            )}
          </div>
          <div className="row">
            {!active ? (
              <button className="btn primary big grow" onClick={() => void startCamera()} data-testid="start-camera">
                {phase === "failed" ? "Start again" : "Start camera"}
              </button>
            ) : (
              <>
                <button className="btn grow" onClick={cancel} data-testid="cancel-receive">
                  Cancel
                </button>
                <button className="btn quiet" onClick={() => void startCamera(deviceId || undefined)}>
                  Restart
                </button>
              </>
            )}
          </div>
          {devices.length > 1 && (
            <label className="field">
              Camera
              <select value={deviceId} onChange={(e) => void startCamera(e.target.value)} data-testid="camera-select">
                {devices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <details>
            <summary>No camera? Use a recording</summary>
            <label className="field">
              Video of a transmission
              <input
                type="file"
                accept="video/*"
                data-testid="recording-input"
                onChange={(e) => e.target.files?.[0] && void startRecording(e.target.files[0])}
              />
              <span className="hint">Decoded on this device like live camera input.</span>
            </label>
          </details>
        </div>

        <div className="stack" aria-live="polite">
          {!st || st.state === "idle" ? (
            <div className="panel stack sm">
              {st && (st.rejectedBy["over-limit"] ?? 0) > 0 && (
                <p className="note bad small" role="alert">
                  A transmission is in view, but it is larger than your receive limit ({settings.maxReceiveMiB} MiB). Raise the limit in Settings to accept it.
                </p>
              )}
              <h3>Waiting for a transmission</h3>
              <ul className="ticks small muted">
                <li>Fill most of the frame with the code, keeping all four corners visible.</li>
                <li>Hold steady. Avoid reflections and glare on the sender's screen.</li>
                <li>You can start scanning at any time, even mid-transmission.</li>
              </ul>
            </div>
          ) : (
            <>
              <div className="panel strong stack sm" data-testid="session-panel">
                <div className="row">
                  <h3 className="grow" style={{ overflowWrap: "anywhere" }} data-testid="session-file">
                    {st.file ? st.file.name : st.encrypted ? "Encrypted transfer" : st.state === "buffering" ? "Transmission detected" : "Receiving"}
                  </h3>
                  {st.encrypted && <span className={`badge ${st.locked ? "warn" : "ok"}`}>{st.locked ? "LOCKED" : "UNLOCKED"}</span>}
                </div>
                <p className="small muted">
                  {st.file
                    ? `${formatBytes(st.file.size)} - ${st.file.mime}`
                    : st.state === "buffering"
                      ? "Collecting frames until the file description comes round again."
                      : `${formatBytes(st.transferLength)} to receive`}
                  {st.sessionId !== null && (
                    <>
                      {" "}
                      - session <span className="mono">{st.sessionId.toString(16).padStart(8, "0")}</span>
                    </>
                  )}
                </p>
                {st.locked && (
                  <form
                    className="stack sm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      tryPassword();
                    }}
                  >
                    <label className="field">
                      Password
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          setPwState("idle");
                        }}
                        autoComplete="off"
                        data-testid="receive-password"
                      />
                      <span className="hint">Scanning continues while you type.</span>
                    </label>
                    {pwState === "wrong" && (
                      <p className="note bad small" role="alert" data-testid="wrong-password">
                        That password is not correct.
                      </p>
                    )}
                    <button className="btn ink" type="submit" disabled={!password || pwState === "checking"} data-testid="unlock">
                      {pwState === "checking" ? "Checking..." : "Unlock"}
                    </button>
                  </form>
                )}
              </div>

              <div className="stack sm">
                <div className="row small">
                  <span className="grow">
                    {st.state === "assembled"
                      ? st.locked
                        ? "All data received - enter the password to finish"
                        : "Verifying..."
                      : `Recovered ${st.symbolsRecovered} of ${st.totalSymbols || "?"} pieces`}
                  </span>
                  <span className="mono" data-testid="progress-pct">
                    {(progress * 100).toFixed(0)}%
                  </span>
                </div>
                <Meter value={progress} label="Recovery progress" />
                <p className="small muted">
                  {Number.isFinite(remaining) && st.state === "receiving"
                    ? remaining < 5
                      ? "Nearly done."
                      : `Roughly ${formatDuration(remaining)} left at the current pace - this changes with how steadily the camera sees the code.`
                    : st.state === "receiving"
                      ? "Time remaining is unknown until frames arrive steadily."
                      : ""}
                </p>
              </div>

              <dl className="stats">
                <Stat label="Useful speed" value={formatRate(rate)} />
                <Stat label="Elapsed" value={formatDuration(elapsed)} />
                <Stat label="Blocks" value={`${st.blocksDone}/${st.blocksTotal}`} />
                <Stat label="Unique packets" value={st.packets.useful} testId="useful-packets" />
                <Stat label="Duplicates" value={st.packets.duplicate + st.packets.redundant} />
                <Stat label="Rejected" value={st.packets.rejected} />
              </dl>
              {(st.rejectedBy["over-limit"] ?? 0) > 0 && (
                <p className="note bad small" role="alert">
                  This transmission is larger than your receive limit ({settings.maxReceiveMiB} MiB) and is being ignored. Raise the limit in Settings to accept
                  it.
                </p>
              )}
              {st.otherSessions > 0 && <p className="note warn small">Another transmission is also in view. Frames from it are being ignored.</p>}
              {scan && (
                <p className="small muted mono">
                  decode {scan.decodeMs.toFixed(0)} ms/frame{scan.roi ? " (tracking)" : ""}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
