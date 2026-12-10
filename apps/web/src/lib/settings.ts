/** User settings, persisted locally. Nothing here ever leaves the device. */
import { PROFILES, type Ecc, type FrameEncoding, type Profile } from "@photon/qr";
import { DEFAULT_MANIFEST_INTERVAL, type TransportName } from "@photon/core";
import { useSyncExternalStore } from "react";

export interface Settings {
  theme: "system" | "light" | "dark";
  profile: Profile["id"] | "custom";
  /** Custom ("experimental") optical parameters. */
  version: number;
  ecc: Ecc;
  encoding: FrameEncoding;
  fps: number;
  transport: TransportName;
  maxBlockSymbols: number;
  compression: "auto" | "none" | "deflate";
  manifestInterval: number;
  /** Stop transmitting after this many passes' worth of frames; 0 = until stopped. */
  autoStopPasses: number;
  /** Loss assumed when estimating transfer time. */
  assumedLoss: number;
  cameraResolution: 720 | 1080;
  decoderEffort: "fast" | "thorough";
  maxReceiveMiB: number;
  maxSendMiB: number;
  history: boolean;
}

export const DEFAULTS: Settings = {
  theme: "system",
  profile: "balanced",
  version: PROFILES.balanced.version,
  ecc: PROFILES.balanced.ecc,
  encoding: "binary",
  fps: PROFILES.balanced.fps,
  transport: "rlf",
  maxBlockSymbols: 1024,
  compression: "auto",
  manifestInterval: DEFAULT_MANIFEST_INTERVAL,
  autoStopPasses: 0,
  assumedLoss: 0.25,
  cameraResolution: 720,
  decoderEffort: "thorough",
  maxReceiveMiB: 64,
  maxSendMiB: 16,
  history: false,
};

const KEY = "photon.settings.v1";
let current: Settings = load();
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    /* storage unavailable: fall back to defaults */
  }
  return { ...DEFAULTS };
}

export function getSettings(): Settings {
  return current;
}

export function updateSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* ignore */
  }
  applyTheme();
  listeners.forEach((l) => l());
}

export function resetSettings(): void {
  updateSettings({ ...DEFAULTS });
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}

export function applyTheme(): void {
  const t = current.theme;
  if (t === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
}

/** Optical parameters in effect: a preset, or the custom values. */
export function activeOptics(s: Settings): { version: number; ecc: Ecc; encoding: FrameEncoding; fps: number } {
  if (s.profile !== "custom") {
    const p = PROFILES[s.profile];
    return { version: p.version, ecc: p.ecc, encoding: p.encoding, fps: p.fps };
  }
  return { version: s.version, ecc: s.ecc, encoding: s.encoding, fps: s.fps };
}
