import { useState } from "react";
import { formatBytes, formatDuration } from "../lib/format.ts";
import { clearHistory, readHistory } from "../lib/history.ts";
import { clearOfflineCache, OFFLINE_TEXT, useOfflineState } from "../lib/pwa.ts";
import { DEFAULTS, resetSettings, updateSettings, useSettings, type Settings } from "../lib/settings.ts";

export function SettingsPage() {
  const s = useSettings();
  const offline = useOfflineState();
  const [history, setHistory] = useState(readHistory);
  const [msg, setMsg] = useState<string | null>(null);
  const num = (key: keyof Settings, min: number, max: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value);
    if (Number.isFinite(v)) updateSettings({ [key]: Math.max(min, Math.min(max, v)) } as Partial<Settings>);
  };
  return (
    <div className="stack lg">
      <div className="stack sm">
        <p className="eyebrow">Settings</p>
        <h2>Preferences</h2>
        <p className="muted small">Stored only in this browser.</p>
      </div>

      <section className="panel stack">
        <h3>Appearance</h3>
        <label className="field" style={{ maxWidth: 280 }}>
          Theme
          <select value={s.theme} onChange={(e) => updateSettings({ theme: e.target.value as Settings["theme"] })} data-testid="theme-select">
            <option value="system">Match the device</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
          <span className="hint">The transmitted code is always black on white.</span>
        </label>
      </section>

      <section className="panel stack">
        <h3>Receiving</h3>
        <div className="grid3">
          <label className="field">
            Camera resolution
            <select value={s.cameraResolution} onChange={(e) => updateSettings({ cameraResolution: Number(e.target.value) as 720 | 1080 })}>
              <option value={720}>720p (faster decoding)</option>
              <option value={1080}>1080p (dense codes, longer distance)</option>
            </select>
          </label>
          <label className="field">
            Decoder effort
            <select value={s.decoderEffort} onChange={(e) => updateSettings({ decoderEffort: e.target.value as "fast" | "thorough" })}>
              <option value="thorough">Thorough (rotated and blurry codes)</option>
              <option value="fast">Fast (clean, upright codes only)</option>
            </select>
          </label>
          <label className="field">
            Largest transmission to accept (MiB)
            <input type="number" min={1} max={1024} value={s.maxReceiveMiB} onChange={num("maxReceiveMiB", 1, 1024)} data-testid="max-receive" />
            <span className="hint">Protects memory. Larger transmissions are ignored; a compressed file may expand to at most four times this.</span>
          </label>
        </div>
      </section>

      <section className="panel stack">
        <h3>Sending</h3>
        <div className="grid3">
          <label className="field">
            Largest file to send (MiB)
            <input type="number" min={1} max={1024} value={s.maxSendMiB} onChange={num("maxSendMiB", 1, 1024)} />
            <span className="hint">A megabyte takes minutes over an optical link.</span>
          </label>
          <label className="field">
            Frames missed, for time estimates (%)
            <input
              type="number"
              min={0}
              max={90}
              value={Math.round(s.assumedLoss * 100)}
              onChange={(e) => updateSettings({ assumedLoss: Math.max(0, Math.min(0.9, Number(e.target.value) / 100)) })}
            />
          </label>
          <label className="field">
            File description repeats every (frames)
            <input type="number" min={2} max={500} value={s.manifestInterval} onChange={num("manifestInterval", 2, 500)} />
            <span className="hint">Lower lets late joiners start sooner; higher wastes fewer frames.</span>
          </label>
        </div>
        <p className="small muted">Profile, transport, block size and compression are set on the Send page.</p>
      </section>

      <section className="panel stack">
        <h3>Privacy</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={s.history}
            onChange={(e) => {
              // Turning history off also forgets what was kept.
              if (!e.target.checked) clearHistory();
              updateSettings({ history: e.target.checked });
            }}
            data-testid="history-toggle"
          />
          <span>
            Keep a list of transfers on this device
            <br />
            <span className="small muted">Names, sizes and times only. Never file contents. Off by default.</span>
          </span>
        </label>
        {history.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Direction</th>
                  <th>File</th>
                  <th className="num">Size</th>
                  <th className="num">Time</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h, i) => (
                  <tr key={i}>
                    <td>{new Date(h.when).toLocaleString()}</td>
                    <td>
                      {h.direction}
                      {h.verified ? " (verified)" : ""}
                    </td>
                    <td style={{ overflowWrap: "anywhere" }}>{h.name}</td>
                    <td className="num">{formatBytes(h.bytes)}</td>
                    <td className="num">{formatDuration(h.seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="row">
          <button
            className="btn"
            onClick={() => {
              clearHistory();
              setHistory([]);
              setMsg("Transfer history cleared.");
            }}
            data-testid="clear-history"
          >
            Clear history
          </button>
          <span className="small muted">
            {history.length} entr{history.length === 1 ? "y" : "ies"} stored. Received files are held in memory only and are discarded when you leave the page.
          </span>
        </div>
      </section>

      <section className="panel stack">
        <h3>Offline use</h3>
        <p className="small">
          <span className={`badge ${offline === "ready" ? "ok" : offline === "installing" ? "warn" : ""}`}>{OFFLINE_TEXT[offline]}</span>
        </p>
        <p className="small muted">
          To install: in Chrome or Edge use the install icon in the address bar; on iPhone or iPad use Share, then Add to Home Screen; on Android use the
          browser menu, then Install app. After that the app opens with no connection.
        </p>
        <div className="row">
          <button
            className="btn"
            onClick={async () => {
              await clearOfflineCache();
              setMsg("Offline copy removed. Reload while online to download it again.");
            }}
          >
            Remove offline copy
          </button>
          <button
            className="btn quiet"
            onClick={() => {
              resetSettings();
              setMsg("Settings restored to defaults.");
            }}
            data-testid="reset-settings"
          >
            Restore default settings
          </button>
        </div>
      </section>
      {msg && (
        <p className="note ok" role="status">
          {msg}
        </p>
      )}
      <p className="small muted mono">
        Defaults: profile {DEFAULTS.profile}, transport {DEFAULTS.transport}, block {DEFAULTS.maxBlockSymbols}.
      </p>
    </div>
  );
}
