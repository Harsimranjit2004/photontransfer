import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Service worker source. Precaches every build output so the app starts with no network at all. */
const SW_SOURCE = `/* PhotonTransfer service worker (generated at build time). */
const VERSION = "__VERSION__";
const CACHE = "photon-" + VERSION;
const ASSETS = __ASSETS__;
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("photon-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = (await cache.match(req, { ignoreSearch: true, ignoreVary: true })) || (req.mode === "navigate" ? await cache.match("./", { ignoreVary: true }) : undefined);
      return hit || fetch(req);
    }),
  );
});
self.addEventListener("message", (event) => {
  if (event.data === "photon:status" && event.source) event.source.postMessage({ type: "photon:status", version: VERSION, assets: ASSETS.length });
});
`;

function walk(dir: string, root = dir): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p, root) : [relative(root, p)];
  });
}

function serviceWorker(): Plugin {
  return {
    name: "photon-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const hash = createHash("sha256");
      const files = new Set<string>(["./", "index.html"]);
      for (const [name, item] of Object.entries(bundle)) {
        if (name.endsWith(".map")) continue;
        files.add(name);
        hash.update(name);
        hash.update(item.type === "chunk" ? item.code : item.source);
      }
      for (const f of walk(join(import.meta.dirname, "public"))) {
        if (f === ".DS_Store") continue;
        files.add(f);
        hash.update(f);
      }
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: SW_SOURCE.replace("__VERSION__", hash.digest("hex").slice(0, 12)).replace("__ASSETS__", JSON.stringify([...files])),
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), serviceWorker()],
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 1500 },
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
});
