/**
 * Lists the licence of every installed production dependency and fails on anything
 * outside the allow-list. Run: node scripts/check-licenses.ts [--json]
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ALLOWED = new Set(["MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "OFL-1.1", "CC0-1.0", "BlueOak-1.0.0", "Unlicense"]);
const root = join(import.meta.dirname, "..");
const tree = JSON.parse(execFileSync("npm", ["ls", "--omit=dev", "--all", "--json"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }));
const seen = new Map<string, { version: string; license: string }>();

function visit(deps: Record<string, { version?: string; dependencies?: Record<string, never>; resolved?: string }> | undefined): void {
  for (const [name, info] of Object.entries(deps ?? {})) {
    if (!name.startsWith("@photon/") && !seen.has(name)) {
      let license = "UNKNOWN";
      try {
        const pkg = JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8"));
        license = typeof pkg.license === "string" ? pkg.license : (pkg.license?.type ?? "UNKNOWN");
      } catch {
        /* nested or missing package */
      }
      seen.set(name, { version: info.version ?? "?", license });
    }
    visit(info.dependencies);
  }
}
visit(tree.dependencies);

const rows = [...seen].map(([name, v]) => ({ name, ...v })).sort((a, b) => a.name.localeCompare(b.name));
const ok = (l: string): boolean =>
  l
    .replace(/[()]/g, "")
    .split(/\s+(?:OR|AND)\s+/)
    .some((x) => ALLOWED.has(x));
const bad = rows.filter((r) => !ok(r.license));
if (process.argv.includes("--json")) console.log(JSON.stringify({ dependencies: rows, rejected: bad }, null, 2));
else {
  for (const r of rows) console.log(`${r.name}@${r.version}\t${r.license}`);
  console.log(`\n${rows.length} production dependencies, ${bad.length} outside the allow-list`);
}
if (bad.length) process.exit(1);
