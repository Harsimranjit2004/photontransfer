/** Builds the fixtures the browser tests need: input files and virtual-camera videos made by the real CLI. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Rng } from "@photon/core";

export const TMP = join(import.meta.dirname, "../../artifacts/tmp/e2e");
export const INPUT = join(TMP, "report-Q3 (final).bin");
export const SECRET_INPUT = join(TMP, "secret-notes.txt");
export const PASSWORD = "open sesame 42";

export default function globalSetup(): void {
  mkdirSync(TMP, { recursive: true });
  const cli = join(import.meta.dirname, "../../cli/src/main.ts");
  const run = (...args: string[]): void => {
    const r = spawnSync(process.execPath, [cli, ...args, "--force"], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`fixture generation failed: ${r.stderr || r.stdout}`);
  };
  if (!existsSync(INPUT)) writeFileSync(INPUT, new Rng(2026).bytes(48_000));
  if (!existsSync(SECRET_INPUT)) writeFileSync(SECRET_INPUT, "Meet at the lighthouse at dawn.\n".repeat(700));
  // The fake camera loops the file, so each video carries 1.6 passes: plenty for a fountain-coded transfer.
  if (!existsSync(join(TMP, "camera.y4m")))
    run("render", INPUT, "-o", join(TMP, "camera.y4m"), "--canvas", "1280x720", "--scale", "5", "--profile", "balanced", "--session", "e2e00001");
  if (!existsSync(join(TMP, "camera-encrypted.y4m"))) {
    run(
      "render",
      SECRET_INPUT,
      "-o",
      join(TMP, "camera-encrypted.y4m"),
      "--canvas",
      "1280x720",
      "--scale",
      "6",
      "--profile",
      "compat",
      "--password",
      PASSWORD,
      "--frames",
      "120",
      "--session",
      "e2e00002",
    );
  }
}
