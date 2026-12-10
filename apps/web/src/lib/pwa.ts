/** Service-worker registration and a truthful "is this usable offline yet?" signal. */
import { useSyncExternalStore } from "react";

export type OfflineState = "unsupported" | "dev" | "installing" | "ready" | "error";

let state: OfflineState = "installing";
const listeners = new Set<() => void>();
const set = (s: OfflineState): void => {
  state = s;
  listeners.forEach((l) => l());
};

export function registerServiceWorker(): void {
  if (import.meta.env.DEV) return set("dev");
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return set("unsupported");
  navigator.serviceWorker
    .register("./sw.js", { scope: "./" })
    .then(() => navigator.serviceWorker.ready)
    .then((reg) => {
      // `ready` resolves once a worker is active, which only happens after every asset was cached.
      const done = (): void => set("ready");
      if (reg.active?.state === "activated") done();
      else reg.active?.addEventListener("statechange", () => reg.active?.state === "activated" && done());
    })
    .catch(() => set("error"));
}

export function useOfflineState(): OfflineState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

export const OFFLINE_TEXT: Record<OfflineState, string> = {
  ready: "Ready to work offline",
  installing: "Saving for offline use...",
  dev: "Development server (offline cache disabled)",
  unsupported: "Offline cache unavailable in this browser or on this connection",
  error: "Could not save for offline use",
};

/** Remove every cached copy of the app (it is re-downloaded on the next online visit). */
export async function clearOfflineCache(): Promise<void> {
  if ("caches" in window) for (const k of await caches.keys()) if (k.startsWith("photon-")) await caches.delete(k);
  if ("serviceWorker" in navigator) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
}
