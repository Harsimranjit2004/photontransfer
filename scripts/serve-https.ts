/**
 * Serves the production build over HTTPS on the local network, so a phone can open
 * the receiver (browsers only allow camera access on HTTPS or localhost).
 *
 *   npm run build && node scripts/serve-https.ts [--port 8443] [--host 0.0.0.0]
 *
 * A self-signed certificate is created with openssl on first run and kept in
 * .cert/ (git-ignored). The phone will show a certificate warning once; that is
 * expected for a certificate no authority has signed. Nothing but static files is
 * served, and no request is logged or forwarded anywhere.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:https";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, sep } from "node:path";

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const root = join(import.meta.dirname, "..");
const dist = join(root, "apps", "web", "dist");
const port = Number(arg("port", "8443"));
const host = arg("host", "0.0.0.0");
if (!existsSync(join(dist, "index.html"))) {
  console.error("No build found. Run `npm run build` first.");
  process.exit(1);
}

const addresses = Object.values(networkInterfaces())
  .flat()
  .filter((a) => a && a.family === "IPv4" && !a.internal)
  .map((a) => a!.address);
const certDir = join(root, ".cert");
const keyFile = join(certDir, "key.pem");
const certFile = join(certDir, "cert.pem");
const sanFile = join(certDir, "san.txt");
const san = ["DNS:localhost", "IP:127.0.0.1", ...addresses.map((a) => `IP:${a}`)].join(",");
if (!existsSync(certFile) || !existsSync(sanFile) || readFileSync(sanFile, "utf8") !== san) {
  mkdirSync(certDir, { recursive: true });
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "365",
      "-subj",
      "/CN=PhotonTransfer local",
      "-addext",
      `subjectAltName=${san}`,
      "-keyout",
      keyFile,
      "-out",
      certFile,
    ],
    { stdio: "ignore" },
  );
  execFileSync("sh", ["-c", `printf %s "$1" > "$2"`, "sh", san, sanFile]);
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, (req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? "/", "https://x").pathname);
  let file = normalize(join(dist, path));
  if (file !== dist && !file.startsWith(dist + sep)) {
    res.writeHead(403).end();
    return;
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) {
    res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    return;
  }
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": file.endsWith("sw.js") || file.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
    "permissions-policy": "camera=(self), microphone=(), geolocation=()",
  });
  res.end(req.method === "HEAD" ? undefined : readFileSync(file));
}).listen(port, host, () => {
  console.log(`PhotonTransfer is being served over HTTPS:\n  https://localhost:${port}/`);
  for (const a of addresses) console.log(`  https://${a}:${port}/   (other devices on this network)`);
  console.log("\nThe certificate is self-signed: accept the browser warning once.\nAfter the first load the app is cached and works with the network off.");
});
